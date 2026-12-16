use crate::executor::{self, ShellKind};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::sync::Mutex as AsyncMutex;

pub struct TerminalSession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    shell_name: String,
    shell_kind: ShellKind,
}

pub struct TerminalManager {
    sessions: HashMap<String, Arc<TerminalSession>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: HashMap::new(),
        }
    }
}

pub async fn start_terminal(
    app: AppHandle,
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
    workspace_path: Option<&str>,
    columns: u16,
    rows: u16,
) -> Result<String, String> {
    if let Some(session) = state.lock().await.sessions.get(session_id) {
        return Ok(session.shell_name.clone());
    }

    let size = PtySize {
        rows: rows.clamp(1, 500),
        cols: columns.clamp(1, 500),
        pixel_width: 0,
        pixel_height: 0,
    };
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(size)
        .map_err(|error| format!("Could not create terminal: {error}"))?;

    let (child, shell_name, shell_kind) = spawn_shell(&*pair.slave, workspace_path)?;
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| format!("Could not read terminal output: {error}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| format!("Could not write terminal input: {error}"))?;
    let session = Arc::new(TerminalSession {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        child: Mutex::new(child),
        shell_name: shell_name.clone(),
        shell_kind,
    });
    drop(pair.slave);

    {
        let mut manager = state.lock().await;
        if let Some(existing) = manager.sessions.get(session_id) {
            if let Ok(mut child) = session.child.lock() {
                let _ = child.kill();
            }
            return Ok(existing.shell_name.clone());
        }
        manager
            .sessions
            .insert(session_id.to_string(), Arc::clone(&session));
    }

    let reader_session = Arc::clone(&session);
    let reader_state = Arc::clone(state);
    let reader_session_id = session_id.to_string();
    if let Err(error) = std::thread::Builder::new()
        .name(format!("acepp-terminal-{session_id}"))
        .spawn(move || {
            read_terminal_output(app, reader_state, reader_session_id, reader_session, reader)
        })
    {
        if let Err(close_error) = close_terminal(state, session_id).await {
            eprintln!("Could not clean up terminal after reader startup failure: {close_error}");
        }
        return Err(format!("Could not start terminal output reader: {error}"));
    }

    Ok(shell_name)
}

#[cfg(target_os = "windows")]
fn spawn_shell(
    slave: &dyn portable_pty::SlavePty,
    workspace_path: Option<&str>,
) -> Result<(Box<dyn Child + Send + Sync>, String, ShellKind), String> {
    let mut errors = Vec::new();
    for (program, label) in [
        ("pwsh", "PowerShell 7"),
        ("powershell", "Windows PowerShell"),
    ] {
        let mut command = CommandBuilder::new(program);
        command.arg("-NoLogo");
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        if let Some(path) = workspace_path.filter(|path| Path::new(path).is_dir()) {
            command.cwd(path);
        }
        match slave.spawn_command(command) {
            Ok(child) => return Ok((child, label.to_string(), ShellKind::PowerShell)),
            Err(error) => errors.push(format!("{program}: {error}")),
        }
    }

    Err(format!(
        "Could not start PowerShell. Install PowerShell or ensure Windows PowerShell is available. {}",
        errors.join("; ")
    ))
}

#[cfg(not(target_os = "windows"))]
fn spawn_shell(
    slave: &dyn portable_pty::SlavePty,
    workspace_path: Option<&str>,
) -> Result<(Box<dyn Child + Send + Sync>, String, ShellKind), String> {
    let program = std::env::var("SHELL").unwrap_or_else(|_| "sh".to_string());
    let mut command = CommandBuilder::new(&program);
    command.arg("-l");
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    if let Some(path) = workspace_path.filter(|path| Path::new(path).is_dir()) {
        command.cwd(path);
    }
    let child = slave
        .spawn_command(command)
        .map_err(|error| format!("Could not start shell {program}: {error}"))?;
    let shell_name = Path::new(&program)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Shell")
        .to_string();
    Ok((child, shell_name, ShellKind::Posix))
}

fn read_terminal_output(
    app: AppHandle,
    state: Arc<AsyncMutex<TerminalManager>>,
    session_id: String,
    session: Arc<TerminalSession>,
    mut reader: Box<dyn Read + Send>,
) {
    let mut buffer = [0_u8; 4096];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(length) => {
                if let Err(error) = app.emit(
                    "ace:terminal-output",
                    serde_json::json!({
                        "sessionId": session_id,
                        "data": &buffer[..length],
                    }),
                ) {
                    eprintln!("Could not emit terminal output: {error}");
                }
            }
            Err(error) => {
                if let Err(emit_error) = app.emit(
                    "ace:terminal-error",
                    serde_json::json!({
                        "sessionId": session_id,
                        "message": format!("Terminal output failed: {error}"),
                    }),
                ) {
                    eprintln!("Could not emit terminal error: {emit_error}");
                }
                break;
            }
        }
    }

    let exit_code = session
        .child
        .lock()
        .ok()
        .and_then(|mut child| child.wait().ok())
        .map(|status| status.exit_code());
    let _ = app.emit(
        "ace:terminal-exit",
        serde_json::json!({ "sessionId": session_id, "code": exit_code }),
    );

    tauri::async_runtime::spawn(async move {
        let mut manager = state.lock().await;
        if manager
            .sessions
            .get(&session_id)
            .is_some_and(|active| Arc::ptr_eq(active, &session))
        {
            manager.sessions.remove(&session_id);
        }
    });
}

