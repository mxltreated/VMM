use crate::models::{
    LocalMod, ServerBundleExportResult, ServerConfigSummary, ServerLogEvent, ServerStatus,
};
use crate::services::local_mods::{disabled_mods_dir, mods_dir, scan_local_mods};
use crate::services::mod_configs::{list_mod_configs, mod_config_dir};
use crate::services::profiles::load_profiles;
use crate::services::security::{
    ensure_no_symlink_escape, is_windows_reserved_name, validate_exe_path, validate_mod_filename,
    write_file_atomic,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const SERVER_EXE_NAMES: &[&str] = &["vintagestoryserver.exe", "vintagestoryserver"];
const MAX_LOG_LINES: usize = 400;
const MAX_LOG_LINE_BYTES: usize = 4096;
const MAX_SERVER_CONFIG_BYTES: usize = 2 * 1024 * 1024;
const MAX_SERVER_COMMAND_BYTES: usize = 2048;
const MAX_SERVER_CLIENTS: u32 = 512;
const GENCONFIG_TIMEOUT: Duration = Duration::from_secs(15);

pub fn detect_server_exe(game_exe_path: Option<&str>) -> Option<String> {
    if let Some(client_exe) = game_exe_path {
        let p = Path::new(client_exe);
        if let Some(parent) = p.parent() {
            for name in ["VintagestoryServer.exe", "VintagestoryServer"] {
                let sibling = parent.join(name);
                if sibling.is_file() {
                    return Some(sibling.to_string_lossy().to_string());
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut mac_fallbacks: Vec<PathBuf> = vec![
            PathBuf::from("/Applications/Vintage Story.app/VintagestoryServer"),
            PathBuf::from("/Applications/Vintagestory.app/VintagestoryServer"),
        ];
        if let Some(home) = dirs::home_dir() {
            let user_apps = home.join("Applications");
            mac_fallbacks.push(user_apps.join("Vintage Story.app/VintagestoryServer"));
            mac_fallbacks.push(user_apps.join("Vintagestory.app/VintagestoryServer"));
        }
        for c in mac_fallbacks {
            if c.is_file() {
                return Some(c.to_string_lossy().to_string());
            }
        }
    }

    if let Some(roaming) = dirs::data_dir() {
        let candidate = roaming.join("Vintagestory").join("VintagestoryServer.exe");
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }

    let fallbacks = [
        PathBuf::from(r"C:\Program Files\Vintagestory\VintagestoryServer.exe"),
        PathBuf::from(r"C:\Program Files (x86)\Vintagestory\VintagestoryServer.exe"),
    ];
    for c in fallbacks {
        if c.is_file() {
            return Some(c.to_string_lossy().to_string());
        }
    }

    None
}

pub fn default_server_data_path(client_data_path: &Path) -> PathBuf {
    client_data_path.join("VMM_Server")
}

pub fn load_server_config(server_data_path: &Path) -> Result<ServerConfigSummary, String> {
    let cfg_path = server_data_path.join("serverconfig.json");
    if !cfg_path.is_file() {
        return Ok(ServerConfigSummary {
            server_name: "Vintage Story Server".to_string(),
            port: 42420,
            max_clients: 16,
            password: String::new(),
            allow_pvp: true,
            whitelist_mode: 0,
        });
    }

    let raw = fs::read_to_string(&cfg_path)
        .map_err(|e| format!("Failed to read serverconfig.json: {e}"))?;
    let val: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Failed to parse serverconfig.json: {e}"))?;

    Ok(ServerConfigSummary {
        server_name: val
            .get("ServerName")
            .and_then(|v| v.as_str())
            .unwrap_or("Vintage Story Server")
            .to_string(),
        port: val
            .get("Port")
            .and_then(|v| v.as_u64())
            .and_then(|n| u16::try_from(n).ok())
            .unwrap_or(42420),
        max_clients: val
            .get("MaxClients")
            .and_then(|v| v.as_u64())
            .and_then(|n| u32::try_from(n).ok())
            .unwrap_or(16),
        password: val
            .get("Password")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        allow_pvp: val
            .get("AllowPvP")
            .and_then(|v| v.as_bool())
            .unwrap_or(true),
        whitelist_mode: val
            .get("WhitelistMode")
            .and_then(|v| v.as_u64())
            .and_then(|n| u32::try_from(n).ok())
            .unwrap_or(0),
    })
}

pub fn ensure_server_config_exists(
    server_data_path: &Path,
    exe_path: Option<&str>,
) -> Result<(), String> {
    let cfg_path = server_data_path.join("serverconfig.json");
    let needs_gen = if !cfg_path.is_file() {
        true
    } else {
        fs::read_to_string(&cfg_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .map(|val| {
                val.get("Roles")
                    .and_then(|r| r.as_array())
                    .map(|a| a.is_empty())
                    .unwrap_or(true)
            })
            .unwrap_or(true)
    };

    if !needs_gen {
        return Ok(());
    }

    let Some(raw_exe) = exe_path.filter(|s| !s.trim().is_empty()) else {
        return Ok(());
    };
    let Ok(exe) = validate_exe_path(raw_exe, SERVER_EXE_NAMES) else {
        return Ok(());
    };

    fs::create_dir_all(server_data_path)
        .map_err(|e| format!("Failed to create server data directory: {e}"))?;

    let mut cmd = Command::new(&exe);
    if let Some(parent) = exe.parent() {
        cmd.current_dir(parent);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .arg("--dataPath")
        .arg(server_data_path)
        .arg("--genconfig")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to generate serverconfig.json: {e}"))?;

    let deadline = Instant::now() + GENCONFIG_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Timed out waiting for VintagestoryServer --genconfig".to_string());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("Failed waiting for server config generator: {e}"));
            }
        }
    };

    if !status.success() && !cfg_path.is_file() {
        return Err("VintagestoryServer --genconfig failed to create serverconfig.json".to_string());
    }

    Ok(())
}

pub fn save_server_config(
    server_data_path: &Path,
    summary: &ServerConfigSummary,
    exe_path: Option<&str>,
) -> Result<(), String> {
    fs::create_dir_all(server_data_path)
        .map_err(|e| format!("Failed to create server data directory: {e}"))?;
    ensure_server_config_exists(server_data_path, exe_path)?;

    let cfg_path = server_data_path.join("serverconfig.json");

    let mut root: Value = if cfg_path.is_file() {
        let raw = fs::read_to_string(&cfg_path)
            .map_err(|e| format!("Failed to read existing serverconfig.json: {e}"))?;
        serde_json::from_str(&raw).unwrap_or_else(|_| json!({}))
    } else {
        json!({})
    };

    if let Some(obj) = root.as_object_mut() {
        obj.insert("ServerName".to_string(), json!(summary.server_name));
        obj.insert("Port".to_string(), json!(summary.port));
        obj.insert("MaxClients".to_string(), json!(summary.max_clients));
        if summary.password.is_empty() {
            obj.insert("Password".to_string(), Value::Null);
        } else {
            obj.insert("Password".to_string(), json!(summary.password));
        }
        obj.insert("AllowPvP".to_string(), json!(summary.allow_pvp));
        obj.insert("WhitelistMode".to_string(), json!(summary.whitelist_mode));
    }

    let formatted = serde_json::to_string_pretty(&root)
        .map_err(|e| format!("Failed to serialize serverconfig.json: {e}"))?;
    write_file_atomic(&cfg_path, formatted.as_bytes())
}

pub fn load_server_config_raw(
    server_data_path: &Path,
    exe_path: Option<&str>,
) -> Result<String, String> {
    fs::create_dir_all(server_data_path)
        .map_err(|e| format!("Failed to create server data directory: {e}"))?;
    ensure_server_config_exists(server_data_path, exe_path)?;

    let cfg_path = server_data_path.join("serverconfig.json");
    if !cfg_path.is_file() {
        let default_cfg = json!({
            "ServerName": "Vintage Story Server",
            "Port": 42420,
            "MaxClients": 16,
            "Password": null,
            "AllowPvP": true,
            "WhitelistMode": 0
        });
        let formatted = serde_json::to_string_pretty(&default_cfg)
            .map_err(|e| format!("Failed to serialize default serverconfig.json: {e}"))?;
        write_file_atomic(&cfg_path, formatted.as_bytes())?;
        return Ok(formatted);
    }

    fs::read_to_string(&cfg_path)
        .map_err(|e| format!("Failed to read serverconfig.json: {e}"))
}

pub fn save_server_config_raw(server_data_path: &Path, raw: &str) -> Result<(), String> {
    if raw.len() > MAX_SERVER_CONFIG_BYTES {
        return Err(format!(
            "serverconfig.json exceeds maximum allowed size ({MAX_SERVER_CONFIG_BYTES} bytes)"
        ));
    }
    let val: Value = serde_json::from_str(raw)
        .map_err(|e| format!("Invalid JSON in serverconfig.json: {e}"))?;
    let formatted = serde_json::to_string_pretty(&val)
        .map_err(|e| format!("Failed to format serverconfig.json: {e}"))?;
    let cfg_path = server_data_path.join("serverconfig.json");
    write_file_atomic(&cfg_path, formatted.as_bytes())
}

fn read_bounded_line<R: BufRead>(reader: &mut R, max_len: usize) -> Option<String> {
    let mut buf = Vec::new();
    let mut truncated = false;
    loop {
        let avail = match reader.fill_buf() {
            Ok(b) if b.is_empty() => {
                if buf.is_empty() {
                    return None;
                }
                let mut s = String::from_utf8_lossy(&buf).into_owned();
                if truncated {
                    s.push_str("... [truncated]");
                }
                return Some(s);
            }
            Ok(b) => b,
            Err(_) => return None,
        };

        if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
            if !truncated {
                let remaining = max_len.saturating_sub(buf.len());
                let copy_len = pos.min(remaining);
                buf.extend_from_slice(&avail[..copy_len]);
                if copy_len < pos {
                    truncated = true;
                }
            }
            reader.consume(pos + 1);
            if buf.ends_with(b"\r") {
                buf.pop();
            }
            let mut s = String::from_utf8_lossy(&buf).into_owned();
            if truncated {
                s.push_str("... [truncated]");
            }
            return Some(s);
        } else {
            if !truncated {
                let remaining = max_len.saturating_sub(buf.len());
                let copy_len = avail.len().min(remaining);
                buf.extend_from_slice(&avail[..copy_len]);
                if copy_len < avail.len() {
                    truncated = true;
                }
            }
            let len = avail.len();
            reader.consume(len);
        }
    }
}

pub fn validate_server_command(command: &str) -> Result<&str, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("Server command cannot be empty".to_string());
    }
    if trimmed.len() > MAX_SERVER_COMMAND_BYTES {
        return Err("Server command exceeds maximum length".to_string());
    }
    if trimmed.chars().any(|c| matches!(c, '\r' | '\n' | '\0')) {
        return Err("Server command contains invalid control characters".to_string());
    }
    Ok(trimmed)
}

