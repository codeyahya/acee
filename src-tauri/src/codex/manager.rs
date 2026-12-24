// @author codex
// @description Persistent JSONL transport and lifecycle for the bundled Codex App Server.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot, Mutex},
    task::JoinHandle,
};

const CODEX_VERSION: &str = "0.180.0";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(90);

type PendingRequests = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct Connection {
    writer: mpsc::Sender<Value>,
    pending: PendingRequests,
    child: Child,
    reader_task: JoinHandle<()>,
    writer_task: JoinHandle<()>,
    next_id: AtomicU64,
    alive: Arc<std::sync::atomic::AtomicBool>,
    ready: std::sync::atomic::AtomicBool,
}

pub struct CodexServer {
    connection: Mutex<Option<Connection>>,
    lifecycle: Mutex<()>,
}

impl CodexServer {
    pub fn new() -> Self {
        Self {
            connection: Mutex::new(None),
            lifecycle: Mutex::new(()),
        }
    }

    pub async fn status(&self, app: &AppHandle) -> Result<Value, String> {
        let executable = resolve_executable(app)?;
        let version = read_runtime_version(&executable)?;
        let connected = self
            .connection
            .lock()
            .await
            .as_ref()
            .is_some_and(|connection| {
                connection.alive.load(Ordering::Acquire) && connection.ready.load(Ordering::Acquire)
            });
        Ok(json!({
            "version": version,
            "connected": connected,
            "executable": executable.to_string_lossy(),
        }))
    }

