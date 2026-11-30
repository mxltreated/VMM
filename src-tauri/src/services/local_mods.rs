use crate::models::{LocalMod, ModInfo};
use crate::services::moddb::ModDbClient;
use crate::services::security::{
    ensure_no_symlink_escape, is_zip_symlink, read_bounded, validate_mod_filename,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use semver::Version;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use zip::ZipArchive;

const MAX_MODINFO_BYTES: usize = 256 * 1024;
const MAX_MODICON_BYTES: usize = 2 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

pub fn mods_dir(data_path: &Path) -> PathBuf {
    data_path.join("Mods")
}

pub fn disabled_mods_dir(data_path: &Path) -> PathBuf {
    data_path.join("ModsDisabled")
}

pub fn scan_local_mods(data_path: &Path) -> Result<Vec<LocalMod>, String> {
    let mut mods = Vec::new();
    let enabled_dir = mods_dir(data_path);
    let disabled_dir = disabled_mods_dir(data_path);

    if enabled_dir.is_dir() {
        scan_directory(&enabled_dir, true, &mut mods)?;
    }
    if disabled_dir.is_dir() {
        scan_directory(&disabled_dir, false, &mut mods)?;
    }

    mods.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(mods)
}

fn scan_directory(dir: &Path, enabled: bool, out: &mut Vec<LocalMod>) -> Result<(), String> {
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read directory {}: {e}", dir.display()))?;

    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() || !ft.is_file() {
            continue;
        }
        let path = entry.path();
        let is_zip = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("zip"))
            .unwrap_or(false);

        if !is_zip {
            continue;
        }

        let filename = match path.file_name().and_then(|s| s.to_str()) {
            Some(f) => f.to_string(),
            None => continue,
        };

        out.push(read_mod_zip(&path, filename, enabled));
    }

    Ok(())
}

pub fn parse_modinfo_bytes(bytes: &[u8]) -> Option<ModInfo> {
    let raw = std::str::from_utf8(bytes).ok()?;
    let cleaned = raw.trim_start_matches('\u{feff}');
    serde_json::from_str::<ModInfo>(cleaned).ok()
}