pub fn parse_player_event(line: &str) -> Option<(bool, String)> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Format: "... Player <Name> [uid ...] joined" or "Player <Name> joined"
    if let Some(after_player) = trimmed.split("Player ").nth(1) {
        let clean = after_player.trim();
        if let Some(idx) = clean.find(" joined") {
            let candidate = clean[..idx]
                .split(" [")
                .next()
                .unwrap_or("")
                .trim();
            if !candidate.is_empty() && !candidate.contains(' ') {
                return Some((true, candidate.to_string()));
            }
        }
        if let Some(idx) = clean.find(" left") {
            let candidate = clean[..idx]
                .split(" [")
                .next()
                .unwrap_or("")
                .trim();
            if !candidate.is_empty() && !candidate.contains(' ') {
                return Some((false, candidate.to_string()));
            }
        }
        if let Some(idx) = clean.find(" disconnected") {
            let candidate = clean[..idx]
                .split(" [")
                .next()
                .unwrap_or("")
                .trim();
            if !candidate.is_empty() && !candidate.contains(' ') {
                return Some((false, candidate.to_string()));
            }
        }
    }

    // Strip optional "[Server Event] " / timestamp prefixes by inspecting the tail segment
    let tail = trimmed.rsplit("] ").next().unwrap_or(trimmed).trim();
    for suffix in [" joins.", " joined the game", " joined."] {
        if let Some(name_part) = tail.strip_suffix(suffix) {
            let name = name_part.trim();
            if !name.is_empty() && !name.contains(' ') {
                return Some((true, name.to_string()));
            }
        }
    }
    for suffix in [" left.", " left the game", " disconnected.", " disconnected"] {
        if let Some(name_part) = tail.strip_suffix(suffix) {
            let name = name_part.trim();
            if !name.is_empty() && !name.contains(' ') {
                return Some((false, name.to_string()));
            }
        }
    }

    None
}

