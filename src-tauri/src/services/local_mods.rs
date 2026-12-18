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

fn decode_modinfo_text(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    String::from_utf8_lossy(bytes)
        .trim_start_matches('\u{feff}')
        .to_string()
}

fn strip_json_comments_and_escape_controls(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let mut in_string = false;
    let mut escaped = false;

    while i < chars.len() {
        let c = chars[i];
        if in_string {
            if escaped {
                out.push(c);
                escaped = false;
            } else if c == '\\' {
                out.push(c);
                escaped = true;
            } else if c == '"' {
                out.push(c);
                in_string = false;
            } else if (c as u32) < 0x20 {
                match c {
                    '\t' => out.push_str("\\t"),
                    '\n' => out.push_str("\\n"),
                    '\r' => out.push_str("\\r"),
                    _ => out.push_str(&format!("\\u{:04x}", c as u32)),
                }
            } else {
                out.push(c);
            }
            i += 1;
            continue;
        }

        if c == '"' {
            out.push(c);
            in_string = true;
            i += 1;
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            i += 2;
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() {
                if chars[i] == '*' && chars.get(i + 1) == Some(&'/') {
                    i += 2;
                    break;
                }
                i += 1;
            }
            out.push(' ');
        } else {
            out.push(c);
            i += 1;
        }
    }

    out
}

fn strip_trailing_commas(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut in_string = false;
    let mut escaped = false;

    for (i, &c) in chars.iter().enumerate() {
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }

        if c == '"' {
            in_string = true;
            out.push(c);
        } else if c == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_ascii_whitespace() {
                j += 1;
            }
            if !matches!(chars.get(j), Some('}' | ']')) {
                out.push(c);
            }
        } else {
            out.push(c);
        }
    }

    out
}

fn as_non_empty_trimmed_str(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Parses `modinfo.json` bytes using Vintage Story's lenient JSON conventions
/// (case-insensitive keys, trailing commas, comments, BOM/UTF-16, and control characters).
pub fn parse_modinfo_bytes(bytes: &[u8]) -> Option<ModInfo> {
    let decoded = decode_modinfo_text(bytes);
    let no_comments = strip_json_comments_and_escape_controls(&decoded);
    let cleaned = strip_trailing_commas(&no_comments);
    let value: serde_json::Value = serde_json::from_str(&cleaned).ok()?;
    let obj = value.as_object()?;

    let mut info = ModInfo::default();
    for (key, val) in obj {
        match key.to_ascii_lowercase().as_str() {
            "modid" => {
                if info.modid.is_none() {
                    info.modid = as_non_empty_trimmed_str(val);
                }
            }
            "name" => {
                if info.name.is_none() {
                    info.name = as_non_empty_trimmed_str(val);
                }
            }
            "version" => {
                if info.version.is_none() {
                    info.version = match val {
                        serde_json::Value::Number(n) => Some(n.to_string()),
                        _ => as_non_empty_trimmed_str(val),
                    };
                }
            }
            "description" => {
                if info.description.is_none() {
                    if let serde_json::Value::String(s) = val {
                        info.description = Some(s.clone());
                    }
                }
            }
            "side" => {
                if info.side.is_none() {
                    info.side = as_non_empty_trimmed_str(val);
                }
            }
            "type" => {
                if info.mod_type.is_none() {
                    info.mod_type = as_non_empty_trimmed_str(val);
                }
            }
            "authors" => {
                if info.authors.is_none() {
                    match val {
                        serde_json::Value::Array(arr) => {
                            let authors: Vec<String> =
                                arr.iter().filter_map(as_non_empty_trimmed_str).collect();
                            info.authors = Some(authors);
                        }
                        serde_json::Value::String(s) => {
                            let trimmed = s.trim();
                            if !trimmed.is_empty() {
                                info.authors = Some(vec![trimmed.to_string()]);
                            }
                        }
                        _ => {}
                    }
                }
            }
            "dependencies" => {
                if info.dependencies.is_none() {
                    if let serde_json::Value::Object(map) = val {
                        let mut deps = HashMap::new();
                        for (dep_k, dep_v) in map {
                            let dep_ver = match dep_v {
                                serde_json::Value::String(s) => s.clone(),
                                serde_json::Value::Number(n) => n.to_string(),
                                serde_json::Value::Null => String::new(),
                                _ => continue,
                            };
                            deps.insert(dep_k.clone(), dep_ver);
                        }
                        info.dependencies = Some(deps);
                    }
                }
            }
            _ => {}
        }
    }

    Some(info)
}

fn encode_png_icon(bytes: &[u8]) -> Option<String> {
    if bytes.len() < PNG_MAGIC.len() || !bytes.starts_with(&PNG_MAGIC) {
        return None;
    }
    Some(format!("data:image/png;base64,{}", BASE64.encode(bytes)))
}

fn system_time_to_ms(time: std::time::SystemTime) -> Option<u64> {
    time.duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as u64)
}

