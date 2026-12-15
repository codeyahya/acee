// Tauri invoke command handlers
// @author cline

use crate::config::{self, AppConfig};
use crate::executor::{execute_code as run_code, kill_process_by_id, ActiveProcesses};
use crate::fs::{
    copy_entry, create_dir_entry, create_file_entry, delete_entry,
    path_is_directory as fs_path_is_directory, read_directory, read_file_content, rename_entry,
    search_file_paths, search_text_in_files, write_file_content, FileSearchResults,
    TextSearchResults,
};
use crate::fs_watcher::{add_watch, canonical_watch_path, WatcherHandle};
use crate::lsp_manager::{
    resolve_rust_project_root, send_lsp_message, start_lsp, stop_lsp, LspManager,
};
use crate::terminal_manager::{
    close_terminal as close_terminal_session, resize_terminal as resize_terminal_session,
    run_code as run_code_in_terminal, set_terminal_directory as set_terminal_directory_session,
    start_terminal as start_terminal_session, write_terminal as write_terminal_input,
    TerminalManager,
};
use tauri::{AppHandle, State, Window};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub watcher_handles:
        tokio::sync::Mutex<std::collections::HashMap<String, (WatcherHandle, usize)>>,
}

pub struct AppProcesses(pub std::sync::Arc<tokio::sync::Mutex<ActiveProcesses>>);

impl AppProcesses {
    pub fn new() -> Self {
        Self(std::sync::Arc::new(tokio::sync::Mutex::new(
            ActiveProcesses::new(),
        )))
    }
}
pub struct AppLspManager(pub std::sync::Arc<tokio::sync::Mutex<LspManager>>);

impl AppLspManager {
    pub fn new() -> Self {
        Self(std::sync::Arc::new(tokio::sync::Mutex::new(
            LspManager::new(),
        )))
    }
}
pub struct AppTerminalManager(pub std::sync::Arc<tokio::sync::Mutex<TerminalManager>>);

impl AppTerminalManager {
    pub fn new() -> Self {
        Self(std::sync::Arc::new(tokio::sync::Mutex::new(
            TerminalManager::new(),
        )))
    }
}

// --- File Dialog ---

#[tauri::command]
pub async fn open_dialog(
    window: Window,
    multi_select: Option<bool>,
    directory: Option<bool>,
) -> Result<Vec<String>, String> {
    let multi = multi_select.unwrap_or(false);
    let paths = if directory.unwrap_or(false) {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window.dialog().file().pick_folder(move |path| {
            let _ = sender.send(path);
        });
        receiver
            .await
            .map_err(|error| error.to_string())?
            .into_iter()
            .collect()
    } else if multi {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window.dialog().file().pick_files(move |paths| {
            let _ = sender.send(paths);
        });
        receiver
            .await
            .map_err(|error| error.to_string())?
            .unwrap_or_default()
    } else {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window.dialog().file().pick_folder(move |path| {
            let _ = sender.send(path);
        });
        receiver
            .await
            .map_err(|error| error.to_string())?
            .into_iter()
            .collect()
    };
    Ok(paths.into_iter().map(|path| path.to_string()).collect())
}

// --- File System ---

#[tauri::command]
pub async fn read_dir(path: String) -> Result<serde_json::Value, String> {
    read_directory(&path)
}

