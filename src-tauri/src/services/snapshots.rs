use crate::models::{
    LocalMod, ModProfile, ModpackManifest, ModpackModEntry, ProfileSnapshot, SnapshotCloneResult,
    SnapshotConfigEntry, SnapshotListResponse, SnapshotModEntry, SnapshotModSimple,
    SnapshotModVersionChange, SnapshotRestorePreview, SnapshotRestoreResult, SnapshotStorageStats,
    SnapshotSummary,
};
use crate::services::local_mods::{disabled_mods_dir, mods_dir, move_file_safely, scan_local_mods};
use crate::services::mod_configs::{list_mod_configs, mod_config_dir};
use crate::services::profiles::{create_profile, load_profiles, save_profiles};
use crate::services::security::{
    ensure_no_symlink_escape, is_windows_reserved_name, validate_mod_filename, write_file_atomic,
};
use rand::prelude::*;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

const HASH_CHUNK_BYTES: usize = 64 * 1024;

pub fn snapshots_root(config_dir: &Path) -> PathBuf {
    config_dir.join("snapshots")
}

fn manifests_dir(config_dir: &Path) -> PathBuf {
    snapshots_root(config_dir).join("manifests")
}

fn blobs_dir(config_dir: &Path) -> PathBuf {
    snapshots_root(config_dir).join("blobs")
}

fn validate_snapshot_id(id: &str) -> Result<String, String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid snapshot ID".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_sha256(hash: &str) -> Result<String, String> {
    let trimmed = hash.trim();
    if trimmed.len() != 64
        || !trimmed
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err("Invalid SHA-256 hash".to_string());
    }
    Ok(trimmed.to_string())
}

fn resolve_safe_config_rel_path(data_path: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err("Config path cannot be empty".to_string());
    }
    let rel = Path::new(trimmed);
    if rel.is_absolute() {
        return Err("Config path must be relative".to_string());
    }
    let mut has_normal = false;
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => {
                has_normal = true;
                let s = part
                    .to_str()
                    .ok_or_else(|| "Invalid UTF-8 in config path".to_string())?;
                if is_windows_reserved_name(s) {
                    return Err("Config path uses a reserved system name".to_string());
                }
            }
            _ => return Err("Invalid config path".to_string()),
        }
    }
    if !has_normal {
        return Err("Invalid config path".to_string());
    }
    let is_json = rel
        .extension()
        .and_then(|s| s.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("json"))
        .unwrap_or(false);
    if !is_json {
        return Err("Config file must have a .json extension".to_string());
    }
    Ok(mod_config_dir(data_path).join(rel))
}

pub fn is_auto_trigger(trigger: &str) -> bool {
    matches!(
        trigger,
        "auto_update_all" | "auto_modpack_import" | "auto_pre_rollback"
    )
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn now_unix_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn generate_snapshot_id() -> String {
    let mut rand_bytes = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut rand_bytes);
    format!("snap_{}_{}", now_unix_millis(), hex::encode(rand_bytes))
}

fn to_summary(snap: &ProfileSnapshot) -> SnapshotSummary {
    let total_mod_bytes = snap.mods.iter().map(|m| m.size_bytes).sum();
    SnapshotSummary {
        id: snap.id.clone(),
        profile_id: snap.profile_id.clone(),
        profile_name: snap.profile_name.clone(),
        label: snap.label.clone(),
        note: snap.note.clone(),
        trigger: snap.trigger.clone(),
        created_at_unix: snap.created_at_unix,
        game_version: snap.game_version.clone(),
        mod_count: snap.mods.len(),
        config_count: snap.configs.len(),
        total_mod_bytes,
    }
}

fn hash_file_sha256(path: &Path) -> Result<(String, u64), String> {
    let file = File::open(path)
        .map_err(|e| format!("Failed to open {} for hashing: {e}", path.display()))?;
    let mut reader = BufReader::with_capacity(HASH_CHUNK_BYTES, file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; HASH_CHUNK_BYTES];
    let mut total: u64 = 0;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {} for hashing: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total = total.saturating_add(n as u64);
    }

    Ok((hex::encode(hasher.finalize()), total))
}

fn store_blob_from_path(config_dir: &Path, src_path: &Path) -> Result<(String, u64), String> {
    let (hash, size) = hash_file_sha256(src_path)?;
    let dir = blobs_dir(config_dir);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create snapshot blobs directory: {e}"))?;

    let blob_path = dir.join(&hash);
    if blob_path.is_file() {
        return Ok((hash, size));
    }

    let mut rand_bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut rand_bytes);
    let tmp_path = dir.join(format!(
        ".{hash}.{}.{}.tmp",
        std::process::id(),
        hex::encode(rand_bytes)
    ));

    let write_res = (|| -> Result<(), String> {
        let src = File::open(src_path)
            .map_err(|e| format!("Failed to open {} for backup: {e}", src_path.display()))?;
        let mut reader = BufReader::with_capacity(HASH_CHUNK_BYTES, src);
        let mut dst = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to create blob temp file: {e}"))?;

        let mut buf = [0u8; HASH_CHUNK_BYTES];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Failed to read {} during backup: {e}", src_path.display()))?;
            if n == 0 {
                break;
            }
            dst.write_all(&buf[..n])
                .map_err(|e| format!("Failed to write snapshot blob: {e}"))?;
        }
        dst.sync_all()
            .map_err(|e| format!("Failed to sync snapshot blob: {e}"))?;
        drop(dst);

        if let Err(err) = fs::rename(&tmp_path, &blob_path) {
            if blob_path.is_file() {
                let _ = fs::remove_file(&tmp_path);
            } else {
                return Err(format!("Failed to finalize snapshot blob: {err}"));
            }
        }
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res?;
    Ok((hash, size))
}