    pub async fn request(
        &self,
        app: &AppHandle,
        method: &str,
        params: Option<Value>,
    ) -> Result<Value, String> {
        validate_method(method)?;
        self.ensure_started(app).await?;
        let id = {
            let connection = self.connection.lock().await;
            connection
                .as_ref()
                .ok_or_else(|| "Codex App Server is disconnected".to_string())?
                .next_id
                .fetch_add(1, Ordering::Relaxed)
        };
        let (sender, receiver) = oneshot::channel();
        let writer = {
            let connection = self.connection.lock().await;
            let connection = connection
                .as_ref()
                .ok_or_else(|| "Codex App Server is disconnected".to_string())?;
            connection.pending.lock().await.insert(id, sender);
            connection.writer.clone()
        };
        let mut request = json!({ "id": id, "method": method });
        if let Some(params) = params {
            request["params"] = params;
        }
        if writer.send(request).await.is_err() {
            self.connection.lock().await.take();
            return Err("Codex App Server input closed before the request was sent".into());
        }

        match tokio::time::timeout(REQUEST_TIMEOUT, receiver).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("Codex App Server exited before completing the request".into()),
            Err(_) => {
                if let Some(connection) = self.connection.lock().await.as_ref() {
                    connection.pending.lock().await.remove(&id);
                }
                Err(format!("Codex request `{method}` timed out"))
            }
        }
    }

    pub async fn respond(
        &self,
        app: &AppHandle,
        id: Value,
        result: Option<Value>,
        error: Option<Value>,
    ) -> Result<(), String> {
        self.ensure_started(app).await?;
        let writer = {
            let connection = self.connection.lock().await;
            connection
                .as_ref()
                .ok_or_else(|| "Codex App Server is disconnected".to_string())?
                .writer
                .clone()
        };
        let mut message = json!({ "id": id });
        if let Some(result) = result {
            message["result"] = result;
        } else {
            message["result"] = Value::Null;
        }
        if let Some(error) = error {
            message["error"] = error;
            message.as_object_mut().unwrap().remove("result");
        }
        writer
            .send(message)
            .await
            .map_err(|_| "Codex App Server input closed before the response was sent".to_string())
    }

    pub async fn shutdown(&self) {
        let _lifecycle = self.lifecycle.lock().await;
        if let Some(mut connection) = self.connection.lock().await.take() {
            drop(connection.writer);
            if tokio::time::timeout(Duration::from_secs(3), &mut connection.writer_task)
                .await
                .is_err()
            {
                connection.writer_task.abort();
            }
            if tokio::time::timeout(Duration::from_secs(3), connection.child.wait())
                .await
                .is_err()
            {
                let _ = connection.child.kill().await;
                let _ = connection.child.wait().await;
            }
            connection.reader_task.abort();
        }
    }

    async fn ensure_started(&self, app: &AppHandle) -> Result<(), String> {
        if self.is_ready().await {
            return Ok(());
        }
        let _lifecycle = self.lifecycle.lock().await;
        if self.is_ready().await {
            return Ok(());
        }
        if let Some(mut previous) = self.connection.lock().await.take() {
            previous.reader_task.abort();
            previous.writer_task.abort();
            let _ = previous.child.kill().await;
            let _ = previous.child.wait().await;
        }

        let executable = resolve_executable(app)?;
        read_runtime_version(&executable)?;
        let working_directory = executable
            .parent()
            .and_then(Path::parent)
            .ok_or_else(|| "Codex runtime path has no package root".to_string())?;
        let mut command = Command::new(&executable);
        command
            .arg("--listen")
            .arg("stdio://")
            .current_dir(working_directory)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = command.spawn().map_err(|error| {
            format!(
                "Could not start bundled Codex App Server at {}: {error}",
                executable.display()
            )
        })?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Codex App Server stdin was not available".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Codex App Server stdout was not available".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Codex App Server stderr was not available".to_string())?;

        let (writer, mut outgoing) = mpsc::channel::<Value>(128);
        let writer_task = tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(message) = outgoing.recv().await {
                let Ok(mut line) = serde_json::to_vec(&message) else {
                    continue;
                };
                line.push(b'\n');
                if stdin.write_all(&line).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });

        let pending: PendingRequests = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let reader_pending = pending.clone();
        let reader_alive = alive.clone();
        let reader_app = app.clone();
        let reader_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    let _ = reader_app.emit(
                        "ace:codex-error",
                        json!({"message":"Codex App Server emitted invalid JSON."}),
                    );
                    continue;
                };
                if message.get("method").is_none() {
                    if let Some(id) = message.get("id").and_then(Value::as_u64) {
                        if let Some(sender) = reader_pending.lock().await.remove(&id) {
                            let result = if let Some(error) = message.get("error") {
                                Err(error
                                    .get("message")
                                    .and_then(Value::as_str)
                                    .unwrap_or("Codex request failed")
                                    .to_string())
                            } else {
                                Ok(message.get("result").cloned().unwrap_or(Value::Null))
                            };
                            let _ = sender.send(result);
                            continue;
                        }
                    }
                }
                let _ = reader_app.emit("ace:codex-message", message);
            }
            reader_alive.store(false, Ordering::Release);
            let mut pending = reader_pending.lock().await;
            for (_, sender) in pending.drain() {
                let _ = sender.send(Err("Codex App Server closed its protocol stream".into()));
            }
            let _ = reader_app.emit(
                "ace:codex-disconnected",
                json!({"message":"Codex App Server disconnected."}),
            );
        });

        let stderr_app = app.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut diagnostic_count = 0u64;
            while let Ok(Some(_)) = lines.next_line().await {
                diagnostic_count += 1;
            }
            if diagnostic_count > 0 {
                let _ = stderr_app.emit(
                    "ace:codex-diagnostics",
                    json!({"lineCount":diagnostic_count}),
                );
            }
        });

        *self.connection.lock().await = Some(Connection {
            writer,
            pending: pending.clone(),
            child,
            reader_task,
            writer_task,
            next_id: AtomicU64::new(2),
            alive,
            ready: std::sync::atomic::AtomicBool::new(false),
        });

        let initialize = json!({
            "id": 1,
            "method": "initialize",
            "params": {
                "clientInfo": { "name":"acepp", "title":"ACE++", "version":"0.2.0" },
                "capabilities": { "experimentalApi": true }
            }
        });
        let (sender, receiver) = oneshot::channel();
        if let Some(connection) = self.connection.lock().await.as_ref() {
            connection.pending.lock().await.insert(1, sender);
            connection
                .writer
                .send(initialize)
                .await
                .map_err(|_| "Codex App Server input closed during initialization".to_string())?;
        }
        let initialized = tokio::time::timeout(Duration::from_secs(30), receiver)
            .await
            .map_err(|_| "Codex App Server initialization timed out".to_string())?
            .map_err(|_| "Codex App Server exited during initialization".to_string())??;
        if !initialized.is_object()
            || initialized
                .get("platformFamily")
                .and_then(Value::as_str)
                .is_none()
            || initialized
                .get("platformOs")
                .and_then(Value::as_str)
                .is_none()
        {
            return Err("Codex App Server returned an invalid initialize response".into());
        }
        let server_info = json!({
            "platformFamily": initialized.get("platformFamily"),
            "platformOs": initialized.get("platformOs"),
        });
        if let Some(connection) = self.connection.lock().await.as_ref() {
            connection
                .writer
                .send(json!({"method":"initialized","params":{}}))
                .await
                .map_err(|_| "Codex App Server input closed after initialization".to_string())?;
            connection.ready.store(true, Ordering::Release);
        }
        let _ = app.emit(
            "ace:codex-connected",
            json!({"serverInfo":server_info,"version":CODEX_VERSION}),
        );
        Ok(())
    }

    async fn is_ready(&self) -> bool {
        self.connection
            .lock()
            .await
            .as_ref()
            .is_some_and(|connection| {
                connection.alive.load(Ordering::Acquire) && connection.ready.load(Ordering::Acquire)
            })
    }
}

