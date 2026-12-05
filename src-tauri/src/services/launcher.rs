use crate::models::GameStatus;
use crate::services::security::validate_exe_path;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::sync::Mutex;
use zip::ZipArchive;

const CLIENT_EXE_NAMES: &[&str] = &["vintagestory.exe", "vintagestory"];

struct StartupHookSpec {
    mod_prefix: &'static str,
    dll_name: &'static str,
    source_env_var: Option<&'static str>,
}

const STARTUP_HOOK_SPECS: &[StartupHookSpec] = &[
    StartupHookSpec {
        mod_prefix: "vintageloadingscreen",
        dll_name: "VintageLoadingScreen.dll",
        source_env_var: Some("VLS_MOD_SOURCE_PATH"),
    },
    StartupHookSpec {
        mod_prefix: "trueborderless",
        dll_name: "TrueBorderless.dll",
        source_env_var: None,
    },
];

#[derive(Debug, PartialEq, Eq)]
struct PreparedStartupHook {
    dll_path: PathBuf,
    mod_source: PathBuf,
    source_env_var: Option<&'static str>,
}

pub struct GameLauncher {
    child: Mutex<Option<Child>>,
}

impl GameLauncher {
    pub fn new() -> Self {
        Self {
            child: Mutex::new(None),
        }
    }

    pub fn launch(
        &self,
        exe_path: &str,
        data_path: Option<&str>,
        launch_args: Option<&str>,
        max_ram_mb: Option<u32>,
        connect_address: Option<&str>,
    ) -> Result<GameStatus, String> {
        let exe = validate_exe_path(exe_path, CLIENT_EXE_NAMES)?;

        let mut guard = self
            .child
            .lock()
            .map_err(|_| "Launcher lock poisoned".to_string())?;

        if let Some(existing) = guard.as_mut() {
            if let Ok(None) = existing.try_wait() {
                return Ok(GameStatus {
                    running: true,
                    pid: Some(existing.id()),
                });
            }
        }

        let mut cmd = Command::new(&exe);
        if let Some(parent) = exe.parent() {
            cmd.current_dir(parent);
        }
        if let Some(dp) = data_path {
            if !dp.trim().is_empty() {
                cmd.arg("--dataPath").arg(dp);
            }
        }
        if let Some(extra) = launch_args {
            for arg in split_args(extra) {
                cmd.arg(arg);
            }
        }
        if let Some(addr) = connect_address {
            cmd.arg("--connect").arg(addr);
        }
        if let Some(mb) = max_ram_mb {
            if mb > 0 {
                let bytes = (mb as u64) * 1024 * 1024;
                cmd.env("DOTNET_GCHeapHardLimit", format!("{bytes:x}"));
            }
        }
        let hooks = prepare_startup_hooks(data_path);
        if !hooks.is_empty() {
            let sep = if cfg!(windows) { ";" } else { ":" };
            let mut hook_parts = Vec::new();
            if let Ok(existing) = std::env::var("DOTNET_STARTUP_HOOKS") {
                if !existing.trim().is_empty() {
                    hook_parts.push(existing);
                }
            }
            for hook in hooks {
                hook_parts.push(hook.dll_path.to_string_lossy().into_owned());
                if let Some(env_var) = hook.source_env_var {
                    cmd.env(env_var, hook.mod_source);
                }
            }
            cmd.env("DOTNET_STARTUP_HOOKS", hook_parts.join(sep));
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch Vintage Story: {e}"))?;
        let pid = child.id();
        *guard = Some(child);

        Ok(GameStatus {
            running: true,
            pid: Some(pid),
        })
    }

    pub fn status(&self) -> GameStatus {
        let mut guard = match self.child.lock() {
            Ok(g) => g,
            Err(_) => {
                return GameStatus {
                    running: false,
                    pid: None,
                }
            }
        };

        if let Some(existing) = guard.as_mut() {
            match existing.try_wait() {
                Ok(None) => {
                    return GameStatus {
                        running: true,
                        pid: Some(existing.id()),
                    };
                }
                _ => {
                    *guard = None;
                }
            }
        }

        GameStatus {
            running: false,
            pid: None,
        }
    }
}

fn split_args(input: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    for ch in input.chars() {
        match ch {
            '"' => in_quotes = !in_quotes,
            c if c.is_whitespace() && !in_quotes => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    args
}

/// Detects enabled bespoke mods that provide a `.NET` `StartupHook` in the target `Mods` folder
/// so `DOTNET_STARTUP_HOOKS` can load them before `Main()`.
fn prepare_startup_hooks(data_path: Option<&str>) -> Vec<PreparedStartupHook> {
    let data_dir = match data_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => PathBuf::from(p),
        None => match dirs::config_dir() {
            Some(dir) => dir.join("VintagestoryData"),
            None => return Vec::new(),
        },
    };
    prepare_startup_hooks_in(&data_dir)
}

fn prepare_startup_hooks_in(data_dir: &Path) -> Vec<PreparedStartupHook> {
    let mods_dir = data_dir.join("Mods");
    let Ok(entries) = fs::read_dir(&mods_dir) else {
        return Vec::new();
    };

    let mod_entries: Vec<(PathBuf, String)> = entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            let lower = entry.file_name().to_string_lossy().to_ascii_lowercase();
            (path, lower)
        })
        .collect();