fn copy_blob_to_path_atomic(
    config_dir: &Path,
    sha256: &str,
    dest_path: &Path,
) -> Result<(), String> {
    let valid_hash = validate_sha256(sha256)?;
    let blob_path = blobs_dir(config_dir).join(&valid_hash);
    if !blob_path.is_file() {
        return Err(format!("Missing snapshot backup blob '{valid_hash}'"));
    }

    let parent = dest_path
        .parent()
        .ok_or_else(|| "Invalid destination path for blob restore".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;

    let file_name = dest_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("restored");
    let mut rand_bytes = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut rand_bytes);
    let tmp_path = parent.join(format!(
        ".{file_name}.{}.{}.tmp",
        std::process::id(),
        hex::encode(rand_bytes)
    ));

    let write_res = (|| -> Result<(), String> {
        let src = File::open(&blob_path)
            .map_err(|e| format!("Failed to open snapshot blob '{valid_hash}': {e}"))?;
        let mut reader = BufReader::with_capacity(HASH_CHUNK_BYTES, src);
        let mut dst = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to create restore temp file: {e}"))?;

        let mut hasher = Sha256::new();
        let mut buf = [0u8; HASH_CHUNK_BYTES];
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Failed to read snapshot blob '{valid_hash}': {e}"))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            dst.write_all(&buf[..n])
                .map_err(|e| format!("Failed to write restored file: {e}"))?;
        }

        let actual_hash = hex::encode(hasher.finalize());
        if actual_hash != valid_hash {
            return Err(format!(
                "Snapshot blob '{valid_hash}' failed integrity check (corrupted backup)"
            ));
        }

        dst.sync_all()
            .map_err(|e| format!("Failed to sync restored file: {e}"))?;
        drop(dst);

        if dest_path.exists() {
            let _ = fs::remove_file(dest_path);
        }
        fs::rename(&tmp_path, dest_path)
            .map_err(|e| format!("Failed to place restored file {}: {e}", dest_path.display()))?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

fn manifest_path(config_dir: &Path, snapshot_id: &str) -> Result<PathBuf, String> {
    let valid_id = validate_snapshot_id(snapshot_id)?;
    Ok(manifests_dir(config_dir).join(format!("{valid_id}.json")))
}

fn load_snapshot_manifest(config_dir: &Path, snapshot_id: &str) -> Result<ProfileSnapshot, String> {
    let path = manifest_path(config_dir, snapshot_id)?;
    if !path.is_file() {
        return Err(format!("Snapshot '{snapshot_id}' not found"));
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read snapshot '{snapshot_id}': {e}"))?;
    serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse snapshot '{snapshot_id}': {e}"))
}

fn save_snapshot_manifest(config_dir: &Path, snap: &ProfileSnapshot) -> Result<(), String> {
    let path = manifest_path(config_dir, &snap.id)?;
    let json = serde_json::to_string_pretty(snap)
        .map_err(|e| format!("Failed to serialize snapshot: {e}"))?;
    write_file_atomic(&path, json.as_bytes())
}

fn load_all_manifests(config_dir: &Path) -> Result<Vec<ProfileSnapshot>, String> {
    let dir = manifests_dir(config_dir);
    if !dir.is_dir() {
        return Ok(vec![]);
    }

    let entries = fs::read_dir(&dir)
        .map_err(|e| format!("Failed to read snapshot manifests directory: {e}"))?;

    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() || !ft.is_file() {
            continue;
        }
        let path = entry.path();
        let is_json = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("json"))
            .unwrap_or(false);
        if !is_json {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(snap) = serde_json::from_str::<ProfileSnapshot>(&raw) {
                out.push(snap);
            }
        }
    }
    Ok(out)
}

fn compute_storage_stats(
    config_dir: &Path,
    manifests: &[ProfileSnapshot],
) -> SnapshotStorageStats {
    let mut manual_snapshots = 0usize;
    let mut auto_snapshots = 0usize;
    let mut per_profile_counts: HashMap<String, usize> = HashMap::new();

    for snap in manifests {
        if is_auto_trigger(&snap.trigger) {
            auto_snapshots += 1;
        } else {
            manual_snapshots += 1;
        }
        *per_profile_counts
            .entry(snap.profile_id.clone())
            .or_insert(0) += 1;
    }

    let mut total_blobs = 0usize;
    let mut total_disk_bytes = 0u64;

    if let Ok(entries) = fs::read_dir(blobs_dir(config_dir)) {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            if let Some(name) = entry.file_name().to_str() {
                if name.starts_with('.') {
                    continue;
                }
            }
            total_blobs += 1;
            total_disk_bytes = total_disk_bytes
                .saturating_add(entry.metadata().map(|m| m.len()).unwrap_or(0));
        }
    }

    if let Ok(entries) = fs::read_dir(manifests_dir(config_dir)) {
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_file() {
                continue;
            }
            total_disk_bytes = total_disk_bytes
                .saturating_add(entry.metadata().map(|m| m.len()).unwrap_or(0));
        }
    }

    SnapshotStorageStats {
        total_snapshots: manifests.len(),
        manual_snapshots,
        auto_snapshots,
        total_blobs,
        total_disk_bytes,
        per_profile_counts,
    }
}

pub fn gc_unreferenced_blobs(config_dir: &Path) -> Result<usize, String> {
    let bdir = blobs_dir(config_dir);
    if !bdir.is_dir() {
        return Ok(0);
    }

    let manifests = load_all_manifests(config_dir)?;
    let mut referenced: HashSet<String> = HashSet::new();
    for snap in &manifests {
        for m in &snap.mods {
            referenced.insert(m.sha256.clone());
        }
        for c in &snap.configs {
            referenced.insert(c.sha256.clone());
        }
    }

    let mut removed = 0usize;
    let entries = fs::read_dir(&bdir)
        .map_err(|e| format!("Failed to read snapshot blobs directory: {e}"))?;
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() || !ft.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if !referenced.contains(&name) && fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }

    Ok(removed)
}