struct RunningServer {
    child: Child,
    stdin: Option<ChildStdin>,
    port: u16,
    exe_path: String,
    data_path: String,
}

pub struct ServerManager {
    inner: Mutex<Option<RunningServer>>,
    logs: Arc<Mutex<VecDeque<ServerLogEvent>>>,
    online_players: Arc<Mutex<Vec<String>>>,
}

impl ServerManager {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(None),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_LOG_LINES))),
            online_players: Arc::new(Mutex::new(Vec::new())),
        }
    }

    fn apply_player_event(players: &Arc<Mutex<Vec<String>>>, line: &str) {
        let Some((joined, name)) = parse_player_event(line) else {
            return;
        };
        if let Ok(mut guard) = players.lock() {
            if joined {
                if !guard.iter().any(|p| p.eq_ignore_ascii_case(&name)) {
                    guard.push(name);
                }
            } else {
                guard.retain(|p| !p.eq_ignore_ascii_case(&name));
            }
        }
    }

    fn current_players(&self) -> Vec<String> {
        self.online_players
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    fn push_log(
        logs: &Arc<Mutex<VecDeque<ServerLogEvent>>>,
        players: &Arc<Mutex<Vec<String>>>,
        app: &AppHandle,
        line: String,
        is_error: bool,
    ) {
        Self::apply_player_event(players, &line);
        let ev = ServerLogEvent { line, is_error };
        if let Ok(mut guard) = logs.lock() {
            if guard.len() >= MAX_LOG_LINES {
                guard.pop_front();
            }
            guard.push_back(ev.clone());
        }
        let _ = app.emit("server-log", ev);
    }

    pub fn recent_logs(&self) -> Vec<ServerLogEvent> {
        self.logs
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn start(
        &self,
        app: &AppHandle,
        exe_path: &str,
        server_data_path: &Path,
        mods_dir_path: Option<&Path>,
        port: u16,
        max_clients: u32,
    ) -> Result<ServerStatus, String> {
        if port == 0 {
            return Err("Server port must be between 1 and 65535".to_string());
        }
        if max_clients == 0 || max_clients > MAX_SERVER_CLIENTS {
            return Err(format!(
                "Max players must be between 1 and {MAX_SERVER_CLIENTS}"
            ));
        }

        let exe = validate_exe_path(exe_path, SERVER_EXE_NAMES)?;

        fs::create_dir_all(server_data_path)
            .map_err(|e| format!("Failed to create server data directory: {e}"))?;

        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "Server manager lock poisoned".to_string())?;

        if let Some(existing) = guard.as_mut() {
            if let Ok(None) = existing.child.try_wait() {
                return Ok(ServerStatus {
                    running: true,
                    pid: Some(existing.child.id()),
                    port: existing.port,
                    exe_path: Some(existing.exe_path.clone()),
                    data_path: Some(existing.data_path.clone()),
                    online_players: self.current_players(),
                });
            }
        }

        if let Ok(mut log_guard) = self.logs.lock() {
            log_guard.clear();
        }
        if let Ok(mut player_guard) = self.online_players.lock() {
            player_guard.clear();
        }

        let mut cmd = Command::new(&exe);
        if let Some(parent) = exe.parent() {
            cmd.current_dir(parent);
        }
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        cmd.arg("--dataPath")
            .arg(server_data_path)
            .arg("--port")
            .arg(port.to_string())
            .arg("--maxclients")
            .arg(max_clients.to_string());

        if let Some(mods) = mods_dir_path {
            if mods.is_dir() {
                cmd.arg("--addModPath").arg(mods);
            }
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start VintagestoryServer: {e}"))?;

        let pid = child.id();
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        if let Some(out) = stdout {
            let logs_ref = Arc::clone(&self.logs);
            let players_ref = Arc::clone(&self.online_players);
            let app_handle = app.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(out);
                while let Some(line) = read_bounded_line(&mut reader, MAX_LOG_LINE_BYTES) {
                    Self::push_log(&logs_ref, &players_ref, &app_handle, line, false);
                }
            });
        }

        if let Some(err) = stderr {
            let logs_ref = Arc::clone(&self.logs);
            let players_ref = Arc::clone(&self.online_players);
            let app_handle = app.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(err);
                while let Some(line) = read_bounded_line(&mut reader, MAX_LOG_LINE_BYTES) {
                    Self::push_log(&logs_ref, &players_ref, &app_handle, line, true);
                }
            });
        }

        let data_str = server_data_path.to_string_lossy().to_string();
        *guard = Some(RunningServer {
            child,
            stdin,
            port,
            exe_path: exe_path.to_string(),
            data_path: data_str.clone(),
        });

        Ok(ServerStatus {
            running: true,
            pid: Some(pid),
            port,
            exe_path: Some(exe_path.to_string()),
            data_path: Some(data_str),
            online_players: vec![],
        })
    }

    pub fn send_command(&self, command: &str) -> Result<(), String> {
        let valid_cmd = validate_server_command(command)?;
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "Server manager lock poisoned".to_string())?;
        let srv = guard
            .as_mut()
            .ok_or_else(|| "Dedicated server is not running".to_string())?;
        let stdin = srv
            .stdin
            .as_mut()
            .ok_or_else(|| "Server stdin is not available".to_string())?;
        writeln!(stdin, "{valid_cmd}")
            .and_then(|_| stdin.flush())
            .map_err(|e| format!("Failed to send command to server: {e}"))
    }

    fn take_running(&self) -> Result<Option<RunningServer>, String> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| "Server manager lock poisoned".to_string())?;
        Ok(guard.take())
    }

    pub fn stop(&self) -> Result<ServerStatus, String> {
        let Some(mut srv) = self.take_running()? else {
            if let Ok(mut p) = self.online_players.lock() {
                p.clear();
            }
            return Ok(ServerStatus {
                running: false,
                pid: None,
                port: 42420,
                exe_path: None,
                data_path: None,
                online_players: vec![],
            });
        };

        if let Some(stdin) = srv.stdin.as_mut() {
            let _ = writeln!(stdin, "/stop");
            let _ = stdin.flush();
        }
        for _ in 0..20 {
            if let Ok(Some(_)) = srv.child.try_wait() {
                if let Ok(mut p) = self.online_players.lock() {
                    p.clear();
                }
                return Ok(ServerStatus {
                    running: false,
                    pid: None,
                    port: srv.port,
                    exe_path: Some(srv.exe_path),
                    data_path: Some(srv.data_path),
                    online_players: vec![],
                });
            }
            std::thread::sleep(Duration::from_millis(150));
        }
        let _ = srv.child.kill();
        let _ = srv.child.wait();
        if let Ok(mut p) = self.online_players.lock() {
            p.clear();
        }
        Ok(ServerStatus {
            running: false,
            pid: None,
            port: srv.port,
            exe_path: Some(srv.exe_path),
            data_path: Some(srv.data_path),
            online_players: vec![],
        })
    }

    pub async fn stop_async(&self) -> Result<ServerStatus, String> {
        let Some(mut srv) = self.take_running()? else {
            if let Ok(mut p) = self.online_players.lock() {
                p.clear();
            }
            return Ok(ServerStatus {
                running: false,
                pid: None,
                port: 42420,
                exe_path: None,
                data_path: None,
                online_players: vec![],
            });
        };

        if let Some(stdin) = srv.stdin.as_mut() {
            let _ = writeln!(stdin, "/stop");
            let _ = stdin.flush();
        }
        for _ in 0..20 {
            if let Ok(Some(_)) = srv.child.try_wait() {
                if let Ok(mut p) = self.online_players.lock() {
                    p.clear();
                }
                return Ok(ServerStatus {
                    running: false,
                    pid: None,
                    port: srv.port,
                    exe_path: Some(srv.exe_path),
                    data_path: Some(srv.data_path),
                    online_players: vec![],
                });
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
        let _ = srv.child.kill();
        let _ = srv.child.wait();
        if let Ok(mut p) = self.online_players.lock() {
            p.clear();
        }
        Ok(ServerStatus {
            running: false,
            pid: None,
            port: srv.port,
            exe_path: Some(srv.exe_path),
            data_path: Some(srv.data_path),
            online_players: vec![],
        })
    }

    pub fn status(&self, default_exe: Option<String>, default_data: Option<String>) -> ServerStatus {
        let mut guard = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => {
                return ServerStatus {
                    running: false,
                    pid: None,
                    port: 42420,
                    exe_path: default_exe,
                    data_path: default_data,
                    online_players: vec![],
                }
            }
        };

        if let Some(srv) = guard.as_mut() {
            match srv.child.try_wait() {
                Ok(None) => {
                    return ServerStatus {
                        running: true,
                        pid: Some(srv.child.id()),
                        port: srv.port,
                        exe_path: Some(srv.exe_path.clone()),
                        data_path: Some(srv.data_path.clone()),
                        online_players: self.current_players(),
                    };
                }
                _ => {
                    *guard = None;
                }
            }
        }

        if let Ok(mut p) = self.online_players.lock() {
            p.clear();
        }
        ServerStatus {
            running: false,
            pid: None,
            port: 42420,
            exe_path: default_exe,
            data_path: default_data,
            online_players: vec![],
        }
    }
}

