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
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn codex_status(
    app: AppHandle,
    server: State<'_, crate::codex::CodexServer>,
) -> Result<serde_json::Value, String> {
    server.status(&app).await
}

#[tauri::command]
pub async fn codex_request(
    app: AppHandle,
    server: State<'_, crate::codex::CodexServer>,
    method: String,
    params: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    server.request(&app, &method, params).await
}

#[tauri::command]
pub async fn codex_respond(
    app: AppHandle,
    server: State<'_, crate::codex::CodexServer>,
    id: serde_json::Value,
    result: Option<serde_json::Value>,
    error: Option<serde_json::Value>,
) -> Result<(), String> {
    server.respond(&app, id, result, error).await
}

#[tauri::command]
pub fn open_codex_auth_url(app: AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://auth.openai.com/") {
        return Err("Codex sign-in URL must use https://auth.openai.com/".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| format!("Could not open ChatGPT sign-in page: {error}"))
}


pub struct AppState {
    pub watcher_handles:
        tokio::sync::Mutex<std::collections::HashMap<String, (WatcherHandle, usize)>>,
}

pub struct AppProcesses(pub std::sync::Arc<tokio::sync::Mutex<ActiveProcesses>>);

#[derive(Default)]
pub struct PendingLaunchState {
    pub by_window: std::collections::HashMap<String, Vec<String>>,
    pub incoming_paths: Vec<String>,
    pub app_ready: bool,
    pub dispatch_scheduled: bool,
    pub generation: u64,
}

#[derive(Default)]
pub struct PendingLaunchPaths(pub std::sync::Mutex<PendingLaunchState>);

