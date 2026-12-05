use crate::models::{GameStatus, SavedServer, SavedServerInput};
use crate::services::launcher::GameLauncher;
use crate::services::security::{
    is_private_or_loopback_host, validate_https_url, write_file_atomic,
};
use rand::prelude::*;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const SAVED_SERVERS_FILE: &str = "saved_servers.json";
const MAX_SAVED_SERVERS: usize = 200;

fn saved_servers_path(config_dir: &Path) -> PathBuf {
    config_dir.join(SAVED_SERVERS_FILE)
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

fn generate_server_id() -> String {
    let mut rand_bytes = [0u8; 4];
    rand::thread_rng().fill_bytes(&mut rand_bytes);
    format!("srv_{}_{}", now_unix_millis(), hex::encode(rand_bytes))
}

fn sort_saved_servers(servers: &mut [SavedServer]) {
    servers.sort_by(|a, b| {
        b.last_played_unix
            .unwrap_or(0)
            .cmp(&a.last_played_unix.unwrap_or(0))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

fn save_saved_servers(config_dir: &Path, servers: &[SavedServer]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(servers)
        .map_err(|e| format!("Failed to serialize saved servers: {e}"))?;
    write_file_atomic(&saved_servers_path(config_dir), json.as_bytes())
}

pub fn load_saved_servers(config_dir: &Path) -> Result<Vec<SavedServer>, String> {
    let path = saved_servers_path(config_dir);
    if !path.is_file() {
        return Ok(vec![]);
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read {SAVED_SERVERS_FILE}: {e}"))?;
    let mut list: Vec<SavedServer> = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse {SAVED_SERVERS_FILE}: {e}"))?;
    sort_saved_servers(&mut list);
    Ok(list)
}

fn validate_modpack_source(raw: Option<String>) -> Result<Option<String>, String> {
    let Some(val) = raw.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if val.starts_with("vmm1:") {
        return Ok(Some(val));
    }
    if val.starts_with("https://") {
        let parsed = validate_https_url(&val)?;
        if is_private_or_loopback_host(&parsed) {
            return Err("Modpack URL cannot target local or private hosts".to_string());
        }
        return Ok(Some(val));
    }
    Err("Modpack sync source must be an https:// URL or a vmm1: share code".to_string())
}

pub fn upsert_saved_server(
    config_dir: &Path,
    input: SavedServerInput,
) -> Result<Vec<SavedServer>, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Server name cannot be empty".to_string());
    }
    let address = validate_server_address(&input.address)?.to_string();
    let linked_profile_id = input
        .linked_profile_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let modpack_url = validate_modpack_source(input.modpack_url)?;
    let notes = input
        .notes
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut list = load_saved_servers(config_dir)?;
    if let Some(existing_id) = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Some(target) = list.iter_mut().find(|s| s.id == existing_id) {
            target.name = name;
            target.address = address;
            target.linked_profile_id = linked_profile_id;
            target.modpack_url = modpack_url;
            target.notes = notes;
        } else {
            return Err(format!("Saved server '{existing_id}' not found"));
        }
    } else {
        if list.len() >= MAX_SAVED_SERVERS {
            return Err(format!(
                "Maximum saved servers limit ({MAX_SAVED_SERVERS}) reached"
            ));
        }
        list.push(SavedServer {
            id: generate_server_id(),
            name,
            address,
            linked_profile_id,
            modpack_url,
            notes,
            last_played_unix: None,
        });
    }

    sort_saved_servers(&mut list);
    save_saved_servers(config_dir, &list)?;
    Ok(list)
}

pub fn delete_saved_server(config_dir: &Path, server_id: &str) -> Result<Vec<SavedServer>, String> {
    let mut list = load_saved_servers(config_dir)?;
    list.retain(|s| s.id != server_id);
    sort_saved_servers(&mut list);
    save_saved_servers(config_dir, &list)?;
    Ok(list)
}

pub fn mark_saved_server_played(
    config_dir: &Path,
    server_id: &str,
) -> Result<Vec<SavedServer>, String> {
    let mut list = load_saved_servers(config_dir)?;
    if let Some(target) = list.iter_mut().find(|s| s.id == server_id) {
        target.last_played_unix = Some(now_unix_secs());
    }
    sort_saved_servers(&mut list);
    save_saved_servers(config_dir, &list)?;
    Ok(list)
}

pub fn validate_server_address(address: &str) -> Result<&str, String> {
    let trimmed = address.trim();
    if trimmed.is_empty() {
        return Err("Server address cannot be empty".to_string());
    }
    if trimmed.len() > 256 {
        return Err("Server address is too long".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("Server address cannot start with '-'".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\''))
    {
        return Err("Server address contains invalid characters".to_string());
    }
    Ok(trimmed)
}

pub fn join_server(
    launcher: &GameLauncher,
    exe_path: &str,
    data_path: Option<&str>,
    address: &str,
    extra_launch_args: Option<&str>,
    max_ram_mb: Option<u32>,
) -> Result<GameStatus, String> {
    let valid_addr = validate_server_address(address)?;
    launcher.launch(exe_path, data_path, extra_launch_args, max_ram_mb, Some(valid_addr))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_server_addresses_against_arg_injection() {
        assert_eq!(
            validate_server_address("127.0.0.1:42420").unwrap(),
            "127.0.0.1:42420"
        );
        assert_eq!(
            validate_server_address("play.example.com:42420").unwrap(),
            "play.example.com:42420"
        );
        assert!(validate_server_address("").is_err());
        assert!(validate_server_address("127.0.0.1\" --openWorld x").is_err());
        assert!(validate_server_address("--evil-flag").is_err());
        assert!(validate_server_address("host name").is_err());
        assert!(validate_server_address("host\n--flag").is_err());
    }

    #[test]
    fn saved_server_crud_validation_and_sorting() {
        let dir = tempfile::tempdir().unwrap();

        // Validation guards
        assert!(upsert_saved_server(
            dir.path(),
            SavedServerInput {
                id: None,
                name: "   ".into(),
                address: "play.example.com:42420".into(),
                linked_profile_id: None,
                modpack_url: None,
                notes: None,
            }
        )
        .is_err());

        assert!(upsert_saved_server(
            dir.path(),
            SavedServerInput {
                id: None,
                name: "Bad URL".into(),
                address: "play.example.com:42420".into(),
                linked_profile_id: None,
                modpack_url: Some("http://127.0.0.1/pack.json".into()),
                notes: None,
            }
        )
        .is_err());

        // Create two servers
        let list = upsert_saved_server(
            dir.path(),
            SavedServerInput {
                id: None,
                name: "Zeta Server".into(),
                address: "zeta.example.com:42420".into(),
                linked_profile_id: Some("default".into()),
                modpack_url: Some("https://example.com/pack.json".into()),
                notes: Some("Main SMP".into()),
            },
        )
        .unwrap();
        assert_eq!(list.len(), 1);
        let zeta_id = list[0].id.clone();

        let list = upsert_saved_server(
            dir.path(),
            SavedServerInput {
                id: None,
                name: "Alpha Server".into(),
                address: "alpha.example.com:42420".into(),
                linked_profile_id: None,
                modpack_url: Some("vmm1:abc123".into()),
                notes: None,
            },
        )
        .unwrap();
        assert_eq!(list.len(), 2);
        // Neither played yet -> alphabetical
        assert_eq!(list[0].name, "Alpha Server");
        assert_eq!(list[1].name, "Zeta Server");

        // Mark Zeta played -> Zeta sorts first
        let list = mark_saved_server_played(dir.path(), &zeta_id).unwrap();
        assert_eq!(list[0].id, zeta_id);
        assert!(list[0].last_played_unix.is_some());

        // Update Zeta -> preserves last_played_unix
        let list = upsert_saved_server(
            dir.path(),
            SavedServerInput {
                id: Some(zeta_id.clone()),
                name: "Zeta Renamed".into(),
                address: "zeta2.example.com:42420".into(),
                linked_profile_id: Some("homestead".into()),
                modpack_url: None,
                notes: None,
            },
        )
        .unwrap();
        assert_eq!(list[0].name, "Zeta Renamed");
        assert!(list[0].last_played_unix.is_some());

        // Delete Zeta
        let list = delete_saved_server(dir.path(), &zeta_id).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "Alpha Server");
    }
}
