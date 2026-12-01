mod commands;
mod models;
mod services;

use commands::AppState;
use services::launcher::GameLauncher;
use services::moddb::ModDbClient;
use services::p2p::P2pManager;
use services::server::ServerManager;
use std::collections::HashMap;
use std::sync::RwLock;
use tauri::{Manager, RunEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            moddb: ModDbClient::new(),
            launcher: GameLauncher::new(),
            server: ServerManager::new(),
            p2p: P2pManager::new(),
            update_cache: RwLock::new(HashMap::new()),
        })
        .setup(|app| {
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let state = handle.state::<AppState>();
                    state.moddb.init_disk_cache(cache_dir).await;
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_app_settings,
            commands::detect_paths,
            commands::list_local_mods,
            commands::toggle_local_mod,
            commands::delete_local_mod,
            commands::check_mod_updates,
            commands::list_profiles,
            commands::create_profile,
            commands::rename_profile,
            commands::delete_profile,
            commands::switch_profile,
            commands::update_profile_settings,
            commands::snapshot_profile_versions,
            commands::set_profile_mod_pin,
            commands::clear_profile_mod_pins,
            commands::search_moddb,
            commands::get_moddb_detail,
            commands::get_moddb_filters,
            commands::download_mod,
            commands::inspect_mod_dependencies_batch,
            commands::resolve_mod_install_plan,
            commands::download_mods_batch,
            commands::launch_game,
            commands::get_game_status,
            commands::open_mods_folder,
            commands::list_mod_configs,
            commands::save_mod_config,
            commands::open_mod_configs_folder,
            commands::list_game_logs,
            commands::read_game_log,
            commands::analyze_crash_logs,
            commands::open_logs_folder,
            commands::open_data_folder,
            commands::clear_moddb_cache,
            commands::generate_modpack_code,
            commands::export_modpack_file,
            commands::preview_modpack_import,
            commands::apply_modpack_import,
            commands::get_p2p_status,
            commands::start_p2p_host,
            commands::join_p2p_room,
            commands::stop_p2p,
            commands::join_server,
            commands::get_server_status,
            commands::get_server_logs,
            commands::get_server_config,
            commands::save_server_config_cmd,
            commands::get_server_config_raw,
            commands::save_server_config_raw_cmd,
            commands::start_dedicated_server,
            commands::stop_dedicated_server,
            commands::send_server_command,
            commands::list_saved_servers,
            commands::save_saved_server,
            commands::delete_saved_server,
            commands::join_saved_server,
            commands::restart_dedicated_server,
            commands::open_server_folder,
            commands::export_server_bundle,
            commands::check_app_update,
            commands::open_external_url,
            commands::install_app_update,
            commands::list_profile_snapshots,
            commands::create_profile_snapshot,
            commands::update_profile_snapshot_metadata,
            commands::delete_profile_snapshot,
            commands::prune_profile_auto_snapshots,
            commands::preview_snapshot_restore,
            commands::restore_profile_snapshot,
            commands::clone_snapshot_to_profile,
            commands::generate_snapshot_modpack_code,
            commands::export_snapshot_modpack_file,
            commands::open_snapshots_folder,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let state = app_handle.state::<AppState>();
            state.p2p.stop();
            let _ = state.server.stop();
        }
    });
}