fn encode_png_icon(bytes: &[u8]) -> Option<String> {
    if bytes.len() < PNG_MAGIC.len() || !bytes.starts_with(&PNG_MAGIC) {
        return None;
    }
    Some(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

pub fn read_mod_zip(path: &Path, filename: String, enabled: bool) -> LocalMod {
    let fallback_name = filename.trim_end_matches(".zip").to_string();
    let fallback_modid = fallback_name
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();

    let file = match fs::File::open(path) {
        Ok(f) => f,
        Err(_) => {
            return LocalMod {
                filename,
                modid: fallback_modid,
                name: fallback_name,
                version: "0.0.0".to_string(),
                description: String::new(),
                authors: vec![],
                side: "Universal".to_string(),
                enabled,
                icon_base64: None,
                dependencies: HashMap::new(),
                latest_version: None,
                latest_download_url: None,
                latest_filename: None,
                update_available: false,
            };
        }
    };

    let mut archive = match ZipArchive::new(file) {
        Ok(a) => a,
        Err(_) => {
            return LocalMod {
                filename,
                modid: fallback_modid,
                name: fallback_name,
                version: "0.0.0".to_string(),
                description: "Invalid zip archive".to_string(),
                authors: vec![],
                side: "Universal".to_string(),
                enabled,
                icon_base64: None,
                dependencies: HashMap::new(),
                latest_version: None,
                latest_download_url: None,
                latest_filename: None,
                update_available: false,
            };
        }
    };

    let mut mod_info: Option<ModInfo> = None;
    let mut icon_base64: Option<String> = None;

    if let Ok(mut entry) = archive.by_name("modinfo.json") {
        if !is_zip_symlink(entry.unix_mode()) {
            if let Ok(bytes) = read_bounded(&mut entry, MAX_MODINFO_BYTES, "modinfo.json") {
                mod_info = parse_modinfo_bytes(&bytes);
            }
        }
    }

    if let Ok(mut entry) = archive.by_name("modicon.png") {
        if !is_zip_symlink(entry.unix_mode()) {
            if let Ok(bytes) = read_bounded(&mut entry, MAX_MODICON_BYTES, "modicon.png") {
                icon_base64 = encode_png_icon(&bytes);
            }
        }
    }

    if mod_info.is_none() || icon_base64.is_none() {
        for i in 0..archive.len() {
            if mod_info.is_some() && icon_base64.is_some() {
                break;
            }
            let mut entry = match archive.by_index(i) {
                Ok(e) => e,
                Err(_) => continue,
            };
            if entry.is_dir() || is_zip_symlink(entry.unix_mode()) {
                continue;
            }
            let lower = entry.name().to_ascii_lowercase();

            if mod_info.is_none() && (lower == "modinfo.json" || lower.ends_with("/modinfo.json")) {
                if let Ok(bytes) = read_bounded(&mut entry, MAX_MODINFO_BYTES, "modinfo.json") {
                    mod_info = parse_modinfo_bytes(&bytes);
                }
            } else if icon_base64.is_none()
                && (lower == "modicon.png" || lower.ends_with("/modicon.png"))
            {
                if let Ok(bytes) = read_bounded(&mut entry, MAX_MODICON_BYTES, "modicon.png") {
                    icon_base64 = encode_png_icon(&bytes);
                }
            }
        }
    }

    let mod_info = mod_info.unwrap_or_default();

    let name = mod_info
        .name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| fallback_name.clone());

    let modid = mod_info
        .modid
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            name.to_lowercase()
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect()
        });

    LocalMod {
        filename,
        modid,
        name,
        version: mod_info.version.unwrap_or_else(|| "0.0.0".to_string()),
        description: mod_info.description.unwrap_or_default(),
        authors: mod_info.authors.unwrap_or_default(),
        side: mod_info.side.unwrap_or_else(|| "Universal".to_string()),
        enabled,
        icon_base64,
        dependencies: mod_info.dependencies.unwrap_or_default(),
        latest_version: None,
        latest_download_url: None,
        latest_filename: None,
        update_available: false,
    }
}

pub fn toggle_mod(data_path: &Path, filename: &str, enable: bool) -> Result<(), String> {
    let safe_filename = validate_mod_filename(filename)?;
    let enabled_dir = mods_dir(data_path);
    let disabled_dir = disabled_mods_dir(data_path);

    let (src_dir, dst_dir) = if enable {
        (&disabled_dir, &enabled_dir)
    } else {
        (&enabled_dir, &disabled_dir)
    };

    let src = src_dir.join(&safe_filename);
    let dst = dst_dir.join(&safe_filename);

    if src_dir.exists() {
        ensure_no_symlink_escape(src_dir, &src)?;
    }

    if !src.exists() {
        if dst_dir.exists() {
            ensure_no_symlink_escape(dst_dir, &dst)?;
            if dst.exists() {
                return Ok(());
            }
        }
        return Err(format!("Mod file not found: {}", src.display()));
    }

    fs::create_dir_all(dst_dir)
        .map_err(|e| format!("Failed to create directory {}: {e}", dst_dir.display()))?;
    ensure_no_symlink_escape(dst_dir, &dst)?;

    move_file_safely(&src, &dst)
}

pub fn move_file_safely(src: &Path, dst: &Path) -> Result<(), String> {
    if let Err(err) = fs::rename(src, dst) {
        // Fallback copy + delete if rename fails across volumes
        fs::copy(src, dst)
            .map_err(|e| format!("Failed to move mod ({err}); copy failed: {e}"))?;
        fs::remove_file(src)
            .map_err(|e| format!("Copied mod but failed to remove original: {e}"))?;
    }
    Ok(())
}

