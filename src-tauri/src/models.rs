use serde::{Deserialize, Serialize};
use std::collections::HashMap;

fn default_true() -> bool {
    true
}

fn default_max_auto_snapshots() -> u32 {
    10
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub game_exe_path: Option<String>,
    pub data_path: Option<String>,
    pub active_profile_id: Option<String>,
    pub preferred_game_version: Option<String>,
    #[serde(default)]
    pub onboarding_completed: bool,
    #[serde(default)]
    pub launch_args: Option<String>,
    #[serde(default)]
    pub auto_check_updates: bool,
    #[serde(default)]
    pub include_beta_updates: bool,
    #[serde(default)]
    pub github_repo: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default = "default_true")]
    pub auto_snapshots_enabled: bool,
    #[serde(default = "default_max_auto_snapshots")]
    pub max_auto_snapshots_per_profile: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            game_exe_path: None,
            data_path: None,
            active_profile_id: None,
            preferred_game_version: None,
            onboarding_completed: false,
            launch_args: None,
            auto_check_updates: false,
            include_beta_updates: false,
            github_repo: None,
            theme: None,
            auto_snapshots_enabled: true,
            max_auto_snapshots_per_profile: 10,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DetectedPaths {
    pub game_exe_path: Option<String>,
    pub data_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ModInfo {
    pub modid: Option<String>,
    pub name: Option<String>,
    pub version: Option<String>,
    pub description: Option<String>,
    pub authors: Option<Vec<String>>,
    pub side: Option<String>,
    #[serde(rename = "type")]
    pub mod_type: Option<String>,
    pub dependencies: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMod {
    pub filename: String,
    pub modid: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub authors: Vec<String>,
    pub side: String,
    pub enabled: bool,
    pub icon_base64: Option<String>,
    pub dependencies: HashMap<String, String>,
    pub latest_version: Option<String>,
    pub latest_download_url: Option<String>,
    pub latest_filename: Option<String>,
    pub update_available: bool,
    #[serde(default)]
    pub installed_at: Option<u64>,
    #[serde(default)]
    pub updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSettings {
    #[serde(default)]
    pub game_version: Option<String>,
    #[serde(default)]
    pub exe_path_override: Option<String>,
    #[serde(default)]
    pub max_ram_mb: Option<u32>,
    #[serde(default)]
    pub launch_args_override: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub pinned_mod_versions: HashMap<String, String>,
    #[serde(default)]
    pub source_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModProfile {
    pub id: String,
    pub name: String,
    pub is_builtin: bool,
    pub enabled_modids: Vec<String>,
    pub created_at: String,
    #[serde(default)]
    pub settings: ProfileSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub modid: String,
    pub filename: String,
    pub bytes_received: u64,
    pub total_bytes: Option<u64>,
    pub done: bool,
    pub error: Option<String>,
}

// --- Mod DB API Models ---

fn deserialize_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + serde::Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    let opt = Option::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default())
}

fn deserialize_string_vec_lenient<'de, D>(deserializer: D) -> Result<Vec<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let opt = Option::<Vec<Option<String>>>::deserialize(deserializer)?;
    Ok(opt.unwrap_or_default().into_iter().flatten().collect())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbListResponse {
    pub statuscode: String,
    #[serde(default)]
    pub mods: Vec<ModDbSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModDbSummary {
    pub modid: i64,
    pub assetid: Option<i64>,
    pub downloads: Option<i64>,
    pub follows: Option<i64>,
    pub trendingpoints: Option<i64>,
    pub comments: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub name: String,
    pub summary: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_vec_lenient")]
    pub modidstrs: Vec<String>,
    pub author: Option<String>,
    pub urlalias: Option<String>,
    pub side: Option<String>,
    #[serde(rename = "type")]
    pub mod_type: Option<String>,
    pub logo: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_vec_lenient")]
    pub tags: Vec<String>,
    pub lastreleased: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbDetailResponse {
    pub statuscode: String,
    #[serde(rename = "mod")]
    pub mod_detail: Option<ModDbDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbDetail {
    pub modid: i64,
    pub assetid: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    pub name: String,
    pub text: Option<String>,
    pub author: Option<String>,
    pub urlalias: Option<String>,
    pub logofilename: Option<String>,
    pub logofile: Option<String>,
    pub homepageurl: Option<String>,
    pub sourcecodeurl: Option<String>,
    pub wikiurl: Option<String>,
    pub issuetrackerurl: Option<String>,
    pub side: Option<String>,
    #[serde(default, deserialize_with = "deserialize_string_vec_lenient")]
    pub tags: Vec<String>,
    #[serde(default)]
    pub releases: Vec<ModDbRelease>,
    pub lastreleased: Option<String>,
    pub downloads: Option<i64>,
    pub follows: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbRelease {
    pub releaseid: i64,
    pub mainfile: Option<String>,
    pub filename: Option<String>,
    pub fileid: Option<i64>,
    pub downloads: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_string_vec_lenient")]
    pub tags: Vec<String>,
    pub modidstr: Option<String>,
    pub modversion: Option<String>,
    pub created: Option<String>,
    pub changelog: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbTagsResponse {
    pub statuscode: String,
    #[serde(default)]
    pub tags: Vec<ModDbTag>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbTag {
    pub tagid: i64,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbGameVersionsResponse {
    pub statuscode: String,
    #[serde(default)]
    pub gameversions: Vec<ModDbGameVersion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModDbGameVersion {
    pub tagid: i64,
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModDbFilters {
    pub tags: Vec<ModDbTag>,
    pub game_versions: Vec<ModDbGameVersion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub running: bool,
    pub pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModConfigFile {
    pub rel_path: String,
    pub filename: String,
    pub size_bytes: u64,
    pub content: String,
}

// --- Modpack Sharing Models ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackModEntry {
    pub modid: String,
    pub name: String,
    pub version: Option<String>,
    pub pinned: bool,
    pub side: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackManifest {
    pub format_version: u32,
    pub name: String,
    pub author: Option<String>,
    pub description: Option<String>,
    pub game_version: Option<String>,
    pub created_at: String,
    pub mods: Vec<ModpackModEntry>,
    #[serde(default)]
    pub included_configs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackImportItem {
    pub modid: String,
    pub name: String,
    pub requested_version: Option<String>,
    pub resolved_version: Option<String>,
    pub download_url: Option<String>,
    pub filename: Option<String>,
    pub status: String, // "installed" | "downloadable" | "missing"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackImportPreview {
    pub manifest: ModpackManifest,
    pub items: Vec<ModpackImportItem>,
    pub has_configs: bool,
    pub manifest_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModpackImportResult {
    pub profile: ModProfile,
    pub downloaded_count: usize,
    pub skipped_missing: Vec<String>,
    pub restored_configs: usize,
}

// --- Multiplayer & Server Models ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct P2pStatus {
    pub active: bool,
    pub mode: String, // "idle" | "host" | "client"
    pub room_code: Option<String>,
    pub local_address: Option<String>,
    pub connected_peers: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfigSummary {
    pub server_name: String,
    pub port: u16,
    pub max_clients: u32,
    pub password: String,
    pub allow_pvp: bool,
    pub whitelist_mode: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub running: bool,
    pub pid: Option<u32>,
    pub port: u16,
    pub exe_path: Option<String>,
    pub data_path: Option<String>,
    #[serde(default)]
    pub online_players: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedServer {
    pub id: String,
    pub name: String,
    pub address: String,
    #[serde(default)]
    pub linked_profile_id: Option<String>,
    #[serde(default)]
    pub modpack_url: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub last_played_unix: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedServerInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub address: String,
    #[serde(default)]
    pub linked_profile_id: Option<String>,
    #[serde(default)]
    pub modpack_url: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerBundleExportResult {
    pub dest_path: String,
    pub included_mods: Vec<String>,
    pub skipped_client_mods: Vec<String>,
    pub included_configs: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerLogEvent {
    pub line: String,
    pub is_error: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    #[serde(default)]
    pub is_prerelease: bool,
    pub release_notes: Option<String>,
    pub html_url: String,
    pub download_url: Option<String>,
}

// --- Dependency Detection & Simultaneous Download Models ---

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteModInfo {
    pub modid: Option<String>,
    pub version: Option<String>,
    #[serde(default)]
    pub dependencies: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModDependenciesSummary {
    pub modid: i64,
    pub release_id: Option<i64>,
    pub modid_str: Option<String>,
    pub mod_dependencies: HashMap<String, String>,
    pub game_requirements: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedDependencyItem {
    pub modid: String,
    pub name: String,
    pub version_requirement: String,
    pub status: String, // "installed" | "disabled" | "download" | "missing"
    pub installed_version: Option<String>,
    pub installed_filename: Option<String>,
    pub resolved_version: Option<String>,
    pub download_url: Option<String>,
    pub filename: Option<String>,
    pub replace_old_filename: Option<String>,
    pub required_by: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModInstallPlan {
    pub primary_modid: String,
    pub primary_name: String,
    pub primary_version: Option<String>,
    pub primary_url: String,
    pub primary_filename: String,
    pub primary_replace_old_filename: Option<String>,
    pub game_requirements: HashMap<String, String>,
    pub dependencies: Vec<ResolvedDependencyItem>,
    pub unresolved_warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDownloadItem {
    pub modid: String,
    pub url: String,
    pub filename: String,
    pub replace_old_filename: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnableModItem {
    pub modid: String,
    pub filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDownloadError {
    pub modid: String,
    pub filename: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDownloadResult {
    pub succeeded: Vec<String>,
    pub enabled: Vec<String>,
    pub failed: Vec<BatchDownloadError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameLogFile {
    pub filename: String,
    pub rel_path: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
    pub is_crash: bool,
    pub category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameLogContent {
    pub rel_path: String,
    pub content: String,
    pub size_bytes: u64,
    pub truncated: bool,
    pub line_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashSuspect {
    pub modid: String,
    pub mod_name: String,
    pub filename: Option<String>,
    pub enabled: Option<bool>,
    pub confidence: String, // "high" | "medium" | "low"
    pub reasons: Vec<String>,
    pub sample_lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashAnalysisReport {
    pub crash_detected: bool,
    pub headline: String,
    pub exception_summary: Option<String>,
    pub analyzed_files: Vec<String>,
    pub suspects: Vec<CrashSuspect>,
    pub recommendations: Vec<String>,
}

// --- Profile Snapshot & Rollback Models ---

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotModEntry {
    pub modid: String,
    pub name: String,
    pub version: String,
    pub filename: String,
    pub side: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotConfigEntry {
    pub rel_path: String,
    pub sha256: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileSnapshot {
    pub format_version: u32,
    pub id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub label: String,
    #[serde(default)]
    pub note: Option<String>,
    pub trigger: String,
    pub created_at_unix: u64,
    #[serde(default)]
    pub game_version: Option<String>,
    #[serde(default)]
    pub profile_settings: ProfileSettings,
    #[serde(default)]
    pub enabled_modids: Vec<String>,
    #[serde(default)]
    pub mods: Vec<SnapshotModEntry>,
    #[serde(default)]
    pub configs: Vec<SnapshotConfigEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotSummary {
    pub id: String,
    pub profile_id: String,
    pub profile_name: String,
    pub label: String,
    pub note: Option<String>,
    pub trigger: String,
    pub created_at_unix: u64,
    pub game_version: Option<String>,
    pub mod_count: usize,
    pub config_count: usize,
    pub total_mod_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotStorageStats {
    pub total_snapshots: usize,
    pub manual_snapshots: usize,
    pub auto_snapshots: usize,
    pub total_blobs: usize,
    pub total_disk_bytes: u64,
    pub per_profile_counts: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotListResponse {
    pub snapshots: Vec<SnapshotSummary>,
    pub stats: SnapshotStorageStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotModSimple {
    pub modid: String,
    pub name: String,
    pub version: String,
    pub filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotModVersionChange {
    pub modid: String,
    pub name: String,
    pub current_version: String,
    pub snapshot_version: String,
    pub current_filename: String,
    pub snapshot_filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRestorePreview {
    pub snapshot: SnapshotSummary,
    pub target_profile_id: String,
    pub target_profile_name: String,
    pub will_switch_profile: bool,
    pub mods_to_restore: Vec<SnapshotModSimple>,
    pub mods_to_change_version: Vec<SnapshotModVersionChange>,
    pub mods_to_enable: Vec<SnapshotModSimple>,
    pub mods_to_disable: Vec<SnapshotModSimple>,
    pub configs_changed: Vec<String>,
    pub configs_unchanged_count: usize,
    pub missing_blobs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRestoreResult {
    pub restored_profile: ModProfile,
    pub safety_snapshot: Option<SnapshotSummary>,
    pub restored_mods_count: usize,
    pub disabled_extra_mods_count: usize,
    pub restored_configs_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotCloneResult {
    pub profile: ModProfile,
    pub cloned_snapshot: SnapshotSummary,
    pub restore_result: Option<SnapshotRestoreResult>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moddb_detail_deserializes_null_tags_and_null_strings() {
        let json = r#"{
            "statuscode": "200",
            "mod": {
                "modid": 123,
                "name": null,
                "tags": ["QoL", null, "Utility"],
                "releases": [
                    {
                        "releaseid": 456,
                        "tags": [null, "1.20.4"]
                    },
                    {
                        "releaseid": 789,
                        "tags": null
                    }
                ]
            }
        }"#;

        let parsed: ModDbDetailResponse = serde_json::from_str(json).expect("should parse");
        let detail = parsed.mod_detail.expect("should have mod_detail");
        assert_eq!(detail.name, "");
        assert_eq!(detail.tags, vec!["QoL", "Utility"]);
        assert_eq!(detail.releases.len(), 2);
        assert_eq!(detail.releases[0].tags, vec!["1.20.4"]);
        assert!(detail.releases[1].tags.is_empty());
    }
}