#[tauri::command]
pub async fn search_files(
    workspace_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<FileSearchResults, String> {
    let limit = limit.unwrap_or(100).clamp(1, 500);
    tauri::async_runtime::spawn_blocking(move || search_file_paths(&workspace_path, &query, limit))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn search_in_files(
    workspace_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<TextSearchResults, String> {
    let limit = limit.unwrap_or(500).clamp(1, 1000);
    tauri::async_runtime::spawn_blocking(move || {
        search_text_in_files(&workspace_path, &query, limit)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn path_is_directory(path: String) -> Result<bool, String> {
    fs_path_is_directory(&path)
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<serde_json::Value, String> {
    read_file_content(&path)
}

#[tauri::command]
pub async fn write_file(path: String, content: String) -> Result<(), String> {
    write_file_content(&path, &content)
}

#[tauri::command]
pub async fn create_file(path: String) -> Result<(), String> {
    create_file_entry(&path)
}

#[tauri::command]
pub async fn create_dir(path: String) -> Result<(), String> {
    create_dir_entry(&path)
}

#[tauri::command]
pub async fn rename_path(old_path: String, new_path: String) -> Result<(), String> {
    rename_entry(&old_path, &new_path)
}

#[tauri::command]
pub async fn copy_path(source_path: String, destination_path: String) -> Result<(), String> {
    copy_entry(&source_path, &destination_path)
}

#[tauri::command]
pub async fn reveal_path(path: String) -> Result<(), String> {
    use std::process::Command;
    let target = std::path::Path::new(&path);
    if !target.exists() {
        return Err(format!("Path does not exist: {path}"));
    }
    #[cfg(target_os = "windows")]
    {
        let mut command = Command::new("explorer.exe");
        if target.is_dir() {
            command.arg(target);
        } else {
            command.arg(format!("/select,{}", target.display()));
        }
        command.spawn().map_err(|error| error.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        let mut command = Command::new("open");
        if !target.is_dir() {
            command.arg("-R");
        }
        command
            .arg(target)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let directory = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| "Path has no parent directory".to_string())?
        };
        Command::new("xdg-open")
            .arg(directory)
            .spawn()
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn delete_path(path: String, permanent: Option<bool>) -> Result<(), String> {
    let perm = permanent.unwrap_or(false);
    delete_entry(&path, perm)
}

// --- File Watching ---

#[tauri::command]
pub async fn watch_add(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    let watch_path = canonical_watch_path(&path)?;
    let mut handles = state.watcher_handles.lock().await;
    if let Some((_, count)) = handles.get_mut(&watch_path) {
        *count += 1;
        return Ok(());
    }
    let handle = add_watch(app_handle, watch_path.clone())?;
    handles.insert(watch_path, (handle, 1));
    Ok(())
}

#[tauri::command]
pub async fn watch_remove(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let watch_path = canonical_watch_path(&path).unwrap_or(path);
    let mut handles = state.watcher_handles.lock().await;
    if let Some((_, count)) = handles.get_mut(&watch_path) {
        if *count > 1 {
            *count -= 1;
        } else {
            handles.remove(&watch_path);
        }
    }
    Ok(())
}

// --- Code Execution ---

#[tauri::command]
pub async fn execute_code(
    app_handle: AppHandle,
    state: State<'_, AppProcesses>,
    file_path: String,
    language: String,
    exec_id: String,
) -> Result<String, String> {
    run_code(app_handle, state, &file_path, &language, &exec_id).await
}

#[tauri::command]
pub async fn kill_process(state: State<'_, AppProcesses>, exec_id: String) -> Result<(), String> {
    kill_process_by_id(state, &exec_id).await
}

// --- Interactive Terminal ---

#[tauri::command]
pub async fn terminal_start(
    app: AppHandle,
    state: State<'_, AppTerminalManager>,
    session_id: String,
    workspace_path: Option<String>,
    columns: u16,
    rows: u16,
) -> Result<String, String> {
    start_terminal_session(
        app,
        &state.0,
        &session_id,
        workspace_path.as_deref(),
        columns,
        rows,
    )
    .await
}

#[tauri::command]
pub async fn terminal_write(
    state: State<'_, AppTerminalManager>,
    session_id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    write_terminal_input(&state.0, &session_id, &data).await
}

#[tauri::command]
pub async fn terminal_resize(
    state: State<'_, AppTerminalManager>,
    session_id: String,
    columns: u16,
    rows: u16,
) -> Result<(), String> {
    resize_terminal_session(&state.0, &session_id, columns, rows).await
}

#[tauri::command]
pub async fn terminal_interrupt(
    state: State<'_, AppTerminalManager>,
    session_id: String,
) -> Result<(), String> {
    write_terminal_input(&state.0, &session_id, &[0x03]).await
}

#[tauri::command]
pub async fn terminal_set_directory(
    state: State<'_, AppTerminalManager>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    set_terminal_directory_session(&state.0, &session_id, &path).await
}

#[tauri::command]
pub async fn terminal_run_code(
    state: State<'_, AppTerminalManager>,
    session_id: String,
    file_path: String,
    language: String,
) -> Result<(), String> {
    let config = config::load_config();
    run_code_in_terminal(
        &state.0,
        &session_id,
        &file_path,
        &language,
        &config.runtime_paths,
    )
    .await
}

#[tauri::command]
pub async fn terminal_close(
    state: State<'_, AppTerminalManager>,
    session_id: String,
) -> Result<(), String> {
    close_terminal_session(&state.0, &session_id).await
}

// --- Config ---

#[tauri::command]
pub async fn read_config_cmd() -> Result<serde_json::Value, String> {
    let cfg = config::load_config();
    Ok(serde_json::to_value(&cfg).map_err(|e| e.to_string())?)
}

#[tauri::command]
pub async fn write_config_cmd(config: serde_json::Value) -> Result<(), String> {
    let cfg: AppConfig = serde_json::from_value(config).map_err(|e| e.to_string())?;
    config::save_config(&cfg)
}

// --- LSP ---

#[tauri::command]
pub async fn lsp_start(
    app: AppHandle,
    state: State<'_, AppLspManager>,
    language_id: String,
    workspace_path: String,
    session_id: String,
) -> Result<String, String> {
    start_lsp(app, &state.0, &language_id, &workspace_path, &session_id).await
}

#[tauri::command]
pub async fn lsp_resolve_project_root(
    language_id: String,
    workspace_path: String,
    file_path: String,
) -> Result<String, String> {
    if language_id == "rust" {
        resolve_rust_project_root(&workspace_path, &file_path)
    } else {
        Ok(workspace_path)
    }
}

#[tauri::command]
pub async fn lsp_send(
    state: State<'_, AppLspManager>,
    session_id: String,
    message: serde_json::Value,
) -> Result<(), String> {
    send_lsp_message(&state.0, &session_id, message).await
}

#[tauri::command]
pub async fn lsp_stop(state: State<'_, AppLspManager>, session_id: String) -> Result<(), String> {
    stop_lsp(&state.0, &session_id).await
}

// --- UI Source (Customize UI) ---

#[tauri::command]
pub async fn get_ui_source(component_name: String) -> Result<String, String> {
    let path = ui_source_path(&component_name)?;
    std::fs::read_to_string(&path).map_err(|e| format!("Cannot read {}: {}", path.display(), e))
}

#[tauri::command]
pub async fn write_ui_source(component_name: String, source: String) -> Result<(), String> {
    let path = ui_source_path(&component_name)?;
    std::fs::write(&path, source).map_err(|e| format!("Cannot write {}: {}", path.display(), e))
}

fn ui_source_path(component_name: &str) -> Result<std::path::PathBuf, String> {
    const COMPONENTS: &[&str] = &[
        "AppLayout",
        "Editor",
        "FileExplorer",
        "TabBar",
        "Terminal",
        "StatusBar",
        "Settings",
        "FileSearch",
        "CustomizeUI",
    ];
    if !cfg!(debug_assertions) {
        return Err("UI source editing is available only in development builds".to_string());
    }
    if !COMPONENTS.contains(&component_name) {
        return Err(format!("Unknown UI component: {component_name}"));
    }
    let app_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or_else(|| "Could not locate the application source directory".to_string())?;
    let path = app_root
        .join("src")
        .join("components")
        .join(format!("{component_name}.tsx"));
    if !path.is_file() {
        return Err(format!("UI source file is unavailable: {}", path.display()));
    }
    Ok(path)
}

// --- Windows Context Menu Registration ---

#[tauri::command]
pub async fn register_context_menu() -> Result<(), String> {
    if cfg!(target_os = "windows") && !cfg!(debug_assertions) {
        register_windows_context_menu()
    } else {
        Ok(())
    }
}

#[tauri::command]
pub async fn get_launch_paths() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|argument| !argument.starts_with("--"))
        .collect()
}

fn register_windows_context_menu() -> Result<(), String> {
    use std::process::Command;
    let exe_path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .to_string();

    let registrations = [
        (
            r"HKCU\Software\Classes\*\shell\Open with ACE++\command",
            "%1",
        ),
        (
            r"HKCU\Software\Classes\Directory\shell\Open with ACE++\command",
            "%1",
        ),
        (
            r"HKCU\Software\Classes\Directory\Background\shell\Open with ACE++\command",
            "%V",
        ),
    ];

    for (key, argument) in registrations {
        let command_value = format!("\"{exe_path}\" \"{argument}\"");
        let mut command = Command::new("reg.exe");
        command.args(["add", key, "/ve", "/d", &command_value, "/f"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let output = command.output().map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(format!(
                "Could not register Explorer menu key {key}: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
    }

    let icon_keys = [
        r"HKCU\Software\Classes\*\shell\Open with ACE++",
        r"HKCU\Software\Classes\Directory\shell\Open with ACE++",
        r"HKCU\Software\Classes\Directory\Background\shell\Open with ACE++",
    ];
    for key in icon_keys {
        let mut command = Command::new("reg.exe");
        command.args([
            "add", key, "/v", "Icon", "/t", "REG_SZ", "/d", &exe_path, "/f",
        ]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        let output = command.output().map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(format!(
                "Could not set the ACE++ Explorer menu icon for {key}: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
    }

    Ok(())
}