pub fn delete_mod(data_path: &Path, filename: &str, enabled: bool) -> Result<(), String> {
    let safe_filename = validate_mod_filename(filename)?;
    let dir = if enabled {
        mods_dir(data_path)
    } else {
        disabled_mods_dir(data_path)
    };
    if !dir.exists() {
        return Ok(());
    }
    let target = dir.join(&safe_filename);
    ensure_no_symlink_escape(&dir, &target)?;
    if target.exists() {
        fs::remove_file(&target)
            .map_err(|e| format!("Failed to delete {}: {e}", target.display()))?;
    }
    Ok(())
}

pub fn is_newer_version(installed: &str, latest: &str) -> bool {
    let clean_inst = installed.trim().trim_start_matches('v');
    let clean_lat = latest.trim().trim_start_matches('v');

    if let (Ok(v_inst), Ok(v_lat)) = (Version::parse(clean_inst), Version::parse(clean_lat)) {
        return v_lat > v_inst;
    }

    // Fallback numeric dot-segment comparison (e.g., "1.2" vs "1.2.1")
    let parse_nums = |s: &str| -> Vec<u64> {
        s.split(|c: char| !c.is_ascii_digit())
            .filter(|p| !p.is_empty())
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    };

    let a = parse_nums(clean_inst);
    let b = parse_nums(clean_lat);
    if !a.is_empty() && !b.is_empty() {
        return b > a;
    }

    clean_lat != clean_inst
}

pub async fn check_updates_for_mods(
    client: &ModDbClient,
    mut mods: Vec<LocalMod>,
) -> Vec<LocalMod> {
    for m in &mut mods {
        if m.modid.is_empty() {
            continue;
        }
        if let Ok(detail) = client.get_mod_detail(&m.modid).await {
            if let Some(latest_rel) = detail.releases.first() {
                if let Some(ver) = &latest_rel.modversion {
                    m.latest_version = Some(ver.clone());
                    m.latest_download_url = latest_rel.mainfile.clone();
                    m.latest_filename = latest_rel.filename.clone();
                    m.update_available = is_newer_version(&m.version, ver);
                }
            }
        }
    }
    mods
}

/// Cached latest-release metadata for a mod returned by an update check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedModUpdate {
    pub latest_version: String,
    pub latest_download_url: Option<String>,
    pub latest_filename: Option<String>,
}

/// Collects non-empty latest-version metadata keyed by lowercased mod ID.
pub fn collect_cached_updates(mods: &[LocalMod]) -> HashMap<String, CachedModUpdate> {
    let mut cache = HashMap::new();
    for m in mods {
        let key = m.modid.trim().to_lowercase();
        if key.is_empty() {
            continue;
        }
        if let Some(latest_version) = m
            .latest_version
            .as_ref()
            .filter(|v| !v.trim().is_empty())
        {
            cache.insert(
                key,
                CachedModUpdate {
                    latest_version: latest_version.clone(),
                    latest_download_url: m.latest_download_url.clone(),
                    latest_filename: m.latest_filename.clone(),
                },
            );
        }
    }
    cache
}