fn resolve_executable(app: &AppHandle) -> Result<PathBuf, String> {
    let override_dir = std::env::var_os("ACE_CODEX_RUNTIME_DIR").map(PathBuf::from);
    let candidates = override_dir.into_iter().chain(
        [
            app.path()
                .resource_dir()
                .ok()
                .map(|path| path.join("codex/windows-x64")),
            Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/codex/windows-x64")),
        ]
        .into_iter()
        .flatten(),
    );
    for root in candidates {
        let executable = root.join("bin/codex-app-server.exe");
        if executable.is_file() {
            return Ok(executable);
        }
    }
    Err("Bundled Codex App Server is missing. Run scripts/prepare-codex-runtime.ps1 or set ACE_CODEX_RUNTIME_DIR to the extracted Codex 0.180.0 Windows x64 package.".into())
}

fn read_runtime_version(executable: &Path) -> Result<String, String> {
    let package = executable
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| "Could not find codex-package.json beside the bundled runtime".to_string())?
        .join("codex-package.json");
    let data = std::fs::read_to_string(&package).map_err(|error| {
        format!(
            "Could not read Codex runtime metadata {}: {error}",
            package.display()
        )
    })?;
    let metadata: Value = serde_json::from_str(&data)
        .map_err(|error| format!("Codex runtime metadata is invalid: {error}"))?;
    let version = metadata
        .get("version")
        .and_then(Value::as_str)
        .ok_or_else(|| "Codex runtime metadata has no version".to_string())?;
    if version != CODEX_VERSION {
        return Err(format!("Codex runtime version {version} does not match the pinned ACE++ protocol version {CODEX_VERSION}"));
    }
    Ok(version.to_string())
}

fn validate_method(method: &str) -> Result<(), String> {
    const METHODS: &[&str] = &[
        "account/read",
        "account/rateLimits/read",
        "account/login/start",
        "account/login/cancel",
        "account/logout",
        "model/list",
        "modelProvider/capabilities/read",
        "thread/start",
        "thread/resume",
        "thread/fork",
        "thread/name/set",
        "thread/read",
        "thread/list",
        "thread/search",
        "thread/turns/list",
        "thread/items/list",
        "thread/archive",
        "thread/unarchive",
        "thread/delete",
        "turn/start",
        "turn/steer",
        "turn/interrupt",
        "config/read",
    ];
    if METHODS.contains(&method) {
        Ok(())
    } else {
        Err(format!(
            "Codex method `{method}` is not available through ACE++"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::validate_method;

    #[test]
    fn only_supported_codex_requests_are_exposed_to_the_frontend() {
        assert!(validate_method("thread/start").is_ok());
        assert!(validate_method("account/login/start").is_ok());
        assert!(validate_method("account/rateLimits/read").is_ok());
        assert!(validate_method("thread/search").is_ok());
        assert!(validate_method("thread/name/set").is_ok());
        assert!(validate_method("turn/interrupt").is_ok());
        assert!(validate_method("process/spawn").is_err());
        assert!(validate_method("account/login/start-extra").is_err());
    }
}