fn prune_auto_snapshots_internal(
    config_dir: &Path,
    profile_id: Option<&str>,
    keep_per_profile: usize,
) -> Result<usize, String> {
    let manifests = load_all_manifests(config_dir)?;
    let mut by_profile: HashMap<String, Vec<ProfileSnapshot>> = HashMap::new();

    for snap in manifests {
        if !is_auto_trigger(&snap.trigger) {
            continue;
        }
        if let Some(pid) = profile_id {
            if snap.profile_id != pid {
                continue;
            }
        }
        by_profile
            .entry(snap.profile_id.clone())
            .or_default()
            .push(snap);
    }

    let mut deleted = 0usize;
    for (_, mut snaps) in by_profile {
        snaps.sort_by(|a, b| {
            b.created_at_unix
                .cmp(&a.created_at_unix)
                .then_with(|| b.id.cmp(&a.id))
        });
        for old in snaps.into_iter().skip(keep_per_profile) {
            if let Ok(path) = manifest_path(config_dir, &old.id) {
                if path.is_file() && fs::remove_file(&path).is_ok() {
                    deleted += 1;
                }
            }
        }
    }

    if deleted > 0 {
        gc_unreferenced_blobs(config_dir)?;
    }
    Ok(deleted)
}

pub fn create_snapshot(
    config_dir: &Path,
    data_path: &Path,
    profile_id: &str,
    label: Option<String>,
    note: Option<String>,
    trigger: &str,
    max_auto_per_profile: u32,
) -> Result<SnapshotSummary, String> {
    let profiles = load_profiles(config_dir, Some(data_path))?;
    let profile = profiles
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or_else(|| format!("Profile '{profile_id}' not found"))?;

    let local_mods = scan_local_mods(data_path)?;
    let mut best_by_modid: HashMap<String, LocalMod> = HashMap::new();
    for m in local_mods {
        let key = m.modid.to_lowercase();
        match best_by_modid.get(&key) {
            Some(existing) if existing.enabled && !m.enabled => {}
            _ => {
                best_by_modid.insert(key, m);
            }
        }
    }

    let enabled_dir = mods_dir(data_path);
    let disabled_dir = disabled_mods_dir(data_path);
    let mut seen_modids: HashSet<String> = HashSet::new();
    let mut snapshot_mods: Vec<SnapshotModEntry> = Vec::new();

    for modid in &profile.enabled_modids {
        let lower = modid.to_lowercase();
        if !seen_modids.insert(lower.clone()) {
            continue;
        }
        let Some(local) = best_by_modid.get(&lower) else {
            continue;
        };

        let safe_filename = validate_mod_filename(&local.filename)?;
        let base_dir = if local.enabled {
            &enabled_dir
        } else {
            &disabled_dir
        };
        let mod_path = base_dir.join(&safe_filename);
        if !mod_path.is_file() {
            continue;
        }
        ensure_no_symlink_escape(base_dir, &mod_path)?;

        let (sha256, size_bytes) = store_blob_from_path(config_dir, &mod_path)?;
        snapshot_mods.push(SnapshotModEntry {
            modid: local.modid.clone(),
            name: local.name.clone(),
            version: local.version.clone(),
            filename: safe_filename,
            side: local.side.clone(),
            sha256,
            size_bytes,
        });
    }
    snapshot_mods.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let cfg_root = mod_config_dir(data_path);
    let mut snapshot_configs: Vec<SnapshotConfigEntry> = Vec::new();
    if cfg_root.is_dir() {
        for cfg in list_mod_configs(data_path)? {
            let full_path = resolve_safe_config_rel_path(data_path, &cfg.rel_path)?;
            if !full_path.is_file() {
                continue;
            }
            ensure_no_symlink_escape(&cfg_root, &full_path)?;
            let (sha256, size_bytes) = store_blob_from_path(config_dir, &full_path)?;
            snapshot_configs.push(SnapshotConfigEntry {
                rel_path: cfg.rel_path,
                sha256,
                size_bytes,
            });
        }
    }

    let trimmed_label = label
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| match trigger {
            "auto_update_all" => "Before Update All".to_string(),
            "auto_modpack_import" => "Before Modpack Import".to_string(),
            "auto_pre_rollback" => "Before Rollback".to_string(),
            _ => "Manual Snapshot".to_string(),
        });

    let trimmed_note = note.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    let snapshot = ProfileSnapshot {
        format_version: 1,
        id: generate_snapshot_id(),
        profile_id: profile.id,
        profile_name: profile.name,
        label: trimmed_label,
        note: trimmed_note,
        trigger: trigger.to_string(),
        created_at_unix: now_unix_secs(),
        game_version: profile.settings.game_version.clone(),
        profile_settings: profile.settings,
        enabled_modids: profile.enabled_modids,
        mods: snapshot_mods,
        configs: snapshot_configs,
    };

    save_snapshot_manifest(config_dir, &snapshot)?;

    if is_auto_trigger(trigger) && max_auto_per_profile > 0 {
        prune_auto_snapshots_internal(
            config_dir,
            Some(&snapshot.profile_id),
            max_auto_per_profile as usize,
        )?;
    }

    Ok(to_summary(&snapshot))
}

pub fn list_snapshots(
    config_dir: &Path,
    profile_id: Option<&str>,
) -> Result<SnapshotListResponse, String> {
    let manifests = load_all_manifests(config_dir)?;
    let stats = compute_storage_stats(config_dir, &manifests);

    let mut filtered: Vec<&ProfileSnapshot> = manifests
        .iter()
        .filter(|s| profile_id.map(|pid| s.profile_id == pid).unwrap_or(true))
        .collect();

    filtered.sort_by(|a, b| {
        b.created_at_unix
            .cmp(&a.created_at_unix)
            .then_with(|| b.id.cmp(&a.id))
    });

    let snapshots = filtered.into_iter().map(to_summary).collect();
    Ok(SnapshotListResponse { snapshots, stats })
}