pub async fn write_terminal(
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
    data: &[u8],
) -> Result<(), String> {
    let session = state
        .lock()
        .await
        .sessions
        .get(session_id)
        .cloned()
        .ok_or_else(|| format!("Terminal session {session_id} is not running."))?;
    let mut writer = session
        .writer
        .lock()
        .map_err(|_| "Terminal input writer is unavailable.".to_string())?;
    writer
        .write_all(data)
        .map_err(|error| format!("Could not write terminal input: {error}"))?;
    writer
        .flush()
        .map_err(|error| format!("Could not flush terminal input: {error}"))
}

pub async fn resize_terminal(
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
    columns: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state
        .lock()
        .await
        .sessions
        .get(session_id)
        .cloned()
        .ok_or_else(|| format!("Terminal session {session_id} is not running."))?;
    let master = session
        .master
        .lock()
        .map_err(|_| "Terminal resize handle is unavailable.".to_string())?;
    master
        .resize(PtySize {
            rows: rows.clamp(1, 500),
            cols: columns.clamp(1, 500),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| format!("Could not resize terminal: {error}"))
}

pub async fn close_terminal(
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
) -> Result<(), String> {
    let session = state.lock().await.sessions.remove(session_id);
    if let Some(session) = session {
        let mut child = session
            .child
            .lock()
            .map_err(|_| "Terminal process handle is unavailable.".to_string())?;
        if child
            .try_wait()
            .map_err(|error| format!("Could not check terminal process: {error}"))?
            .is_none()
        {
            child
                .kill()
                .map_err(|error| format!("Could not close terminal: {error}"))?;
        }
    }
    Ok(())
}

pub async fn set_terminal_directory(
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
    path: &str,
) -> Result<(), String> {
    let shell_kind = get_session(state, session_id).await?.shell_kind;
    if !Path::new(path).is_dir() {
        return Err(format!("Terminal directory does not exist: {path}"));
    }
    let command = executor::build_change_directory(shell_kind, path);
    let line_ending = if shell_kind == ShellKind::PowerShell {
        "\r"
    } else {
        "\n"
    };
    write_terminal(
        state,
        session_id,
        format!("{command}{line_ending}").as_bytes(),
    )
    .await
}

pub async fn run_code(
    app: &AppHandle,
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
    file_path: &str,
    language: &str,
    runtime_paths: &HashMap<String, String>,
) -> Result<(), String> {
    let shell_kind = get_session(state, session_id).await?.shell_kind;

    let command = executor::build_run_command(
        app,
        file_path,
        language,
        runtime_paths,
        shell_kind,
    )
    .await?;

    let line_ending = if shell_kind == ShellKind::PowerShell {
        "\r"
    } else {
        "\n"
    };

    write_terminal(
        state,
        session_id,
        format!("{command}{line_ending}").as_bytes(),
    )
    .await
}

async fn get_session(
    state: &Arc<AsyncMutex<TerminalManager>>,
    session_id: &str,
) -> Result<Arc<TerminalSession>, String> {
    state
        .lock()
        .await
        .sessions
        .get(session_id)
        .cloned()
        .ok_or_else(|| format!("Terminal session {session_id} is not running."))
}