#[tauri::command]
pub fn take_pending_launch_paths(
    window: tauri::WebviewWindow,
    state: State<'_, PendingLaunchPaths>,
) -> Vec<String> {
    state
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .by_window
        .remove(window.label())
        .unwrap_or_default()
}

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
pub async fn read_image_data(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path)
        .map_err(|error| format!("Could not read image {path}: {error}"))?;
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut encoded = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let first = chunk[0] as usize;
        let second = chunk.get(1).copied().unwrap_or(0) as usize;
        let third = chunk.get(2).copied().unwrap_or(0) as usize;
        encoded.push(ALPHABET[first >> 2] as char);
        encoded.push(ALPHABET[((first & 0x03) << 4) | (second >> 4)] as char);
        encoded.push(if chunk.len() > 1 { ALPHABET[((second & 0x0f) << 2) | (third >> 6)] as char } else { '=' });
        encoded.push(if chunk.len() > 2 { ALPHABET[third & 0x3f] as char } else { '=' });
    }
    Ok(encoded)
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
    app: AppHandle,
    state: State<'_, AppTerminalManager>,
    session_id: String,
    file_path: String,
    language: String,
) -> Result<(), String> {
    let config = config::load_config();
    run_code_in_terminal(
        &app,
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

#[tauri::command]
pub async fn set_last_workspace_cmd(path: Option<String>) -> Result<(), String> {
    config::set_last_workspace(path)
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
        "index",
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
        .join(format!("{component_name}.css"));
    if !path.is_file() {
        return Err(format!("UI source file is unavailable: {}", path.display()));
    }
    Ok(path)
}

// --- Windows Context Menu Registration ---

#[tauri::command]
pub async fn register_context_menu() -> Result<(), String> {
    if cfg!(target_os = "windows") && !cfg!(debug_assertions) {
        register_windows_integrations()
    } else {
        Ok(())
    }
}

pub fn handle_installer_command(argument: &str) -> Option<Result<(), String>> {
    match argument {
        "--ace-register-integrations" => Some(if cfg!(target_os = "windows") {
            register_windows_integrations()
        } else {
            Ok(())
        }),
        "--ace-uninstall-cleanup" => Some(if cfg!(target_os = "windows") {
            cleanup_windows_integrations()
        } else {
            Ok(())
        }),
        _ => None,
    }
}

fn register_windows_integrations() -> Result<(), String> {
    register_windows_context_menu()?;
    register_windows_cli()
}

fn register_windows_cli() -> Result<(), String> {
    use std::process::Command;
    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .ok_or("Could not find LOCALAPPDATA to install the ace command.")?;
    let bin_dir = std::path::PathBuf::from(local_app_data)
        .join("ACE++")
        .join("bin");
    std::fs::create_dir_all(&bin_dir).map_err(|error| error.to_string())?;
    let exe_path = std::env::current_exe().map_err(|error| error.to_string())?;
    let shim_path = bin_dir.join("ace.cmd");
    let shim = format!("@echo off\r\n\"{}\" %*\r\n", exe_path.display());
    std::fs::write(&shim_path, shim).map_err(|error| error.to_string())?;

    let key = r"HKCU\Environment";
    let mut query_command = Command::new("reg.exe");
    query_command.args(["query", key, "/v", "Path"]);
    hide_registry_console(&mut query_command);
    let query = query_command.output();
    let mut path_value = query
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .and_then(|output| output.lines().find(|line| line.contains("REG_")).map(|line| {
            line.split_once("REG_SZ").or_else(|| line.split_once("REG_EXPAND_SZ"))
                .map(|(_, value)| value.trim().to_string()).unwrap_or_default()
        }))
        .unwrap_or_default();
    let bin_text = bin_dir.to_string_lossy().to_string();
    if !path_value.split(';').any(|entry| entry.eq_ignore_ascii_case(&bin_text)) {
        if !path_value.is_empty() { path_value.push(';'); }
        path_value.push_str(&bin_text);
        let mut add_command = Command::new("reg.exe");
        add_command.args(["add", key, "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", &path_value, "/f"]);
        hide_registry_console(&mut add_command);
        let output = add_command.output().map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(format!("Could not add ace to the user PATH: {}", String::from_utf8_lossy(&output.stderr)));
        }
    }
    Ok(())
}

fn hide_registry_console(command: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = command;
}

fn delete_registry_key(key: &str) -> Result<(), String> {
    use std::process::Command;

    let mut query = Command::new("reg.exe");
    query.args(["query", key]);
    hide_registry_console(&mut query);
    if !query.output().map_err(|error| error.to_string())?.status.success() {
        return Ok(());
    }

    let mut command = Command::new("reg.exe");
    command.args(["delete", key, "/f"]);
    hide_registry_console(&mut command);
    let output = command.output().map_err(|error| error.to_string())?;
    if output.status.success() {
        return Ok(());
    }

    Err(format!(
        "Could not remove registry key {key}: {}",
        String::from_utf8_lossy(&output.stderr).trim()
    ))
}

fn cleanup_windows_integrations() -> Result<(), String> {
    let mut errors = Vec::new();
    for key in [
        r"HKCU\Software\Classes\*\shell\Open with ACE++",
        r"HKCU\Software\Classes\Directory\shell\Open with ACE++",
        r"HKCU\Software\Classes\Directory\Background\shell\Open with ACE++",
    ] {
        if let Err(error) = delete_registry_key(key) {
            errors.push(error);
        }
    }

    if let Err(error) = remove_ace_from_user_path() {
        errors.push(error);
    }

    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        let shim = std::path::PathBuf::from(local_app_data)
            .join("ACE++")
            .join("bin")
            .join("ace.cmd");
        match std::fs::remove_file(&shim) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => errors.push(format!("Could not remove {}: {error}", shim.display())),
        }
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}