pub fn is_client_only_side(side: &str) -> bool {
    side.trim().eq_ignore_ascii_case("client")
}

struct CollectedServerBundle {
    profile_name: String,
    included: Vec<(LocalMod, PathBuf)>,
    skipped_client_mods: Vec<String>,
    modlist_text: String,
}

fn validate_safe_rel_config(rel_path: &str) -> Result<PathBuf, String> {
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
    Ok(rel.to_path_buf())
}

fn collect_server_bundle(
    config_dir: &Path,
    data_path: &Path,
    profile_id: &str,
) -> Result<CollectedServerBundle, String> {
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
    let mut seen = HashSet::new();
    let mut included: Vec<(LocalMod, PathBuf)> = Vec::new();
    let mut skipped_client_mods: Vec<String> = Vec::new();

    for modid in &profile.enabled_modids {
        let lower = modid.to_lowercase();
        if !seen.insert(lower.clone()) {
            continue;
        }
        let Some(local) = best_by_modid.get(&lower) else {
            continue;
        };

        if is_client_only_side(&local.side) {
            skipped_client_mods.push(local.name.clone());
            continue;
        }

        let safe_filename = validate_mod_filename(&local.filename)?;
        let base_dir = if local.enabled {
            &enabled_dir
        } else {
            &disabled_dir
        };
        let path = base_dir.join(&safe_filename);
        if !path.is_file() {
            continue;
        }
        ensure_no_symlink_escape(base_dir, &path)?;
        included.push((local.clone(), path));
    }

    included.sort_by(|a, b| a.0.name.to_lowercase().cmp(&b.0.name.to_lowercase()));
    skipped_client_mods.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()));

    let mut lines = vec![
        format!("Vintage Mod Manager — Server Mod Bundle"),
        format!("Profile: {}", profile.name),
        format!("Included Mods ({}):", included.len()),
    ];
    for (m, _) in &included {
        lines.push(format!(
            "  - {} v{} [{}] ({})",
            m.name, m.version, m.side, m.filename
        ));
    }
    if !skipped_client_mods.is_empty() {
        lines.push(String::new());
        lines.push(format!(
            "Skipped Client-Only Mods ({}):",
            skipped_client_mods.len()
        ));
        for name in &skipped_client_mods {
            lines.push(format!("  - {name}"));
        }
    }
    lines.push(String::new());

    Ok(CollectedServerBundle {
        profile_name: profile.name,
        included,
        skipped_client_mods,
        modlist_text: lines.join("\n"),
    })
}