/// Applies cached latest-release metadata to scanned local mods and recomputes `update_available`.
pub fn apply_cached_updates(mods: &mut [LocalMod], cache: &HashMap<String, CachedModUpdate>) {
    for m in mods {
        let key = m.modid.trim().to_lowercase();
        if key.is_empty() {
            continue;
        }
        if let Some(info) = cache.get(&key) {
            m.latest_version = Some(info.latest_version.clone());
            m.latest_download_url = info.latest_download_url.clone();
            m.latest_filename = info.latest_filename.clone();
            m.update_available = is_newer_version(&m.version, &info.latest_version);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;

    fn create_test_mod_zip(path: &Path, modinfo_json: &str) {
        let file = fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        zip.start_file("modinfo.json", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(modinfo_json.as_bytes()).unwrap();
        zip.finish().unwrap();
    }

    #[test]
    fn test_read_mod_zip_and_toggle() {
        let dir = tempdir().unwrap();
        let mods_path = mods_dir(dir.path());
        fs::create_dir_all(&mods_path).unwrap();

        let zip_path = mods_path.join("carrycapacity_1.0.0.zip");
        create_test_mod_zip(
            &zip_path,
            r#"{
                "type": "code",
                "modid": "carrycapacity",
                "name": "Carry On",
                "version": "1.0.0",
                "authors": ["copygirl"],
                "description": "Pick up chests"
            }"#,
        );

        let scanned = scan_local_mods(dir.path()).unwrap();
        assert_eq!(scanned.len(), 1);
        assert_eq!(scanned[0].modid, "carrycapacity");
        assert_eq!(scanned[0].name, "Carry On");
        assert!(scanned[0].enabled);

        // Disable -> moves to ModsDisabled
        toggle_mod(dir.path(), "carrycapacity_1.0.0.zip", false).unwrap();
        assert!(!zip_path.exists());
        assert!(disabled_mods_dir(dir.path())
            .join("carrycapacity_1.0.0.zip")
            .exists());

        let scanned_disabled = scan_local_mods(dir.path()).unwrap();
        assert_eq!(scanned_disabled.len(), 1);
        assert!(!scanned_disabled[0].enabled);

        // Re-enable -> moves back to Mods
        toggle_mod(dir.path(), "carrycapacity_1.0.0.zip", true).unwrap();
        assert!(zip_path.exists());
    }

    #[test]
    fn rejects_path_traversal_in_toggle_and_delete() {
        let dir = tempdir().unwrap();
        let mods_path = mods_dir(dir.path());
        fs::create_dir_all(&mods_path).unwrap();
        let outside = dir.path().join("important.zip");
        fs::write(&outside, b"keep").unwrap();

        assert!(toggle_mod(dir.path(), "../important.zip", false).is_err());
        assert!(delete_mod(dir.path(), "../important.zip", true).is_err());
        assert!(delete_mod(dir.path(), outside.to_str().unwrap(), true).is_err());
        assert!(outside.exists());
    }

    #[test]
    fn rejects_fake_png_modicon() {
        let dir = tempdir().unwrap();
        let zip_path = dir.path().join("fakeicon.zip");
        let file = fs::File::create(&zip_path).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        zip.start_file("modinfo.json", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(br#"{"modid":"fake","name":"Fake","version":"1.0.0"}"#)
            .unwrap();
        zip.start_file("modicon.png", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"<svg>not a png</svg>").unwrap();
        zip.finish().unwrap();

        let parsed = read_mod_zip(&zip_path, "fakeicon.zip".to_string(), true);
        assert!(parsed.icon_base64.is_none());
    }

    #[test]
    fn test_version_comparison() {
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("v1.2.0", "1.3.0"));
        assert!(!is_newer_version("2.0.0", "1.9.9"));
        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(is_newer_version("1.2", "1.2.1"));
    }

    #[test]
    fn test_cached_updates_persist_across_rescan_after_single_mod_update() {
        let dir = tempdir().unwrap();
        let mods_path = mods_dir(dir.path());
        fs::create_dir_all(&mods_path).unwrap();

        let mod_a_old = mods_path.join("moda_1.0.0.zip");
        create_test_mod_zip(
            &mod_a_old,
            r#"{"modid":"moda","name":"Mod A","version":"1.0.0"}"#,
        );
        let mod_b = mods_path.join("modb_2.0.0.zip");
        create_test_mod_zip(
            &mod_b,
            r#"{"modid":"modb","name":"Mod B","version":"2.0.0"}"#,
        );
        let mod_c = mods_path.join("modc_1.0.0.zip");
        create_test_mod_zip(
            &mod_c,
            r#"{"modid":"modc","name":"Mod C","version":"1.0.0"}"#,
        );

        let mut initial_checked = scan_local_mods(dir.path()).unwrap();
        for m in &mut initial_checked {
            match m.modid.as_str() {
                "moda" => {
                    m.latest_version = Some("1.2.0".to_string());
                    m.latest_download_url =
                        Some("https://mods.vintagestory.at/download/moda_1.2.0.zip".to_string());
                    m.latest_filename = Some("moda_1.2.0.zip".to_string());
                    m.update_available = true;
                }
                "modb" => {
                    m.latest_version = Some("2.1.0".to_string());
                    m.latest_download_url =
                        Some("https://mods.vintagestory.at/download/modb_2.1.0.zip".to_string());
                    m.latest_filename = Some("modb_2.1.0.zip".to_string());
                    m.update_available = true;
                }
                _ => {}
            }
        }

        let cache = collect_cached_updates(&initial_checked);
        assert_eq!(cache.len(), 2);

        // Simulate updating only Mod A on disk and rescanning via list_local_mods
        fs::remove_file(&mod_a_old).unwrap();
        create_test_mod_zip(
            &mods_path.join("moda_1.2.0.zip"),
            r#"{"modid":"moda","name":"Mod A","version":"1.2.0"}"#,
        );

        let mut rescanned = scan_local_mods(dir.path()).unwrap();
        apply_cached_updates(&mut rescanned, &cache);

        let a = rescanned.iter().find(|m| m.modid == "moda").unwrap();
        assert_eq!(a.version, "1.2.0");
        assert_eq!(a.latest_version.as_deref(), Some("1.2.0"));
        assert!(!a.update_available);

        let b = rescanned.iter().find(|m| m.modid == "modb").unwrap();
        assert_eq!(b.version, "2.0.0");
        assert_eq!(b.latest_version.as_deref(), Some("2.1.0"));
        assert_eq!(
            b.latest_download_url.as_deref(),
            Some("https://mods.vintagestory.at/download/modb_2.1.0.zip")
        );
        assert_eq!(b.latest_filename.as_deref(), Some("modb_2.1.0.zip"));
        assert!(b.update_available);

        let c = rescanned.iter().find(|m| m.modid == "modc").unwrap();
        assert_eq!(c.latest_version, None);
        assert!(!c.update_available);
    }

    #[test]
    fn test_cached_updates_case_insensitive_and_skips_empty_modid() {
        let mut checked = vec![
            LocalMod {
                filename: "carryon_1.0.0.zip".to_string(),
                modid: " CarryOn ".to_string(),
                name: "Carry On".to_string(),
                version: "1.0.0".to_string(),
                description: String::new(),
                authors: vec![],
                side: "Universal".to_string(),
                enabled: true,
                icon_base64: None,
                dependencies: HashMap::new(),
                latest_version: Some("1.1.0".to_string()),
                latest_download_url: Some("https://example.com/carryon.zip".to_string()),
                latest_filename: Some("carryon_1.1.0.zip".to_string()),
                update_available: true,
            },
            LocalMod {
                filename: "blank.zip".to_string(),
                modid: "   ".to_string(),
                name: "Blank".to_string(),
                version: "1.0.0".to_string(),
                description: String::new(),
                authors: vec![],
                side: "Universal".to_string(),
                enabled: true,
                icon_base64: None,
                dependencies: HashMap::new(),
                latest_version: Some("2.0.0".to_string()),
                latest_download_url: None,
                latest_filename: None,
                update_available: true,
            },
        ];

        let cache = collect_cached_updates(&checked);
        assert_eq!(cache.len(), 1);
        assert!(cache.contains_key("carryon"));

        checked[0].modid = "carryon".to_string();
        checked[0].latest_version = None;
        checked[0].latest_download_url = None;
        checked[0].latest_filename = None;
        checked[0].update_available = false;

        apply_cached_updates(&mut checked, &cache);
        assert_eq!(checked[0].latest_version.as_deref(), Some("1.1.0"));
        assert!(checked[0].update_available);
        // Empty modid entry remains untouched
        assert_eq!(checked[1].latest_version.as_deref(), Some("2.0.0"));
    }
}
