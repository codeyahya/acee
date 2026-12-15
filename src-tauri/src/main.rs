#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Builder, Manager};

mod commands;
mod config;
mod executor;
mod fs;
mod fs_watcher;
mod languages;
mod lsp_manager;
mod terminal_manager;

fn main() {
    Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(commands::AppState {
            watcher_handles: tokio::sync::Mutex::new(std::collections::HashMap::new()),
        })
        .manage(crate::commands::AppProcesses::new())
        .manage(crate::commands::AppLspManager::new())
        .manage(crate::commands::AppTerminalManager::new())
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.open_devtools();
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::open_dialog,
            commands::read_dir,
            commands::search_files,
            commands::search_in_files,
            commands::path_is_directory,
            commands::read_file,
            commands::write_file,
            commands::create_file,
            commands::create_dir,
            commands::rename_path,
            commands::copy_path,
            commands::reveal_path,
            commands::delete_path,
            commands::watch_add,
            commands::watch_remove,
            commands::execute_code,
            commands::kill_process,
            commands::terminal_start,
            commands::terminal_write,
            commands::terminal_resize,
            commands::terminal_interrupt,
            commands::terminal_set_directory,
            commands::terminal_run_code,
            commands::terminal_close,
            commands::read_config_cmd,
            commands::write_config_cmd,
            commands::get_ui_source,
            commands::write_ui_source,
            commands::register_context_menu,
            commands::get_launch_paths,
            commands::lsp_start,
            commands::lsp_resolve_project_root,
            commands::lsp_send,
            commands::lsp_stop,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