pub fn update_snapshot_metadata(
    config_dir: &Path,
    snapshot_id: &str,
    label: String,
    note: Option<String>,
) -> Result<SnapshotSummary, String> {
    let trimmed_label = label.trim().to_string();
    if trimmed_label.is_empty() {
        return Err("Snapshot label cannot be empty".to_string());
    }
    let mut snap = load_snapshot_manifest(config_dir, snapshot_id)?;
    snap.label = trimmed_label;
    snap.note = note.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    save_snapshot_manifest(config_dir, &snap)?;
    Ok(to_summary(&snap))
}

pub fn delete_snapshot(
    config_dir: &Path,
    snapshot_id: &str,
) -> Result<SnapshotStorageStats, String> {
    let path = manifest_path(config_dir, snapshot_id)?;
    if path.is_file() {
        fs::remove_file(&path)
            .map_err(|e| format!("Failed to delete snapshot '{snapshot_id}': {e}"))?;
    }
    gc_unreferenced_blobs(config_dir)?;
    let manifests = load_all_manifests(config_dir)?;
    Ok(compute_storage_stats(config_dir, &manifests))
}

pub fn delete_snapshots_for_profile(
    config_dir: &Path,
    profile_id: &str,
) -> Result<SnapshotStorageStats, String> {
    let manifests = load_all_manifests(config_dir)?;
    let mut removed = 0usize;
    for snap in manifests {
        if snap.profile_id == profile_id {
            if let Ok(path) = manifest_path(config_dir, &snap.id) {
                if path.is_file() && fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    if removed > 0 {
        gc_unreferenced_blobs(config_dir)?;
    }
    let remaining = load_all_manifests(config_dir)?;
    Ok(compute_storage_stats(config_dir, &remaining))
}

pub fn prune_auto_snapshots(
    config_dir: &Path,
    profile_id: Option<&str>,
    keep_per_profile: usize,
) -> Result<SnapshotStorageStats, String> {
    prune_auto_snapshots_internal(config_dir, profile_id, keep_per_profile)?;
    let remaining = load_all_manifests(config_dir)?;
    Ok(compute_storage_stats(config_dir, &remaining))
}

fn local_mod_path(data_path: &Path, m: &LocalMod) -> PathBuf {
    if m.enabled {
        mods_dir(data_path).join(&m.filename)
    } else {
        disabled_mods_dir(data_path).join(&m.filename)
    }
}

pub fn preview_restore(
    config_dir: &Path,
    data_path: &Path,
    active_profile_id: Option<&str>,
    snapshot_id: &str,
) -> Result<SnapshotRestorePreview, String> {
    let snap = load_snapshot_manifest(config_dir, snapshot_id)?;
    let local_mods = scan_local_mods(data_path)?;
    let bdir = blobs_dir(config_dir);

    let mut local_by_modid: HashMap<String, Vec<LocalMod>> = HashMap::new();
    for m in &local_mods {
        local_by_modid
            .entry(m.modid.to_lowercase())
            .or_default()
            .push(m.clone());
    }

    let mut missing_blobs = Vec::new();
    let mut mods_to_restore = Vec::new();
    let mut mods_to_change_version = Vec::new();
    let mut mods_to_enable = Vec::new();
    let mut snapshot_modids = HashSet::new();

    for entry in &snap.mods {
        snapshot_modids.insert(entry.modid.to_lowercase());
        if !bdir.join(&entry.sha256).is_file() {
            missing_blobs.push(format!("Mod: {} ({})", entry.filename, entry.sha256));
        }

        let candidates = local_by_modid.get(&entry.modid.to_lowercase());
        let preferred = candidates.and_then(|list| {
            list.iter()
                .find(|m| m.enabled)
                .or_else(|| list.first())
        });

        match preferred {
            None => {
                mods_to_restore.push(SnapshotModSimple {
                    modid: entry.modid.clone(),
                    name: entry.name.clone(),
                    version: entry.version.clone(),
                    filename: entry.filename.clone(),
                });
            }
            Some(curr) => {
                let curr_path = local_mod_path(data_path, curr);
                let curr_hash = hash_file_sha256(&curr_path)
                    .map(|(h, _)| h)
                    .unwrap_or_default();
                if curr_hash != entry.sha256
                    || curr.version != entry.version
                    || curr.filename != entry.filename
                {
                    mods_to_change_version.push(SnapshotModVersionChange {
                        modid: entry.modid.clone(),
                        name: entry.name.clone(),
                        current_version: curr.version.clone(),
                        snapshot_version: entry.version.clone(),
                        current_filename: curr.filename.clone(),
                        snapshot_filename: entry.filename.clone(),
                    });
                } else if !curr.enabled {
                    mods_to_enable.push(SnapshotModSimple {
                        modid: entry.modid.clone(),
                        name: entry.name.clone(),
                        version: entry.version.clone(),
                        filename: entry.filename.clone(),
                    });
                }
            }
        }
    }

    let mut mods_to_disable = Vec::new();
    for m in &local_mods {
        if m.enabled && !snapshot_modids.contains(&m.modid.to_lowercase()) {
            mods_to_disable.push(SnapshotModSimple {
                modid: m.modid.clone(),
                name: m.name.clone(),
                version: m.version.clone(),
                filename: m.filename.clone(),
            });
        }
    }

    let mut configs_changed = Vec::new();
    let mut configs_unchanged_count = 0usize;
    for cfg in &snap.configs {
        if !bdir.join(&cfg.sha256).is_file() {
            missing_blobs.push(format!("Config: {} ({})", cfg.rel_path, cfg.sha256));
        }
        let target_path = resolve_safe_config_rel_path(data_path, &cfg.rel_path);
        let matches = target_path
            .ok()
            .filter(|p| p.is_file())
            .and_then(|p| hash_file_sha256(&p).ok())
            .map(|(h, _)| h == cfg.sha256)
            .unwrap_or(false);
        if matches {
            configs_unchanged_count += 1;
        } else {
            configs_changed.push(cfg.rel_path.clone());
        }
    }

    let will_switch_profile = active_profile_id != Some(snap.profile_id.as_str());

    Ok(SnapshotRestorePreview {
        snapshot: to_summary(&snap),
        target_profile_id: snap.profile_id,
        target_profile_name: snap.profile_name,
        will_switch_profile,
        mods_to_restore,
        mods_to_change_version,
        mods_to_enable,
        mods_to_disable,
        configs_changed,
        configs_unchanged_count,
        missing_blobs,
    })
}

pub fn restore_snapshot(
    config_dir: &Path,
    data_path: &Path,
    active_profile_id: Option<&str>,
    snapshot_id: &str,
    restore_configs: bool,
    create_safety_snapshot: bool,
    max_auto_per_profile: u32,
) -> Result<SnapshotRestoreResult, String> {
    let snap = load_snapshot_manifest(config_dir, snapshot_id)?;
    let bdir = blobs_dir(config_dir);

    // Pre-flight blob verification before mutating any game files
    for entry in &snap.mods {
        let valid_hash = validate_sha256(&entry.sha256)?;
        if !bdir.join(&valid_hash).is_file() {
            return Err(format!(
                "Cannot roll back: backup file for '{}' ({}) is missing",
                entry.name, entry.filename
            ));
        }
    }
    if restore_configs {
        for cfg in &snap.configs {
            let valid_hash = validate_sha256(&cfg.sha256)?;
            if !bdir.join(&valid_hash).is_file() {
                return Err(format!(
                    "Cannot roll back: backup file for config '{}' is missing",
                    cfg.rel_path
                ));
            }
        }
    }

    let safety_snapshot = if create_safety_snapshot {
        let safety_pid = active_profile_id.unwrap_or("default");
        let existing_profiles = load_profiles(config_dir, Some(data_path))?;
        if existing_profiles.iter().any(|p| p.id == safety_pid) {
            Some(create_snapshot(
                config_dir,
                data_path,
                safety_pid,
                Some(format!("Before rollback to {}", snap.label)),
                None,
                "auto_pre_rollback",
                max_auto_per_profile,
            )?)
        } else {
            None
        }
    } else {
        None
    };

    let enabled_dir = mods_dir(data_path);
    let disabled_dir = disabled_mods_dir(data_path);
    fs::create_dir_all(&enabled_dir)
        .map_err(|e| format!("Failed to create Mods directory: {e}"))?;
    fs::create_dir_all(&disabled_dir)
        .map_err(|e| format!("Failed to create ModsDisabled directory: {e}"))?;

    let local_mods = scan_local_mods(data_path)?;
    let mut local_by_modid: HashMap<String, Vec<LocalMod>> = HashMap::new();
    for m in &local_mods {
        local_by_modid
            .entry(m.modid.to_lowercase())
            .or_default()
            .push(m.clone());
    }

    let mut snapshot_modids = HashSet::new();
    let mut restored_mods_count = 0usize;

    for entry in &snap.mods {
        let lower = entry.modid.to_lowercase();
        snapshot_modids.insert(lower.clone());
        let safe_filename = validate_mod_filename(&entry.filename)?;
        let dest_enabled = enabled_dir.join(&safe_filename);
        ensure_no_symlink_escape(&enabled_dir, &dest_enabled)?;

        let existing_list = local_by_modid
            .get(&lower)
            .cloned()
            .unwrap_or_default();

        let mut exact_enabled = false;
        let mut exact_disabled_path: Option<PathBuf> = None;
        let mut to_remove: Vec<(PathBuf, PathBuf)> = Vec::new();

        for existing in existing_list {
            let base = if existing.enabled {
                &enabled_dir
            } else {
                &disabled_dir
            };
            let p = base.join(&existing.filename);
            ensure_no_symlink_escape(base, &p)?;

            let hash_matches = existing.filename == safe_filename
                && hash_file_sha256(&p)
                    .map(|(h, _)| h == entry.sha256)
                    .unwrap_or(false);

            if hash_matches && existing.enabled && !exact_enabled {
                exact_enabled = true;
            } else if hash_matches && !existing.enabled && exact_disabled_path.is_none() && !exact_enabled {
                exact_disabled_path = Some(p);
            } else {
                to_remove.push((base.to_path_buf(), p));
            }
        }

        for (base, p) in to_remove {
            ensure_no_symlink_escape(&base, &p)?;
            if p.is_file() {
                fs::remove_file(&p).map_err(|e| {
                    format!("Failed to remove conflicting mod file {}: {e}", p.display())
                })?;
            }
        }

        if exact_enabled {
            continue;
        }

        if let Some(disabled_src) = exact_disabled_path {
            if dest_enabled.exists() {
                ensure_no_symlink_escape(&enabled_dir, &dest_enabled)?;
                fs::remove_file(&dest_enabled).map_err(|e| {
                    format!("Failed to replace destination mod {}: {e}", dest_enabled.display())
                })?;
            }
            move_file_safely(&disabled_src, &dest_enabled)?;
            restored_mods_count += 1;
        } else {
            copy_blob_to_path_atomic(config_dir, &entry.sha256, &dest_enabled)?;
            restored_mods_count += 1;
        }
    }

    // Move mods installed after the snapshot to ModsDisabled (non-destructive)
    let mut disabled_extra_mods_count = 0usize;
    for m in &local_mods {
        if !m.enabled || snapshot_modids.contains(&m.modid.to_lowercase()) {
            continue;
        }
        let safe_filename = validate_mod_filename(&m.filename)?;
        let src = enabled_dir.join(&safe_filename);
        let dst = disabled_dir.join(&safe_filename);
        ensure_no_symlink_escape(&enabled_dir, &src)?;
        ensure_no_symlink_escape(&disabled_dir, &dst)?;
        if src.is_file() {
            if dst.exists() {
                fs::remove_file(&dst).map_err(|e| {
                    format!("Failed to overwrite disabled mod {}: {e}", dst.display())
                })?;
            }
            move_file_safely(&src, &dst)?;
            disabled_extra_mods_count += 1;
        }
    }

    let mut restored_configs_count = 0usize;
    if restore_configs {
        let cfg_root = mod_config_dir(data_path);
        fs::create_dir_all(&cfg_root)
            .map_err(|e| format!("Failed to create ModConfig directory: {e}"))?;
        for cfg in &snap.configs {
            let dest = resolve_safe_config_rel_path(data_path, &cfg.rel_path)?;
            ensure_no_symlink_escape(&cfg_root, &dest)?;
            let unchanged = dest.is_file()
                && hash_file_sha256(&dest)
                    .map(|(h, _)| h == cfg.sha256)
                    .unwrap_or(false);
            if !unchanged {
                copy_blob_to_path_atomic(config_dir, &cfg.sha256, &dest)?;
                restored_configs_count += 1;
            }
        }
    }

    let mut profiles = load_profiles(config_dir, Some(data_path))?;
    let restored_profile = if let Some(target) = profiles
        .iter_mut()
        .find(|p| p.id == snap.profile_id)
    {
        target.enabled_modids = snap.enabled_modids.clone();
        target.settings = snap.profile_settings.clone();
        target.clone()
    } else {
        let recreated = ModProfile {
            id: snap.profile_id.clone(),
            name: snap.profile_name.clone(),
            is_builtin: snap.profile_id == "default" || snap.profile_id == "vanilla",
            enabled_modids: snap.enabled_modids.clone(),
            created_at: "Restored".to_string(),
            settings: snap.profile_settings.clone(),
        };
        profiles.push(recreated.clone());
        recreated
    };
    save_profiles(config_dir, &profiles)?;

    Ok(SnapshotRestoreResult {
        restored_profile,
        safety_snapshot,
        restored_mods_count,
        disabled_extra_mods_count,
        restored_configs_count,
    })
}

pub fn clone_snapshot_to_profile(
    config_dir: &Path,
    data_path: &Path,
    active_profile_id: Option<&str>,
    snapshot_id: &str,
    new_name: String,
    restore_now: bool,
    restore_configs: bool,
    max_auto_per_profile: u32,
) -> Result<SnapshotCloneResult, String> {
    let source = load_snapshot_manifest(config_dir, snapshot_id)?;
    let created = create_profile(config_dir, Some(data_path), new_name, false)?;

    let mut profiles = load_profiles(config_dir, Some(data_path))?;
    let mut updated_settings = source.profile_settings.clone();
    for m in &source.mods {
        updated_settings
            .pinned_mod_versions
            .insert(m.modid.to_lowercase(), m.version.clone());
    }

    let updated_profile = {
        let target = profiles
            .iter_mut()
            .find(|p| p.id == created.id)
            .ok_or_else(|| "Newly created profile disappeared".to_string())?;
        target.enabled_modids = source.enabled_modids.clone();
        target.settings = updated_settings.clone();
        target.clone()
    };
    save_profiles(config_dir, &profiles)?;

    let cloned_manifest = ProfileSnapshot {
        format_version: 1,
        id: generate_snapshot_id(),
        profile_id: updated_profile.id.clone(),
        profile_name: updated_profile.name.clone(),
        label: format!("Cloned from {}", source.label),
        note: source.note.clone(),
        trigger: "cloned".to_string(),
        created_at_unix: now_unix_secs(),
        game_version: source.game_version.clone(),
        profile_settings: updated_settings,
        enabled_modids: source.enabled_modids.clone(),
        mods: source.mods.clone(),
        configs: source.configs.clone(),
    };
    save_snapshot_manifest(config_dir, &cloned_manifest)?;
    let cloned_summary = to_summary(&cloned_manifest);

    let restore_result = if restore_now {
        Some(restore_snapshot(
            config_dir,
            data_path,
            active_profile_id,
            &cloned_manifest.id,
            restore_configs,
            true,
            max_auto_per_profile,
        )?)
    } else {
        None
    };

    Ok(SnapshotCloneResult {
        profile: restore_result
            .as_ref()
            .map(|r| r.restored_profile.clone())
            .unwrap_or(updated_profile),
        cloned_snapshot: cloned_summary,
        restore_result,
    })
}

pub fn build_manifest_from_snapshot(
    config_dir: &Path,
    snapshot_id: &str,
    pack_name: Option<String>,
    author: Option<String>,
    description: Option<String>,
    include_configs: bool,
) -> Result<(ModpackManifest, ProfileSnapshot), String> {
    let snap = load_snapshot_manifest(config_dir, snapshot_id)?;

    let mut mods: Vec<ModpackModEntry> = snap
        .mods
        .iter()
        .map(|m| ModpackModEntry {
            modid: m.modid.clone(),
            name: m.name.clone(),
            version: Some(m.version.clone()),
            pinned: true,
            side: Some(m.side.clone()),
        })
        .collect();
    mods.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let included_configs = if include_configs {
        snap.configs.iter().map(|c| c.rel_path.clone()).collect()
    } else {
        vec![]
    };

    let name = pack_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{} - {}", snap.profile_name, snap.label));

    let manifest = ModpackManifest {
        format_version: 1,
        name,
        author: author.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        description: description
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        game_version: snap.game_version.clone(),
        created_at: format!("unix:{}", snap.created_at_unix),
        mods,
        included_configs,
    };

    Ok((manifest, snap))
}

pub fn export_snapshot_modpack_file(
    config_dir: &Path,
    snapshot_id: &str,
    dest_path: &Path,
    pack_name: Option<String>,
    author: Option<String>,
    description: Option<String>,
    include_configs: bool,
) -> Result<ModpackManifest, String> {
    let (manifest, snap) = build_manifest_from_snapshot(
        config_dir,
        snapshot_id,
        pack_name,
        author,
        description,
        include_configs,
    )?;

    let is_zip = dest_path
        .extension()
        .and_then(|s| s.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("zip"))
        .unwrap_or(false)
        || include_configs;

    if is_zip {
        let bdir = blobs_dir(config_dir);
        let file = File::create(dest_path)
            .map_err(|e| format!("Failed to create modpack archive: {e}"))?;
        let mut zip = ZipWriter::new(file);
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let manifest_json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("Failed to serialize manifest: {e}"))?;
        zip.start_file("manifest.json", options)
            .map_err(|e| format!("Failed to write manifest to zip: {e}"))?;
        zip.write_all(manifest_json.as_bytes())
            .map_err(|e| format!("Failed to write manifest bytes: {e}"))?;

        if include_configs {
            for cfg in &snap.configs {
                let valid_hash = validate_sha256(&cfg.sha256)?;
                let blob_path = bdir.join(&valid_hash);
                if blob_path.is_file() {
                    if let Ok(bytes) = fs::read(&blob_path) {
                        let archive_path =
                            format!("ModConfig/{}", cfg.rel_path.replace('\\', "/"));
                        if zip.start_file(&archive_path, options).is_ok() {
                            let _ = zip.write_all(&bytes);
                        }
                    }
                }
            }
        }

        zip.finish()
            .map_err(|e| format!("Failed to finalize modpack zip: {e}"))?;
    } else {
        let json = serde_json::to_string_pretty(&manifest)
            .map_err(|e| format!("Failed to serialize manifest: {e}"))?;
        write_file_atomic(dest_path, json.as_bytes())?;
    }

    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use zip::ZipArchive;

    fn write_test_mod(dir: &Path, filename: &str, modid: &str, name: &str, version: &str) {
        fs::create_dir_all(dir).unwrap();
        let file = File::create(dir.join(filename)).unwrap();
        let mut zip = ZipWriter::new(file);
        zip.start_file("modinfo.json", SimpleFileOptions::default())
            .unwrap();
        zip.write_all(
            format!(
                r#"{{"modid":"{modid}","name":"{name}","version":"{version}","side":"Universal"}}"#
            )
            .as_bytes(),
        )
        .unwrap();
        zip.finish().unwrap();
    }

    fn write_test_config(data_path: &Path, rel_path: &str, content: &str) {
        let full = mod_config_dir(data_path).join(rel_path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, content).unwrap();
    }

    #[test]
    fn test_snapshot_deduplication() {
        let cfg = tempdir().unwrap();
        let data = tempdir().unwrap();
        let mods_path = mods_dir(data.path());

        write_test_mod(&mods_path, "carryon_1.0.0.zip", "carryon", "Carry On", "1.0.0");
        write_test_config(data.path(), "carryon.json", r#"{"enabled": true}"#);

        load_profiles(cfg.path(), Some(data.path())).unwrap();

        let s1 = create_snapshot(
            cfg.path(),
            data.path(),
            "default",
            Some("Snap 1".into()),
            None,
            "manual",
            10,
        )
        .unwrap();
        let s2 = create_snapshot(
            cfg.path(),
            data.path(),
            "default",
            Some("Snap 2".into()),
            None,
            "manual",
            10,
        )
        .unwrap();

        assert_ne!(s1.id, s2.id);
        let list = list_snapshots(cfg.path(), Some("default")).unwrap();
        assert_eq!(list.snapshots.len(), 2);
        // 1 mod blob + 1 config blob = 2 deduplicated blobs total
        assert_eq!(list.stats.total_blobs, 2);
    }

    #[test]
    fn test_snapshot_preview_and_non_destructive_rollback() {
        let cfg = tempdir().unwrap();
        let data = tempdir().unwrap();
        let mods_path = mods_dir(data.path());
        let disabled_path = disabled_mods_dir(data.path());

        write_test_mod(&mods_path, "carryon_1.0.0.zip", "carryon", "Carry On", "1.0.0");
        write_test_config(data.path(), "carryon.json", r#"{"speed": 1}"#);

        load_profiles(cfg.path(), Some(data.path())).unwrap();
        let snap1 = create_snapshot(
            cfg.path(),
            data.path(),
            "default",
            Some("Working v1".into()),
            Some("Before update".into()),
            "manual",
            10,
        )
        .unwrap();

        // Simulate upgrade to v2 + add extra mod + edit config
        fs::remove_file(mods_path.join("carryon_1.0.0.zip")).unwrap();
        write_test_mod(&mods_path, "carryon_2.0.0.zip", "carryon", "Carry On", "2.0.0");
        write_test_mod(&mods_path, "extramod_1.0.0.zip", "extramod", "Extra Mod", "1.0.0");
        write_test_config(data.path(), "carryon.json", r#"{"speed": 99}"#);

        let preview = preview_restore(cfg.path(), data.path(), Some("default"), &snap1.id).unwrap();
        assert_eq!(preview.mods_to_change_version.len(), 1);
        assert_eq!(preview.mods_to_change_version[0].current_version, "2.0.0");
        assert_eq!(preview.mods_to_change_version[0].snapshot_version, "1.0.0");
        assert_eq!(preview.mods_to_disable.len(), 1);
        assert_eq!(preview.mods_to_disable[0].modid, "extramod");
        assert_eq!(preview.configs_changed, vec!["carryon.json".to_string()]);
        assert!(preview.missing_blobs.is_empty());

        let result = restore_snapshot(
            cfg.path(),
            data.path(),
            Some("default"),
            &snap1.id,
            true,
            true,
            10,
        )
        .unwrap();

        assert!(result.safety_snapshot.is_some());
        assert_eq!(
            result.safety_snapshot.as_ref().unwrap().trigger,
            "auto_pre_rollback"
        );
        assert!(mods_path.join("carryon_1.0.0.zip").is_file());
        assert!(!mods_path.join("carryon_2.0.0.zip").exists());
        assert!(!mods_path.join("extramod_1.0.0.zip").exists());
        // Extra mod was moved to ModsDisabled, not deleted
        assert!(disabled_path.join("extramod_1.0.0.zip").is_file());
        // Config restored
        let cfg_text = fs::read_to_string(mod_config_dir(data.path()).join("carryon.json")).unwrap();
        assert_eq!(cfg_text, r#"{"speed": 1}"#);
    }

    #[test]
    fn test_auto_snapshot_retention_and_blob_gc() {
        let cfg = tempdir().unwrap();
        let data = tempdir().unwrap();
        let mods_path = mods_dir(data.path());

        write_test_mod(&mods_path, "moda_1.0.0.zip", "moda", "Mod A", "1.0.0");
        load_profiles(cfg.path(), Some(data.path())).unwrap();

        // Create 1 manual snapshot with v1.0.0
        let manual = create_snapshot(
            cfg.path(),
            data.path(),
            "default",
            Some("Manual Keeper".into()),
            None,
            "manual",
            2,
        )
        .unwrap();

        // Create 4 auto snapshots with unique versions so each has a unique blob
        for ver in ["2.0.0", "3.0.0", "4.0.0", "5.0.0"] {
            for entry in fs::read_dir(&mods_path).unwrap().flatten() {
                let _ = fs::remove_file(entry.path());
            }
            write_test_mod(
                &mods_path,
                &format!("moda_{ver}.zip"),
                "moda",
                "Mod A",
                ver,
            );
            create_snapshot(
                cfg.path(),
                data.path(),
                "default",
                Some(format!("Auto {ver}")),
                None,
                "auto_update_all",
                2,
            )
            .unwrap();
        }

        let list = list_snapshots(cfg.path(), Some("default")).unwrap();
        // Should keep 1 manual + 2 latest auto = 3 snapshots
        assert_eq!(list.snapshots.len(), 3);
        assert!(list.snapshots.iter().any(|s| s.id == manual.id));
        assert_eq!(list.stats.manual_snapshots, 1);
        assert_eq!(list.stats.auto_snapshots, 2);
        // Old blobs for 2.0.0 and 3.0.0 must be garbage-collected; 3 blobs remain (1.0.0, 4.0.0, 5.0.0)
        assert_eq!(list.stats.total_blobs, 3);
    }

    #[test]
    fn test_clone_snapshot_and_export_modpack() {
        let cfg = tempdir().unwrap();
        let data = tempdir().unwrap();
        let mods_path = mods_dir(data.path());

        write_test_mod(&mods_path, "carryon_1.0.0.zip", "carryon", "Carry On", "1.0.0");
        write_test_config(data.path(), "carryon.json", r#"{"historical": true}"#);
        load_profiles(cfg.path(), Some(data.path())).unwrap();

        let snap = create_snapshot(
            cfg.path(),
            data.path(),
            "default",
            Some("Golden".into()),
            Some("Stable pack".into()),
            "manual",
            10,
        )
        .unwrap();

        // Mutate live disk files so export proves it reads historical snapshot blobs
        fs::remove_file(mods_path.join("carryon_1.0.0.zip")).unwrap();
        write_test_mod(&mods_path, "carryon_9.9.9.zip", "carryon", "Carry On", "9.9.9");
        write_test_config(data.path(), "carryon.json", r#"{"historical": false}"#);

        // Export snapshot as modpack zip with configs
        let export_zip = data.path().join("exported.vmmpack.zip");
        let manifest = export_snapshot_modpack_file(
            cfg.path(),
            &snap.id,
            &export_zip,
            Some("Golden Pack".into()),
            Some("Builder".into()),
            None,
            true,
        )
        .unwrap();
        assert_eq!(manifest.mods.len(), 1);
        assert_eq!(manifest.mods[0].version.as_deref(), Some("1.0.0"));
        assert!(manifest.mods[0].pinned);

        let mut archive = ZipArchive::new(File::open(&export_zip).unwrap()).unwrap();
        let mut cfg_entry = archive.by_name("ModConfig/carryon.json").unwrap();
        let mut cfg_content = String::new();
        cfg_entry.read_to_string(&mut cfg_content).unwrap();
        assert_eq!(cfg_content, r#"{"historical": true}"#);

        // Metadata-only clone
        let clone_meta = clone_snapshot_to_profile(
            cfg.path(),
            data.path(),
            Some("default"),
            &snap.id,
            "Clone Meta".into(),
            false,
            false,
            10,
        )
        .unwrap();
        assert!(clone_meta.restore_result.is_none());
        assert_eq!(
            clone_meta
                .profile
                .settings
                .pinned_mod_versions
                .get("carryon")
                .map(|s| s.as_str()),
            Some("1.0.0")
        );
        // Live files untouched by metadata-only clone
        assert!(mods_path.join("carryon_9.9.9.zip").is_file());

        // Clone + restore_now = true
        let clone_restore = clone_snapshot_to_profile(
            cfg.path(),
            data.path(),
            Some("default"),
            &snap.id,
            "Clone Restored".into(),
            true,
            true,
            10,
        )
        .unwrap();
        assert!(clone_restore.restore_result.is_some());
        assert!(mods_path.join("carryon_1.0.0.zip").is_file());
        assert!(!mods_path.join("carryon_9.9.9.zip").exists());
        let restored_cfg =
            fs::read_to_string(mod_config_dir(data.path()).join("carryon.json")).unwrap();
        assert_eq!(restored_cfg, r#"{"historical": true}"#);
    }
}