    let hook_dir = data_dir.join("Cache").join("vmm-startup-hooks");
    let mut prepared = Vec::new();

    for spec in STARTUP_HOOK_SPECS {
        if let Some(hook) = prepare_single_startup_hook(spec, &mod_entries, &hook_dir) {
            prepared.push(hook);
        }
    }

    prepared
}

fn prepare_single_startup_hook(
    spec: &StartupHookSpec,
    mod_entries: &[(PathBuf, String)],
    hook_dir: &Path,
) -> Option<PreparedStartupHook> {
    let mut zip_candidate: Option<PathBuf> = None;

    for (path, lower) in mod_entries {
        if path.is_dir() && lower == spec.mod_prefix {
            let dll_path = path.join(spec.dll_name);
            if dll_path.is_file() {
                return Some(PreparedStartupHook {
                    dll_path,
                    mod_source: path.clone(),
                    source_env_var: spec.source_env_var,
                });
            }
        } else if path.is_file()
            && lower.starts_with(spec.mod_prefix)
            && lower.ends_with(".zip")
            && zip_candidate.is_none()
        {
            zip_candidate = Some(path.clone());
        }
    }

    let zip_path = zip_candidate?;
    let extracted_dll = extract_dll_from_zip(&zip_path, hook_dir, spec.dll_name)?;
    Some(PreparedStartupHook {
        dll_path: extracted_dll,
        mod_source: zip_path,
        source_env_var: spec.source_env_var,
    })
}