fn read_mod_timestamps(path: &Path) -> (Option<u64>, Option<u64>) {
    let Ok(meta) = fs::metadata(path) else {
        return (None, None);
    };
    let updated_at = meta.modified().ok().and_then(system_time_to_ms);
    let installed_at = meta
        .created()
        .ok()
        .and_then(system_time_to_ms)
        .or(updated_at);
    (installed_at, updated_at)
}

pub fn read_mod_zip(path: &Path, filename: String, enabled: bool) -> LocalMod {
    let (installed_at, updated_at) = read_mod_timestamps(path);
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
                installed_at,
                updated_at,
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
                installed_at,
                updated_at,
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
        let mut exact_modinfo_idx: Option<usize> = None;
        let mut nested_modinfo_idx: Option<usize> = None;
        let mut exact_icon_idx: Option<usize> = None;
        let mut nested_icon_idx: Option<usize> = None;

        for i in 0..archive.len() {
            let entry = match archive.by_index(i) {
                Ok(e) => e,
                Err(_) => continue,
            };
            if entry.is_dir() || is_zip_symlink(entry.unix_mode()) {
                continue;
            }
            let Ok(entry_name) = entry.name() else { continue };
            let normalized = entry_name.replace('\\', "/").to_ascii_lowercase();
            if mod_info.is_none() {
                if normalized == "modinfo.json" && exact_modinfo_idx.is_none() {
                    exact_modinfo_idx = Some(i);
                } else if normalized.ends_with("/modinfo.json") && nested_modinfo_idx.is_none() {
                    nested_modinfo_idx = Some(i);
                }
            }
            if icon_base64.is_none() {
                if normalized == "modicon.png" && exact_icon_idx.is_none() {
                    exact_icon_idx = Some(i);
                } else if normalized.ends_with("/modicon.png") && nested_icon_idx.is_none() {
                    nested_icon_idx = Some(i);
                }
            }
        }

        if mod_info.is_none() {
            for idx in [exact_modinfo_idx, nested_modinfo_idx].into_iter().flatten() {
                if let Ok(mut entry) = archive.by_index(idx) {
                    if let Ok(bytes) = read_bounded(&mut entry, MAX_MODINFO_BYTES, "modinfo.json") {
                        if let Some(parsed) = parse_modinfo_bytes(&bytes) {
                            mod_info = Some(parsed);
                            break;
                        }
                    }
                }
            }
        }

        if icon_base64.is_none() {
            for idx in [exact_icon_idx, nested_icon_idx].into_iter().flatten() {
                if let Ok(mut entry) = archive.by_index(idx) {
                    if let Ok(bytes) = read_bounded(&mut entry, MAX_MODICON_BYTES, "modicon.png") {
                        if let Some(encoded) = encode_png_icon(&bytes) {
                            icon_base64 = Some(encoded);
                            break;
                        }
                    }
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
        version: mod_info
            .version
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "0.0.0".to_string()),
        description: mod_info.description.unwrap_or_default(),
        authors: mod_info.authors.unwrap_or_default(),
        side: mod_info
            .side
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "Universal".to_string()),
        enabled,
        icon_base64,
        dependencies: mod_info.dependencies.unwrap_or_default(),
        latest_version: None,
        latest_download_url: None,
        latest_filename: None,
        update_available: false,
        installed_at,
        updated_at,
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

fn select_update_release<'a>(
    releases: &'a [crate::models::ModDbRelease],
    preferred_game_version: Option<&str>,
) -> Option<&'a crate::models::ModDbRelease> {
    if let Some(gv) = preferred_game_version
        .map(|s| s.trim().trim_start_matches(['v', 'V']))
        .filter(|s| !s.is_empty())
    {
        let gv_lower = gv.to_ascii_lowercase();
        return releases.iter().find(|r| {
            r.mainfile.is_some()
                && r.tags.iter().any(|t| {
                    let clean_tag = t.trim().trim_start_matches(['v', 'V']).to_ascii_lowercase();
                    clean_tag == gv_lower || clean_tag.contains(&gv_lower)
                })
        });
    }

    releases
        .iter()
        .find(|r| r.mainfile.is_some())
        .or_else(|| releases.first())
}