pub fn export_server_bundle_zip(
    config_dir: &Path,
    data_path: &Path,
    profile_id: &str,
    dest_path: &Path,
    include_configs: bool,
) -> Result<ServerBundleExportResult, String> {
    let bundle = collect_server_bundle(config_dir, data_path, profile_id)?;
    let _ = &bundle.profile_name;

    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create destination directory: {e}"))?;
        }
    }

    let file = File::create(dest_path)
        .map_err(|e| format!("Failed to create server bundle zip: {e}"))?;
    let mut zip = ZipWriter::new(file);
    let stored_opts =
        SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let deflated_opts =
        SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut included_mods = Vec::with_capacity(bundle.included.len());
    let mut total_bytes = 0u64;

    for (m, src_path) in &bundle.included {
        let bytes = fs::read(src_path)
            .map_err(|e| format!("Failed to read mod archive {}: {e}", m.filename))?;
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        let archive_path = format!("Mods/{}", m.filename);
        zip.start_file(&archive_path, stored_opts)
            .map_err(|e| format!("Failed to add {} to zip: {e}", m.filename))?;
        zip.write_all(&bytes)
            .map_err(|e| format!("Failed to write {} to zip: {e}", m.filename))?;
        included_mods.push(m.name.clone());
    }

    let mut included_configs = 0usize;
    if include_configs {
        let cfg_root = mod_config_dir(data_path);
        if cfg_root.is_dir() {
            for cfg in list_mod_configs(data_path)? {
                let rel = validate_safe_rel_config(&cfg.rel_path)?;
                let full_path = cfg_root.join(&rel);
                if ensure_no_symlink_escape(&cfg_root, &full_path).is_ok() && full_path.is_file() {
                    if let Ok(bytes) = fs::read(&full_path) {
                        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
                        let archive_path =
                            format!("ModConfig/{}", cfg.rel_path.replace('\\', "/"));
                        if zip.start_file(&archive_path, deflated_opts).is_ok()
                            && zip.write_all(&bytes).is_ok()
                        {
                            included_configs += 1;
                        }
                    }
                }
            }
        }
    }

    let list_bytes = bundle.modlist_text.as_bytes();
    total_bytes = total_bytes.saturating_add(list_bytes.len() as u64);
    zip.start_file("server-modlist.txt", deflated_opts)
        .map_err(|e| format!("Failed to write server-modlist.txt: {e}"))?;
    zip.write_all(list_bytes)
        .map_err(|e| format!("Failed to write server-modlist.txt bytes: {e}"))?;

    zip.finish()
        .map_err(|e| format!("Failed to finalize server bundle zip: {e}"))?;

    Ok(ServerBundleExportResult {
        dest_path: dest_path.to_string_lossy().to_string(),
        included_mods,
        skipped_client_mods: bundle.skipped_client_mods,
        included_configs,
        total_bytes,
    })
}