fn remove_ace_from_user_path() -> Result<(), String> {
    use std::process::Command;

    let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") else {
        return Ok(());
    };
    let ace_bin = std::path::PathBuf::from(local_app_data)
        .join("ACE++")
        .join("bin")
        .to_string_lossy()
        .into_owned();

    let mut query = Command::new("reg.exe");
    query.args(["query", r"HKCU\Environment", "/v", "Path"]);
    hide_registry_console(&mut query);
    let output = query.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Ok(());
    }

    let output_text = String::from_utf8_lossy(&output.stdout);
    let Some(line) = output_text
        .lines()
        .find(|line| line.split_whitespace().next() == Some("Path"))
    else {
        return Ok(());
    };
    let line = line.trim();
    let mut columns = line.split_whitespace();
    let _name = columns.next();
    let value_type = columns.next().unwrap_or("REG_EXPAND_SZ");
    let value_offset = line.find(value_type).unwrap_or(line.len()) + value_type.len();
    let value = line[value_offset..].trim();
    let target = normalize_path_entry(&ace_bin);
    let remaining: Vec<String> = value
        .split(';')
        .filter(|entry| normalize_path_entry(entry) != target)
        .map(str::to_string)
        .collect();
    if remaining
        .iter()
        .all(|entry| entry.trim().is_empty())
    {
        let mut delete = Command::new("reg.exe");
        delete.args(["delete", r"HKCU\Environment", "/v", "Path", "/f"]);
        hide_registry_console(&mut delete);
        delete.output().map_err(|error| error.to_string())?;
        return Ok(());
    }

    let mut update = Command::new("reg.exe");
    update.args([
        "add",
        r"HKCU\Environment",
        "/v",
        "Path",
        "/t",
        value_type,
        "/d",
        &remaining.join(";"),
        "/f",
    ]);
    hide_registry_console(&mut update);
    let output = update.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "Could not remove ACE++ from the user PATH: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

fn normalize_path_entry(path: &str) -> String {
    path.trim()
        .trim_matches('"')
        .trim_end_matches(|character| character == '\\' || character == '/')
        .to_ascii_lowercase()
}

#[tauri::command]
pub async fn get_launch_paths() -> Vec<String> {
    let cwd = std::env::current_dir().unwrap_or_default();
    collect_launch_paths(std::env::args(), &cwd)
}

pub fn collect_launch_paths(
    arguments: impl IntoIterator<Item = String>,
    cwd: &std::path::Path,
) -> Vec<String> {
    let executable = std::env::current_exe()
        .ok()
        .and_then(|path| path.canonicalize().ok());

    arguments
        .into_iter()
        .filter_map(|argument| {
            if argument.starts_with("--") {
                return None;
            }

            let mut path = std::path::PathBuf::from(&argument);
            if !path.is_absolute() {
                path = cwd.join(path);
            }
            let resolved = path.canonicalize().unwrap_or(path);
            if executable.as_ref().is_some_and(|exe| &resolved == exe) {
                return None;
            }

            Some(resolved.to_string_lossy().into_owned())
        })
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

    let file_verb = r"HKCU\Software\Classes\*\shell\Open with ACE++";
    let mut selection_model = Command::new("reg.exe");
    selection_model.args([
        "add",
        file_verb,
        "/v",
        "MultiSelectModel",
        "/t",
        "REG_SZ",
        "/d",
        "Document",
        "/f",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        selection_model.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let output = selection_model.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "Could not enable multi-file Explorer selection: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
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

#[cfg(test)]
mod launch_path_tests {
    use super::collect_launch_paths;

    #[test]
    fn collects_single_file_after_executable_argument() {
        let cwd = std::env::temp_dir();
        let executable = std::env::current_exe().unwrap();
        let file = cwd.join("acepp-single-launch-check.txt");
        let paths = collect_launch_paths(
            [
                executable.to_string_lossy().into_owned(),
                file.to_string_lossy().into_owned(),
            ],
            &cwd,
        );

        assert_eq!(paths, vec![file.to_string_lossy().into_owned()]);
    }

    #[test]
    fn collects_all_selected_files_and_ignores_executable() {
        let cwd = std::env::temp_dir();
        let executable = std::env::current_exe().unwrap();
        let files = [
            cwd.join("acepp-multi-launch-one.txt"),
            cwd.join("acepp-multi-launch-two.txt"),
        ];
        let args = std::iter::once(executable.to_string_lossy().into_owned())
            .chain(files.iter().map(|path| path.to_string_lossy().into_owned()));

        let paths = collect_launch_paths(args, &cwd);
        let expected: Vec<String> = files
            .iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        assert_eq!(paths, expected);
    }
}