fn extract_dll_from_zip(zip_path: &Path, out_dir: &Path, dll_name: &str) -> Option<PathBuf> {
    let file = File::open(zip_path).ok()?;
    let mut archive = ZipArchive::new(file).ok()?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).ok()?;
        let Ok(entry_name) = entry.name() else { continue };
        let name = entry_name.replace('\\', "/");
        let base_name = name.rsplit('/').next().unwrap_or("");
        if base_name.eq_ignore_ascii_case(dll_name) {
            fs::create_dir_all(out_dir).ok()?;
            let dest_path = out_dir.join(dll_name);
            let mut out_file = File::create(&dest_path).ok()?;
            io::copy(&mut entry, &mut out_file).ok()?;
            return Some(dest_path);
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn write_test_zip(zip_path: &Path, entry_name: &str, bytes: &[u8]) {
        let file = File::create(zip_path).unwrap();
        let mut writer = ZipWriter::new(file);
        writer
            .start_file(entry_name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(bytes).unwrap();
        writer.finish().unwrap();
    }

    #[test]
    fn detects_unpacked_vintageloadingscreen_dir() {
        let dir = TempDir::new().unwrap();
        let mod_dir = dir.path().join("Mods").join("VintageLoadingScreen");
        fs::create_dir_all(&mod_dir).unwrap();
        let dll_path = mod_dir.join("VintageLoadingScreen.dll");
        fs::write(&dll_path, b"dummy-dll").unwrap();

        let found = prepare_startup_hooks_in(dir.path());
        assert_eq!(
            found,
            vec![PreparedStartupHook {
                dll_path,
                mod_source: mod_dir,
                source_env_var: Some("VLS_MOD_SOURCE_PATH"),
            }]
        );
    }

    #[test]
    fn extracts_dll_from_vintageloadingscreen_zip() {
        let dir = TempDir::new().unwrap();
        let mods_dir = dir.path().join("Mods");
        fs::create_dir_all(&mods_dir).unwrap();
        let zip_path = mods_dir.join("VintageLoadingScreen_v1.0.0.zip");
        write_test_zip(&zip_path, "VintageLoadingScreen.dll", b"zip-dll-bytes");

        let found = prepare_startup_hooks_in(dir.path());
        let expected_dll = dir
            .path()
            .join("Cache")
            .join("vmm-startup-hooks")
            .join("VintageLoadingScreen.dll");
        assert_eq!(
            found,
            vec![PreparedStartupHook {
                dll_path: expected_dll.clone(),
                mod_source: zip_path,
                source_env_var: Some("VLS_MOD_SOURCE_PATH"),
            }]
        );
        assert_eq!(fs::read(&expected_dll).unwrap(), b"zip-dll-bytes");
    }

    #[test]
    fn ignores_disabled_vintageloadingscreen_zip() {
        let dir = TempDir::new().unwrap();
        let mods_dir = dir.path().join("Mods");
        fs::create_dir_all(&mods_dir).unwrap();
        let disabled_path = mods_dir.join("VintageLoadingScreen_v1.0.0.zip.disabled");
        fs::write(&disabled_path, b"not-active").unwrap();

        assert!(prepare_startup_hooks_in(dir.path()).is_empty());
    }

    #[test]
    fn detects_unpacked_trueborderless_dir() {
        let dir = TempDir::new().unwrap();
        let mod_dir = dir.path().join("Mods").join("TrueBorderless");
        fs::create_dir_all(&mod_dir).unwrap();
        let dll_path = mod_dir.join("TrueBorderless.dll");
        fs::write(&dll_path, b"tb-dll").unwrap();

        let found = prepare_startup_hooks_in(dir.path());
        assert_eq!(
            found,
            vec![PreparedStartupHook {
                dll_path,
                mod_source: mod_dir,
                source_env_var: None,
            }]
        );
    }

    #[test]
    fn extracts_dll_from_trueborderless_zip() {
        let dir = TempDir::new().unwrap();
        let mods_dir = dir.path().join("Mods");
        fs::create_dir_all(&mods_dir).unwrap();
        let zip_path = mods_dir.join("TrueBorderless_v1.0.0.zip");
        write_test_zip(&zip_path, "TrueBorderless.dll", b"tb-zip-bytes");

        let found = prepare_startup_hooks_in(dir.path());
        let expected_dll = dir
            .path()
            .join("Cache")
            .join("vmm-startup-hooks")
            .join("TrueBorderless.dll");
        assert_eq!(
            found,
            vec![PreparedStartupHook {
                dll_path: expected_dll.clone(),
                mod_source: zip_path,
                source_env_var: None,
            }]
        );
        assert_eq!(fs::read(&expected_dll).unwrap(), b"tb-zip-bytes");
    }

    #[test]
    fn detects_both_vintageloadingscreen_and_trueborderless() {
        let dir = TempDir::new().unwrap();
        let mods_dir = dir.path().join("Mods");
        fs::create_dir_all(&mods_dir).unwrap();

        let vls_zip = mods_dir.join("VintageLoadingScreen_v1.0.0.zip");
        write_test_zip(&vls_zip, "VintageLoadingScreen.dll", b"vls-bytes");

        let tb_zip = mods_dir.join("TrueBorderless_v1.0.0.zip");
        write_test_zip(&tb_zip, "TrueBorderless.dll", b"tb-bytes");

        let found = prepare_startup_hooks_in(dir.path());
        let hooks_dir = dir.path().join("Cache").join("vmm-startup-hooks");
        assert_eq!(
            found,
            vec![
                PreparedStartupHook {
                    dll_path: hooks_dir.join("VintageLoadingScreen.dll"),
                    mod_source: vls_zip,
                    source_env_var: Some("VLS_MOD_SOURCE_PATH"),
                },
                PreparedStartupHook {
                    dll_path: hooks_dir.join("TrueBorderless.dll"),
                    mod_source: tb_zip,
                    source_env_var: None,
                },
            ]
        );
    }
}