pub async fn check_updates_for_mods(
    client: &ModDbClient,
    mut mods: Vec<LocalMod>,
    preferred_game_version: Option<&str>,
) -> Vec<LocalMod> {
    for m in &mut mods {
        if m.modid.is_empty() {
            continue;
        }
        if let Ok(detail) = client.get_mod_detail(&m.modid).await {
            if let Some(latest_rel) = select_update_release(&detail.releases, preferred_game_version) {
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
                installed_at: None,
                updated_at: None,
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
                installed_at: None,
                updated_at: None,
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

    #[test]
    fn parses_mixed_and_pascal_case_modinfo_keys() {
        // Mixed casing like Electrical Progressive: Core
        let mixed = br#"{
            "type": "code",
            "modid": "electricalprogressivecore",
            "name": "Electrical Progressive: Core",
            "authors": ["Tehtelev", "Kotl"],
            "description": "Electrical logic library.",
            "Version": "3.4.0",
            "dependencies": {
                "game": "1.22.0"
            }
        }"#;
        let parsed_mixed = parse_modinfo_bytes(mixed).unwrap();
        assert_eq!(
            parsed_mixed.modid.as_deref(),
            Some("electricalprogressivecore")
        );
        assert_eq!(
            parsed_mixed.name.as_deref(),
            Some("Electrical Progressive: Core")
        );
        assert_eq!(parsed_mixed.version.as_deref(), Some("3.4.0"));
        assert_eq!(
            parsed_mixed
                .dependencies
                .as_ref()
                .and_then(|d| d.get("game"))
                .map(String::as_str),
            Some("1.22.0")
        );
        assert!(!is_newer_version(
            parsed_mixed.version.as_deref().unwrap(),
            "3.4.0"
        ));

        // Full PascalCase like Chiseled Block Retention / Rock Strata Variety
        let pascal = br#"{
            "Type": "code",
            "ModID": "rockstratavariety",
            "Name": "Rock Strata Variety",
            "Description": "Patches rock strata generation.",
            "Version": "0.0.4",
            "Authors": ["chisps"],
            "Side": "Server",
            "Dependencies": {
                "game": "1.21.0"
            }
        }"#;
        let parsed_pascal = parse_modinfo_bytes(pascal).unwrap();
        assert_eq!(parsed_pascal.modid.as_deref(), Some("rockstratavariety"));
        assert_eq!(parsed_pascal.name.as_deref(), Some("Rock Strata Variety"));
        assert_eq!(parsed_pascal.version.as_deref(), Some("0.0.4"));
        assert_eq!(parsed_pascal.side.as_deref(), Some("Server"));
        assert_eq!(
            parsed_pascal.authors,
            Some(vec!["chisps".to_string()])
        );
        assert_eq!(
            parsed_pascal
                .dependencies
                .as_ref()
                .and_then(|d| d.get("game"))
                .map(String::as_str),
            Some("1.21.0")
        );
    }

    #[test]
    fn parses_trailing_commas_and_comments_while_preserving_urls() {
        let json = br#"{
            // Single-line comment
            "type": "content",
            "modid": "morefogplease",
            "name": "More Fog Please",
            "authors": [
                "Nephelangelo",
            ],
            "description": "Contains \"https://mods.vintagestory.at/morefogplease\" and \\\" /* not a comment */",
            "Website": "https://mods.vintagestory.at/morefogplease",
            "version": "0.0.2",
            /* Block comment before dependencies */
            "dependencies": {
                "game": "1.22.0", // trailing comma before comment
            },
            "RequiredOnServer": true, /* trailing comma + block comment */
        }"#;

        let parsed = parse_modinfo_bytes(json).unwrap();
        assert_eq!(parsed.modid.as_deref(), Some("morefogplease"));
        assert_eq!(parsed.name.as_deref(), Some("More Fog Please"));
        assert_eq!(parsed.version.as_deref(), Some("0.0.2"));
        assert_eq!(parsed.authors, Some(vec!["Nephelangelo".to_string()]));
        assert!(parsed
            .description
            .as_deref()
            .unwrap()
            .contains("/* not a comment */"));
        assert_eq!(
            parsed
                .dependencies
                .as_ref()
                .and_then(|d| d.get("game"))
                .map(String::as_str),
            Some("1.22.0")
        );
    }

    #[test]
    fn parses_lenient_types_control_chars_and_boms() {
        // String authors, null dependencies, null dep value, raw tab, UTF-8 BOM
        let mut utf8_bom = vec![0xEF, 0xBB, 0xBF];
        utf8_bom.extend_from_slice(
            b"{\n\t\"modid\": \"solo\",\n\t\"name\": \"Solo Mod\",\n\t\"version\": \"1.2.3\",\n\t\"authors\": \"SoloAuthor\",\n\t\"description\": \"Line1\tTabbed\",\n\t\"dependencies\": null\n}",
        );
        let parsed = parse_modinfo_bytes(&utf8_bom).unwrap();
        assert_eq!(parsed.modid.as_deref(), Some("solo"));
        assert_eq!(parsed.version.as_deref(), Some("1.2.3"));
        assert_eq!(parsed.authors, Some(vec!["SoloAuthor".to_string()]));
        assert_eq!(parsed.description.as_deref(), Some("Line1\tTabbed"));
        assert_eq!(parsed.dependencies, None);

        // Null dependency version value
        let null_dep_val =
            br#"{"modid":"nulldep","name":"NullDep","version":"1.0.0","dependencies":{"game":null}}"#;
        let parsed_null_dep = parse_modinfo_bytes(null_dep_val).unwrap();
        assert_eq!(
            parsed_null_dep
                .dependencies
                .as_ref()
                .and_then(|d| d.get("game"))
                .map(String::as_str),
            Some("")
        );

        // UTF-16 LE BOM
        let text = r#"{"ModID":"utf16mod","Name":"UTF16 Mod","Version":"2.5.0"}"#;
        let mut utf16_le = vec![0xFF, 0xFE];
        for unit in text.encode_utf16() {
            utf16_le.extend_from_slice(&unit.to_le_bytes());
        }
        let parsed_u16 = parse_modinfo_bytes(&utf16_le).unwrap();
        assert_eq!(parsed_u16.modid.as_deref(), Some("utf16mod"));
        assert_eq!(parsed_u16.name.as_deref(), Some("UTF16 Mod"));
        assert_eq!(parsed_u16.version.as_deref(), Some("2.5.0"));
    }

    #[test]
    fn read_mod_zip_prefers_root_case_insensitive_and_supports_backslash_paths() {
        let dir = tempdir().unwrap();

        // Capitalized root ModInfo.json should win over earlier nested nested/modinfo.json
        let root_wins_zip = dir.path().join("ChiseledBlockRetention-2.0.1.zip");
        {
            let file = fs::File::create(&root_wins_zip).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file("nested/modinfo.json", SimpleFileOptions::default())
                .unwrap();
            zip.write_all(br#"{"modid":"wrong","name":"Wrong","version":"9.9.9"}"#)
                .unwrap();
            zip.start_file("ModInfo.json", SimpleFileOptions::default())
                .unwrap();
            zip.write_all(
                br#"{"Type":"content","Name":"Chiseled Block Retention","Version":"2.0.1","ModID":"cbr"}"#,
            )
            .unwrap();
            zip.finish().unwrap();
        }
        let parsed_root =
            read_mod_zip(&root_wins_zip, "ChiseledBlockRetention-2.0.1.zip".to_string(), true);
        assert_eq!(parsed_root.modid, "cbr");
        assert_eq!(parsed_root.name, "Chiseled Block Retention");
        assert_eq!(parsed_root.version, "2.0.1");

        // Windows backslash separator inside zip archive
        let backslash_zip = dir.path().join("backslash_mod.zip");
        {
            let file = fs::File::create(&backslash_zip).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            zip.start_file(r"subfolder\ModInfo.json", SimpleFileOptions::default())
                .unwrap();
            zip.write_all(br#"{"modid":"genelib","name":"Genelib","version":"3.2.1",}"#)
                .unwrap();
            zip.finish().unwrap();
        }
        let parsed_bs = read_mod_zip(&backslash_zip, "backslash_mod.zip".to_string(), true);
        assert_eq!(parsed_bs.modid, "genelib");
        assert_eq!(parsed_bs.name, "Genelib");
        assert_eq!(parsed_bs.version, "3.2.1");
    }

    #[test]
    fn select_update_release_respects_preferred_game_version() {
        let make_release = |ver: &str, tags: Vec<&str>| crate::models::ModDbRelease {
            releaseid: 1,
            mainfile: Some(format!("https://example.com/{ver}.zip")),
            filename: Some(format!("mod-{ver}.zip")),
            fileid: None,
            downloads: Some(0),
            tags: tags.into_iter().map(String::from).collect(),
            modidstr: None,
            modversion: Some(ver.to_string()),
            created: None,
            changelog: None,
        };

        let releases = vec![
            make_release("2.0.0", vec!["1.23.0", "1.23.1"]),
            make_release("1.5.0", vec!["1.22.7", "1.22.6"]),
            make_release("1.4.0", vec!["1.22.7"]),
        ];

        // With 1.22.7 configured, must pick 1.5.0 and NOT 2.0.0 (which is for 1.23.0+).
        let picked = select_update_release(&releases, Some("1.22.7")).unwrap();
        assert_eq!(picked.modversion.as_deref(), Some("1.5.0"));

        // Leading 'v' on game version should still match.
        let picked_v = select_update_release(&releases, Some("v1.22.7")).unwrap();
        assert_eq!(picked_v.modversion.as_deref(), Some("1.5.0"));

        // If no release matches the configured game version, return None rather than an incompatible release.
        assert!(select_update_release(&releases, Some("1.21.0")).is_none());

        // Without a configured game version, fall back to the latest release with a mainfile.
        let picked_none = select_update_release(&releases, None).unwrap();
        assert_eq!(picked_none.modversion.as_deref(), Some("2.0.0"));
    }
}