pub fn export_server_bundle_folder(
    config_dir: &Path,
    data_path: &Path,
    profile_id: &str,
    dest_dir: &Path,
    include_configs: bool,
) -> Result<ServerBundleExportResult, String> {
    let bundle = collect_server_bundle(config_dir, data_path, profile_id)?;

    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Failed to create target server folder: {e}"))?;
    let target_mods = dest_dir.join("Mods");
    fs::create_dir_all(&target_mods)
        .map_err(|e| format!("Failed to create Mods directory in target folder: {e}"))?;

    let mut included_mods = Vec::with_capacity(bundle.included.len());
    let mut total_bytes = 0u64;

    for (m, src_path) in &bundle.included {
        let safe_filename = validate_mod_filename(&m.filename)?;
        let dst_path = target_mods.join(&safe_filename);
        ensure_no_symlink_escape(&target_mods, &dst_path)?;
        let bytes = fs::read(src_path)
            .map_err(|e| format!("Failed to read mod archive {}: {e}", m.filename))?;
        total_bytes = total_bytes.saturating_add(bytes.len() as u64);
        write_file_atomic(&dst_path, &bytes)?;
        included_mods.push(m.name.clone());
    }

    let mut included_configs = 0usize;
    if include_configs {
        let cfg_root = mod_config_dir(data_path);
        if cfg_root.is_dir() {
            let target_cfg_root = dest_dir.join("ModConfig");
            fs::create_dir_all(&target_cfg_root)
                .map_err(|e| format!("Failed to create ModConfig in target folder: {e}"))?;
            for cfg in list_mod_configs(data_path)? {
                let rel = validate_safe_rel_config(&cfg.rel_path)?;
                let full_path = cfg_root.join(&rel);
                if ensure_no_symlink_escape(&cfg_root, &full_path).is_ok() && full_path.is_file() {
                    let dst_cfg = target_cfg_root.join(&rel);
                    if ensure_no_symlink_escape(&target_cfg_root, &dst_cfg).is_ok() {
                        if let Ok(bytes) = fs::read(&full_path) {
                            total_bytes = total_bytes.saturating_add(bytes.len() as u64);
                            write_file_atomic(&dst_cfg, &bytes)?;
                            included_configs += 1;
                        }
                    }
                }
            }
        }
    }

    let modlist_path = dest_dir.join("server-modlist.txt");
    ensure_no_symlink_escape(dest_dir, &modlist_path)?;
    let list_bytes = bundle.modlist_text.as_bytes();
    total_bytes = total_bytes.saturating_add(list_bytes.len() as u64);
    write_file_atomic(&modlist_path, list_bytes)?;

    Ok(ServerBundleExportResult {
        dest_path: dest_dir.to_string_lossy().to_string(),
        included_mods,
        skipped_client_mods: bundle.skipped_client_mods,
        included_configs,
        total_bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_config_preserves_unknown_fields() {
        let dir = tempfile::tempdir().unwrap();
        let cfg_path = dir.path().join("serverconfig.json");
        fs::write(
            &cfg_path,
            r#"{"ServerName":"Old","Port":42420,"CustomKeepMe":true}"#,
        )
        .unwrap();

        let updated = ServerConfigSummary {
            server_name: "New Coop".to_string(),
            port: 42421,
            max_clients: 8,
            password: "secret".to_string(),
            allow_pvp: false,
            whitelist_mode: 1,
        };
        save_server_config(dir.path(), &updated, None).unwrap();

        let raw = fs::read_to_string(&cfg_path).unwrap();
        let val: Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(val["ServerName"], "New Coop");
        assert_eq!(val["Port"], 42421);
        assert_eq!(val["CustomKeepMe"], true);
    }

    #[test]
    fn command_and_bounded_line_validation() {
        assert_eq!(validate_server_command("/op Alice").unwrap(), "/op Alice");
        assert!(validate_server_command("").is_err());
        assert!(validate_server_command("/say hi\n/stop").is_err());
        assert!(validate_server_command("/say hi\r/stop").is_err());

        let long_line = format!("{}END\nnext", "A".repeat(50));
        let mut reader = BufReader::new(long_line.as_bytes());
        let first = read_bounded_line(&mut reader, 16).unwrap();
        assert!(first.starts_with(&"A".repeat(16)));
        assert!(first.ends_with("[truncated]"));
        let second = read_bounded_line(&mut reader, 16).unwrap();
        assert_eq!(second, "next");
    }

    #[test]
    fn parses_player_join_and_leave_events() {
        assert_eq!(
            parse_player_event("30.11.2026 18:00:00 [Server Event] Player Alice [uid abc] joined"),
            Some((true, "Alice".to_string()))
        );
        assert_eq!(
            parse_player_event("30.11.2026 18:01:00 [Server Event] Player Alice left"),
            Some((false, "Alice".to_string()))
        );
        assert_eq!(
            parse_player_event("[Server Notification] Bob joins."),
            Some((true, "Bob".to_string()))
        );
        assert_eq!(
            parse_player_event("[Server Notification] Bob disconnected."),
            Some((false, "Bob".to_string()))
        );
        assert_eq!(parse_player_event("Server started on port 42420"), None);
    }

    #[test]
    fn exports_server_bundle_zip_and_folder_skipping_client_only_mods() {
        use std::io::Read;
        use zip::ZipArchive;

        let cfg = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let mdir = mods_dir(data.path());
        fs::create_dir_all(&mdir).unwrap();

        let write_mod = |filename: &str, modid: &str, name: &str, side: &str| {
            let file = File::create(mdir.join(filename)).unwrap();
            let mut zip = ZipWriter::new(file);
            zip.start_file("modinfo.json", SimpleFileOptions::default())
                .unwrap();
            zip.write_all(
                format!(
                    r#"{{"modid":"{modid}","name":"{name}","version":"1.0.0","side":"{side}"}}"#
                )
                .as_bytes(),
            )
            .unwrap();
            zip.finish().unwrap();
        };

        write_mod("shared.zip", "sharedmod", "Shared Mod", "Universal");
        write_mod("srvonly.zip", "srvmod", "Server Mod", "Server");
        write_mod("clienthud.zip", "hudmod", "Client HUD", "Client");

        let cfg_dir = mod_config_dir(data.path());
        fs::create_dir_all(&cfg_dir).unwrap();
        fs::write(cfg_dir.join("sharedmod.json"), br#"{"ok":true}"#).unwrap();

        load_profiles(cfg.path(), Some(data.path())).unwrap();

        // Zip export
        let zip_out = data.path().join("server_bundle.zip");
        let zip_res =
            export_server_bundle_zip(cfg.path(), data.path(), "default", &zip_out, true).unwrap();
        assert_eq!(zip_res.included_mods.len(), 2);
        assert_eq!(zip_res.skipped_client_mods, vec!["Client HUD".to_string()]);
        assert_eq!(zip_res.included_configs, 1);

        let mut archive = ZipArchive::new(File::open(&zip_out).unwrap()).unwrap();
        assert!(archive.by_name("Mods/shared.zip").is_ok());
        assert!(archive.by_name("Mods/srvonly.zip").is_ok());
        assert!(archive.by_name("Mods/clienthud.zip").is_err());
        assert!(archive.by_name("ModConfig/sharedmod.json").is_ok());
        let mut txt = String::new();
        archive
            .by_name("server-modlist.txt")
            .unwrap()
            .read_to_string(&mut txt)
            .unwrap();
        assert!(txt.contains("Client HUD"));

        // Folder export preserves unrelated files
        let folder_out = data.path().join("ext_server");
        fs::create_dir_all(&folder_out).unwrap();
        fs::write(folder_out.join("keep_me.txt"), b"hello").unwrap();

        let folder_res =
            export_server_bundle_folder(cfg.path(), data.path(), "default", &folder_out, true)
                .unwrap();
        assert_eq!(folder_res.included_mods.len(), 2);
        assert!(folder_out.join("keep_me.txt").is_file());
        assert!(folder_out.join("Mods/shared.zip").is_file());
        assert!(folder_out.join("Mods/srvonly.zip").is_file());
        assert!(!folder_out.join("Mods/clienthud.zip").exists());
        assert!(folder_out.join("ModConfig/sharedmod.json").is_file());
        assert!(folder_out.join("server-modlist.txt").is_file());
    }
}
