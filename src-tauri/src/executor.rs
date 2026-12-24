// Code execution backend — spawn process, stream stdout/stderr, kill
// Do not delete the .algo extension config; it is intentional.
// @author cline

use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncBufReadExt;
use tokio::process::Command;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ShellKind {
    PowerShell,
    Posix,
}

pub struct ActiveProcesses(
    pub  std::collections::HashMap<
        String,
        std::sync::Arc<tokio::sync::Mutex<Option<tokio::process::Child>>>,
    >,
);

impl ActiveProcesses {
    pub fn new() -> Self {
        Self(std::collections::HashMap::new())
    }
}

#[derive(Clone, Debug)]
struct GccToolchain {
    bin_dir: PathBuf,
    gcc: PathBuf,
    gpp: PathBuf,
}

impl GccToolchain {
    fn resolve(app_handle: &AppHandle) -> Result<Self, String> {
        let raw_resource_dir = app_handle
            .path()
            .resource_dir()
            .map_err(|e| format!("Could not locate ACE resources: {e}"))?;

        // Strip the Windows verbatim path prefix (\\?\) so MinGW GCC can locate cc1
        let resource_dir = PathBuf::from(
            raw_resource_dir
                .to_string_lossy()
                .strip_prefix(r"\\?\")
                .unwrap_or(&raw_resource_dir.to_string_lossy()),
        );

        let bin_dir = resource_dir
            .join("toolchains")
            .join("windows-x64")
            .join("gcc")
            .join("bin");

        let gcc = bin_dir.join("gcc.exe");
        let gpp = bin_dir.join("g++.exe");

        for executable in [&gcc, &gpp] {
            if !executable.is_file() {
                return Err(format!(
                    "ACE bundled compiler not found: {}",
                    executable.display()
                ));
            }
        }

        Ok(Self { bin_dir, gcc, gpp })
    }

    fn compiler(&self, language: &str) -> Option<&Path> {
        match language {
            "c" => Some(&self.gcc),
            "cpp" => Some(&self.gpp),
            _ => None,
        }
    }

    fn prepend_to_path(&self) -> Result<std::ffi::OsString, String> {
        prepend_path(&self.bin_dir)
    }
}

fn prepend_path(directory: &Path) -> Result<std::ffi::OsString, String> {
    let mut paths = vec![directory.to_path_buf()];

    if let Some(existing) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&existing));
    }

    std::env::join_paths(paths)
        .map_err(|error| format!("Could not configure bundled toolchain PATH: {error}"))
}

fn bundled_algo_executable(app_handle: &AppHandle) -> Result<PathBuf, String> {
    bundled_algo_tool(app_handle, "algo.exe")
}

fn bundled_a2d_executable(app_handle: &AppHandle) -> Result<PathBuf, String> {
    bundled_algo_tool(app_handle, "a2d.exe")
}

fn bundled_algo_tool(app_handle: &AppHandle, filename: &str) -> Result<PathBuf, String> {
    let raw_resource_dir = app_handle
        .path()
        .resource_dir()
        .map_err(|e| format!("Could not locate ACE resources: {e}"))?;
    let raw_resource_dir_string = raw_resource_dir.to_string_lossy();
    let resource_dir = PathBuf::from(
        raw_resource_dir_string
            .strip_prefix(r"\\?\")
            .unwrap_or(&raw_resource_dir_string),
    );
    let executable = resource_dir
        .join("toolchains")
        .join("windows-x64")
        .join("algo")   
        .join(filename);
    if !executable.is_file() {
        return Err(format!("ACE bundled Algo runtime not found: {}", executable.display()));
    }
    Ok(executable)
}

pub async fn execute_code(
    app_handle: AppHandle,
    state: State<'_, crate::commands::AppProcesses>,
    file_path: &str,
    language: &str,
    exec_id: &str,
) -> Result<String, String> {
    let config = crate::config::load_config();

    // Preserve configured runtimes for every language.
    let mut runtime_paths = config.runtime_paths.clone();

    if language == "algo" && cfg!(windows) {
        runtime_paths.insert(
            "algo".to_string(),
            bundled_algo_executable(&app_handle)?.to_string_lossy().to_string(),
        );
    }

    // Only C and C++ use ACE's bundled GCC toolchain on Windows.

    #[cfg(windows)]
    let gcc_toolchain = if matches!(language, "c" | "cpp") {
        Some(GccToolchain::resolve(&app_handle)?)
    } else {
        None
    };

    #[cfg(not(windows))]
    let gcc_toolchain: Option<GccToolchain> = None;

    if let Some(toolchain) = &gcc_toolchain {
        if let Some(compiler) = toolchain.compiler(language) {
            let key = if language == "c" { "gcc" } else { "g++" };

            runtime_paths.insert(key.to_string(), compiler.to_string_lossy().to_string());
        }
    }

    let output_path = match language {
        "rust" | "c" | "cpp" => {
            compiled_output_path(file_path, if cfg!(windows) { "exe" } else { "" })
        }
        "kotlin" => compiled_output_path(file_path, "jar"),
        _ => PathBuf::from(format!("{}.out", file_path)),
    }
    .to_string_lossy()
    .to_string();

    let work_dir = PathBuf::from(file_path)
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_default());

    let mut cmd = if language == "python" {
        let interpreter = resolve_python_executable(&runtime_paths).await?;
        let mut command = Command::new(interpreter);
        command.arg(file_path);
        command
    } else {
        let template = command_for_language(language, &runtime_paths)
            .ok_or_else(|| format!("Running {language} files is not configured"))?;

        let command_str = template
            .replace("{file}", &shell_quote(file_path))
            .replace("{out}", &shell_quote(&output_path))
            .replace("{class}", &shell_quote(&file_path_standalone(file_path)));

        let mut command = if cfg!(target_os = "windows") {
            Command::new("cmd")
        } else {
            Command::new("sh")
        };

        command
            .arg(if cfg!(target_os = "windows") {
                "/C"
            } else {
                "-c"
            })
            .arg(command_str);

        command
    };

    #[cfg(windows)]
    if let Some(toolchain) = &gcc_toolchain {
        cmd.env("PATH", toolchain.prepend_to_path()?);
    }

    cmd.current_dir(&work_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW

    let mut child = cmd.spawn().map_err(|e| e.to_string())?;

    let stdout = child.stdout.take().ok_or("Failed to capture stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to capture stderr")?;

    {
        let mut guard = state.0.lock().await;
        guard.0.insert(
            exec_id.to_string(),
            std::sync::Arc::new(tokio::sync::Mutex::new(Some(child))),
        );
    }

    let out_exec = exec_id.to_string();
    let out_app = app_handle.clone();

    tokio::spawn(async move {
        let reader = tokio::io::BufReader::new(stdout);
        let mut lines = reader.lines();

        while let Ok(Some(line)) = lines.next_line().await {
            let _ = out_app.emit(
                "ace:exec-output",
                serde_json::json!({
                    "execId": out_exec,
                    "stream": "stdout",
                    "line": line,
                    "timestamp": now_ms(),
                }),
            );
        }
    });

    let err_exec = exec_id.to_string();
    let err_app = app_handle.clone();

    tokio::spawn(async move {
        let reader = tokio::io::BufReader::new(stderr);
        let mut lines = reader.lines();

        while let Ok(Some(line)) = lines.next_line().await {
            let _ = err_app.emit(
                "ace:exec-output",
                serde_json::json!({
                    "execId": err_exec,
                    "stream": "stderr",
                    "line": line,
                    "timestamp": now_ms(),
                }),
            );
        }
    });

    let mon_exec = exec_id.to_string();
    let mon_app = app_handle;
    let mon_state = std::sync::Arc::clone(&state.0);

    tokio::spawn(async move {
        let child_opt = {
            let guard = mon_state.lock().await;
            guard.0.get(&mon_exec).cloned()
        };

        if let Some(mutex_child) = child_opt {
            let started = tokio::time::Instant::now();

            loop {
                let result = {
                    let mut child_slot = mutex_child.lock().await;

                    match child_slot.as_mut() {
                        Some(child) => match child.try_wait() {
                            Ok(Some(status)) => {
                                *child_slot = None;
                                Some(Ok(Some(status)))
                            }
                            Ok(None) => None,
                            Err(error) => {
                                *child_slot = None;
                                Some(Err(error))
                            }
                        },
                        None => Some(Ok(None)),
                    }
                };

                match result {
                    None => {
                        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                    }
                    Some(Ok(Some(status))) => {
                        mon_state.lock().await.0.remove(&mon_exec);

                        let _ = mon_app.emit(
                            "ace:exec-exit",
                            serde_json::json!({
                                "execId": mon_exec,
                                "code": status.code(),
                                "durationMs": started.elapsed().as_millis(),
                            }),
                        );

                        break;
                    }
                    Some(Ok(None)) => {
                        mon_state.lock().await.0.remove(&mon_exec);
                        break;
                    }
                    Some(Err(error)) => {
                        eprintln!("Could not monitor process {mon_exec}: {error}");
                        mon_state.lock().await.0.remove(&mon_exec);
                        break;
                    }
                }
            }
        }
    });

    Ok(exec_id.to_string())
}

async fn resolve_python_executable(
    runtime_paths: &std::collections::HashMap<String, String>,
) -> Result<PathBuf, String> {
    const PROBE_CODE: &str = "import sys; print(sys.executable)";

    if let Some(configured) = runtime_paths
        .get("python")
        .map(|path| path.trim())
        .filter(|path| !path.is_empty())
    {
        let executable = PathBuf::from(configured);
        if !executable.is_file() {
            return Err(format!(
                "Configured Python executable was not found: {}. Set runtimePaths.python to the full path of python.exe in Settings.",
                executable.display()
            ));
        }

        let output = Command::new(&executable)
            .arg("-c")
            .arg(PROBE_CODE)
            .output()
            .await
            .map_err(|error| {
                format!(
                    "Could not run configured Python executable {}: {error}",
                    executable.display()
                )
            })?;
        return python_path_from_probe(output, &executable.display().to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let output = match Command::new("py")
            .args(["-3", "-c", PROBE_CODE])
            .output()
            .await
        {
            Ok(output) => output,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let launcher = std::env::var_os("LOCALAPPDATA")
                    .map(PathBuf::from)
                    .map(|path| path.join("Microsoft").join("WindowsApps").join("py.exe"))
                    .filter(|path| path.is_file())
                    .ok_or_else(|| {
                        "Could not find the Python launcher `py`. Install Python 3 or set runtimePaths.python to the full path of python.exe in Settings."
                            .to_string()
                    })?;
                Command::new(&launcher)
                    .args(["-3", "-c", PROBE_CODE])
                    .output()
                    .await
                    .map_err(|error| {
                        format!(
                            "Could not start the Python launcher {}: {error}",
                            launcher.display()
                        )
                    })?
            }
            Err(error) => {
                return Err(format!("Could not start the Python launcher `py`: {error}"));
            }
        };
        return python_path_from_probe(output, "Python launcher `py -3`");
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut errors = Vec::new();
        for launcher in ["python3", "python"] {
            match Command::new(launcher)
                .arg("-c")
                .arg(PROBE_CODE)
                .output()
                .await
            {
                Ok(output) if output.status.success() => {
                    return python_path_from_probe(output, launcher);
                }
                Ok(output) => errors.push(format!(
                    "{launcher}: {}",
                    String::from_utf8_lossy(&output.stderr).trim()
                )),
                Err(error) => errors.push(format!("{launcher}: {error}")),
            }
        }
        Err(format!(
            "Could not find a working Python 3 interpreter. Install Python 3 or set runtimePaths.python to its executable in Settings. {}",
            errors.join("; ")
        ))
    }
}

fn python_path_from_probe(output: std::process::Output, launcher: &str) -> Result<PathBuf, String> {
    if !output.status.success() {
        let details = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "{launcher} could not locate a usable Python interpreter: {}",
            details.trim()
        ));
    }

    let executable = String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| format!("{launcher} returned an empty Python executable path."))?;
    if !executable.is_file() {
        return Err(format!(
            "{launcher} returned a Python executable that does not exist: {}",
            executable.display()
        ));
    }
    Ok(executable)
}

fn compiled_output_path(file_path: &str, extension: &str) -> PathBuf {
    let mut output = PathBuf::from(file_path);
    output.set_extension(extension);
    output
}

pub async fn build_run_command(
    app_handle: &AppHandle,
    file_path: &str,
    language: &str,
    runtime_paths: &std::collections::HashMap<String, String>,
    shell: ShellKind,
) -> Result<String, String> {
    let mut runtime_paths = runtime_paths.clone();
    if language == "algo" && cfg!(windows) {
        runtime_paths.insert(
            "algo".to_string(),
            bundled_algo_executable(app_handle)?.to_string_lossy().to_string(),
        );
    }
    if language == "a2d" && cfg!(windows) {
        runtime_paths.insert("a2d".to_string(), bundled_a2d_executable(app_handle)?.to_string_lossy().to_string());
    }

    #[cfg(windows)]
    let toolchain = if matches!(language, "c" | "cpp") {
        Some(GccToolchain::resolve(app_handle)?)
    } else {
        None
    };

    #[cfg(not(windows))]
    let toolchain: Option<GccToolchain> = None;

    build_run_command_internal(
        file_path,
        language,
        &runtime_paths,
        shell,
        toolchain.as_ref(),
    )
    .await
}

async fn build_run_command_internal(
    file_path: &str,
    language: &str,
    runtime_paths: &std::collections::HashMap<String, String>,
    shell: ShellKind,
    toolchain: Option<&GccToolchain>,
) -> Result<String, String> {
    let path = PathBuf::from(file_path);
    if !path.is_file() {
        return Err(format!(
            "The file to run does not exist: {}",
            path.display()
        ));
    }
    let work_dir = path
        .parent()
        .ok_or_else(|| format!("Could not find a parent directory for {}", path.display()))?;
    let file = path.to_string_lossy().to_string();

    let bundled_compiler = toolchain
        .and_then(|toolchain| toolchain.compiler(language))
        .map(|path| path.to_string_lossy().to_string());

    let command = match language {
        "python" => {
            let executable = resolve_python_executable(runtime_paths).await?;
            invocation(shell, &executable.to_string_lossy(), &[file])
        }
        "javascript" | "javascriptreact" => {
            let executable = configured_executable(runtime_paths, "node", "node")?;
            invocation(shell, &executable, &[file])
        }
        "algo" => {
            let executable = configured_executable(runtime_paths, "algo", "algo")?;
            invocation(shell, &executable, &[file])
        }
        "typescript" | "typescriptreact" => {
            let args = if runtime_paths
                .get("ts-node")
                .is_some_and(|path| !path.trim().is_empty())
            {
                vec![file]
            } else {
                vec!["ts-node".to_string(), file]
            };
            let executable = configured_executable(runtime_paths, "ts-node", "npx")?;
            invocation(shell, &executable, &args)
        }
        "rust" | "c" | "cpp" => {
            let executable = match language {
                "rust" => configured_executable(runtime_paths, "rustc", "rustc")?,
                "c" => match &bundled_compiler {
                    Some(path) => path.clone(),
                    None => configured_executable(runtime_paths, "gcc", "gcc")?,
                },
                "cpp" => match &bundled_compiler {
                    Some(path) => path.clone(),
                    None => configured_executable(runtime_paths, "g++", "g++")?,
                },
                _ => {
                    return Err(format!("Unsupported language: {language}"));
                }
            };

            let output = compiled_output_path(&file, if cfg!(windows) { "exe" } else { "" })
                .to_string_lossy()
                .to_string();

            let compile = invocation(
                shell,
                &executable,
                &[file, "-o".to_string(), output.clone()],
            );

            let run = invocation(shell, &output, &[]);

            command_if_success(shell, &compile, &run)
        }
        "go" => {
            let executable = configured_executable(runtime_paths, "go", "go")?;
            invocation(shell, &executable, &["run".to_string(), file])
        }
        "java" => {
            let javac = configured_executable(runtime_paths, "javac", "javac")?;
            let java = configured_executable(runtime_paths, "java", "java")?;
            let (class_name, class_root) = java_class_name_and_root(&path)?;
            let compile = invocation(
                shell,
                &javac,
                &[
                    "-d".to_string(),
                    class_root.to_string_lossy().to_string(),
                    file,
                ],
            );
            let run = invocation(
                shell,
                &java,
                &[
                    "-cp".to_string(),
                    class_root.to_string_lossy().to_string(),
                    class_name,
                ],
            );
            command_if_success(shell, &compile, &run)
        }
        "kotlin" => {
            let kotlinc = configured_executable(runtime_paths, "kotlinc", "kotlinc")?;
            let java = configured_executable(runtime_paths, "java", "java")?;
            let output = compiled_output_path(&file, "jar")
                .to_string_lossy()
                .to_string();
            let compile = invocation(
                shell,
                &kotlinc,
                &[
                    file,
                    "-include-runtime".to_string(),
                    "-d".to_string(),
                    output.clone(),
                ],
            );
            let run = invocation(shell, &java, &["-jar".to_string(), output]);
            command_if_success(shell, &compile, &run)
        }
        "swift" => {
            let executable = configured_executable(runtime_paths, "swift", "swift")?;
            invocation(shell, &executable, &[file])
        }
        "ruby" => {
            let executable = configured_executable(runtime_paths, "ruby", "ruby")?;
            invocation(shell, &executable, &[file])
        }
        "csharp" => {
            let executable = configured_executable(runtime_paths, "dotnet", "dotnet")?;
            invocation(
                shell,
                &executable,
                &["run".to_string(), "--file".to_string(), file],
            )
        }
        "shellscript" => {
            let executable = configured_executable(runtime_paths, "bash", "bash")?;
            invocation(shell, &executable, &[file])
        }
        "powershell" => {
            if shell == ShellKind::PowerShell {
                invocation(shell, "", &[file])
            } else {
                let executable = configured_executable(runtime_paths, "powershell", "pwsh")?;
                invocation(shell, &executable, &["-File".to_string(), file])
            }
        }
        "html" => {
            #[cfg(target_os = "windows")]
            {
                format!("Start-Process -FilePath {}", quote_argument(shell, &file))
            }
            #[cfg(target_os = "macos")]
            {
                invocation(shell, "open", &[file])
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                invocation(shell, "xdg-open", &[file])
            }
        }
        "php" => {
            let executable = configured_executable(runtime_paths, "php", "php")?;
            invocation(shell, &executable, &[file])
        }
        _ => return Err(format!("Running {language} files is not configured")),
    };

    let command = match toolchain {
        Some(toolchain) if matches!(language, "c" | "cpp") => {
            with_temporary_gcc_path(shell, &toolchain.bin_dir, &command)?
        }
        _ => command,
    };

    let change_directory = build_change_directory(shell, &work_dir.to_string_lossy());

    Ok(format!("{change_directory}; {command}"))
}

fn with_temporary_gcc_path(
    shell: ShellKind,
    bin_dir: &Path,
    command: &str,
) -> Result<String, String> {
    match shell {
        ShellKind::PowerShell => {
            let bin = bin_dir.to_string_lossy();
            let bin = quote_argument(shell, &bin);

            Ok(format!(
                "$__ace_gcc_saved_path = $env:PATH; \
                 try {{ \
                     $env:PATH = {bin} + [IO.Path]::PathSeparator + $env:PATH; \
                     {command} \
                 }} finally {{ \
                     $env:PATH = $__ace_gcc_saved_path \
                 }}"
            ))
        }
        ShellKind::Posix => {
            let bin = quote_argument(shell, &bin_dir.to_string_lossy());

            Ok(format!("PATH={bin}:\"$PATH\"; export PATH; {command}"))
        }
    }
}

pub fn build_change_directory(shell: ShellKind, path: &str) -> String {
    match shell {
        ShellKind::PowerShell => {
            format!("Set-Location -LiteralPath {}", quote_argument(shell, path))
        }
        ShellKind::Posix => format!("cd {}", quote_argument(shell, path)),
    }
}

fn configured_executable(
    runtime_paths: &std::collections::HashMap<String, String>,
    name: &str,
    fallback: &str,
) -> Result<String, String> {
    let Some(configured) = runtime_paths
        .get(name)
        .map(|path| path.trim())
        .filter(|path| !path.is_empty())
    else {
        return Ok(fallback.to_string());
    };
    let executable = PathBuf::from(configured);
    if !executable.is_absolute() || !executable.is_file() {
        return Err(format!(
            "Configured {name} executable is not a valid absolute file path: {}. Update it in Settings.",
            executable.display()
        ));
    }
    Ok(executable.to_string_lossy().to_string())
}

fn invocation(shell: ShellKind, executable: &str, args: &[String]) -> String {
    match shell {
        ShellKind::PowerShell => {
            let executable = if executable.is_empty() {
                String::new()
            } else {
                format!(" {}", quote_argument(shell, executable))
            };
            let args = args
                .iter()
                .map(|arg| format!(" {}", quote_argument(shell, arg)))
                .collect::<String>();
            format!("&{executable}{args}")
        }
        ShellKind::Posix => std::iter::once(executable)
            .chain(args.iter().map(String::as_str))
            .map(|arg| quote_argument(shell, arg))
            .collect::<Vec<_>>()
            .join(" "),
    }
}

fn command_if_success(shell: ShellKind, command: &str, follow_up: &str) -> String {
    match shell {
        ShellKind::PowerShell => {
            format!("{command}; if ($LASTEXITCODE -eq 0) {{ {follow_up} }}")
        }
        ShellKind::Posix => format!("{command} && {follow_up}"),
    }
}

fn quote_argument(shell: ShellKind, value: &str) -> String {
    match shell {
        ShellKind::PowerShell => format!("'{}'", value.replace('\'', "''")),
        ShellKind::Posix => format!("'{}'", value.replace('\'', "'\\''")),
    }
}

fn java_class_name_and_root(path: &std::path::Path) -> Result<(String, PathBuf), String> {
    let class_name = path
        .file_stem()
        .ok_or_else(|| {
            format!(
                "Could not determine Java class name from {}",
                path.display()
            )
        })?
        .to_string_lossy();
    let source = std::fs::read_to_string(path)
        .map_err(|error| format!("Could not read Java source {}: {error}", path.display()))?;
    let package = source.lines().find_map(|line| {
        let line = line.trim();
        let package = line.strip_prefix("package ")?.strip_suffix(';')?.trim();
        (!package.is_empty()).then_some(package)
    });
    let mut class_root = path
        .parent()
        .ok_or_else(|| format!("Could not find a parent directory for {}", path.display()))?
        .to_path_buf();
    let Some(package) = package else {
        return Ok((class_name.to_string(), class_root));
    };

    let mut candidate_root = class_root.clone();
    let mut package_matches_path = true;
    for package_part in package.split('.').rev() {
        if candidate_root.file_name().and_then(|part| part.to_str()) != Some(package_part) {
            package_matches_path = false;
            break;
        }
        let Some(parent) = candidate_root.parent() else {
            package_matches_path = false;
            break;
        };
        candidate_root = parent.to_path_buf();
    }
    if package_matches_path {
        class_root = candidate_root;
    }

    Ok((format!("{package}.{class_name}"), class_root))
}

pub async fn kill_process_by_id(
    state: State<'_, crate::commands::AppProcesses>,
    exec_id: &str,
) -> Result<(), String> {
    let mut guard = state.0.lock().await;
    if let Some(mutex_child) = guard.0.get(exec_id).cloned() {
        let mut child_lock = mutex_child.lock().await;
        if let Some(ref mut child) = *child_lock {
            child.kill().await.map_err(|error| error.to_string())?;
            *child_lock = None;
        }
        guard.0.remove(exec_id);
    }
    Ok(())
}

fn command_for_language(
    language: &str,
    runtime_paths: &std::collections::HashMap<String, String>,
) -> Option<String> {
    let configured = |name: &str, fallback: &str| {
        runtime_paths
            .get(name)
            .filter(|path| !path.trim().is_empty())
            .map(|path| shell_quote(path))
            .unwrap_or_else(|| fallback.to_string())
    };
    match language {
        "javascript" | "javascriptreact" => {
            Some(format!("{} {{file}}", configured("node", "node")))
        }
        "algo" => Some(format!("{} {{file}}", configured("algo", "algo"))),
        "a2d" => Some(format!("{} {{file}}", configured("a2d", "a2d"))),
        "typescript" | "typescriptreact" => {
            Some(format!("{} {{file}}", configured("ts-node", "npx ts-node")))
        }
        "rust" => Some(format!(
            "{} {{file}} -o {{out}} && {{out}}",
            configured("rustc", "rustc")
        )),
        "c" => Some(format!(
            "{} {{file}} -o {{out}} && {{out}}",
            configured("gcc", "gcc")
        )),
        "cpp" => Some(format!(
            "{} {{file}} -o {{out}} && {{out}}",
            configured("g++", "g++")
        )),
        "go" => Some(format!("{} run {{file}}", configured("go", "go"))),
        "java" => Some(format!(
            "{} {{file}} && {} {{class}}",
            configured("javac", "javac"),
            configured("java", "java")
        )),
        "csharp" => Some(format!(
            "{} run --file {{file}}",
            configured("dotnet", "dotnet")
        )),
        "kotlin" => Some(format!(
            "{} {{file}} -include-runtime -d {{out}} && {} -jar {{out}}",
            configured("kotlinc", "kotlinc"),
            configured("java", "java")
        )),
        "swift" => Some(format!("{} {{file}}", configured("swift", "swift"))),
        "shellscript" => Some(format!("{} {{file}}", configured("bash", "bash"))),
        "powershell" => Some(format!(
            "{} -File {{file}}",
            configured("powershell", "powershell")
        )),
        "html" => Some(r#"start "" {file}"#.to_string()),
        _ => None,
    }
}

fn shell_quote(value: &str) -> String {
    if cfg!(target_os = "windows") {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

fn file_path_standalone(path: &str) -> String {
    PathBuf::from(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string())
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis()
}

#[cfg(test)]
mod tests {
    use super::{
        build_run_command_internal, command_for_language, resolve_python_executable, ShellKind,
    };
    use std::collections::HashMap;
    use std::fs;

    #[test]
    fn python_is_not_run_through_a_shell_command_template() {
        assert_eq!(command_for_language("python", &HashMap::new()), None);
    }

    #[tokio::test]
    async fn run_command_quotes_file_paths_for_the_selected_shell() {
        let file_path =
            std::env::temp_dir().join(format!("acepp's run test-{}.js", std::process::id()));
        fs::write(&file_path, "console.log('test');").expect("create test source");
        let executable = std::env::current_exe().expect("get current executable");
        let paths = HashMap::from([("node".to_string(), executable.to_string_lossy().to_string())]);

        let powershell = build_run_command_internal(
            file_path.to_str().expect("source path is valid UTF-8"),
            "javascript",
            &paths,
            ShellKind::PowerShell,
            None,
        )
        .await
        .expect("build PowerShell command");
        let escaped_path = file_path.to_string_lossy().replace('\'', "''");
        assert!(powershell.contains(&format!("'{escaped_path}'")));

        let posix = build_run_command_internal(
            file_path.to_str().expect("source path is valid UTF-8"),
            "javascript",
            &paths,
            ShellKind::Posix,
            None,
        )
        .await
        .expect("build POSIX command");
        assert!(posix.contains("'\\''"));

        fs::remove_file(file_path).expect("remove test source");
    }

    #[tokio::test]
    async fn run_command_builds_compiler_and_runner_commands_for_supported_languages() {
        for (language, extension, expected_executable) in [
            ("rust", "rs", "'rustc'"),
            ("c", "c", "'gcc'"),
            ("cpp", "cpp", "'g++'"),
            ("go", "go", "'go'"),
        ] {
            let file_path = std::env::temp_dir().join(format!(
                "acepp-run-{}-{}.{}",
                language,
                std::process::id(),
                extension
            ));
            fs::write(&file_path, "test").expect("create test source");

            let command = build_run_command_internal(
                file_path.to_str().expect("source path is valid UTF-8"),
                language,
                &HashMap::new(),
                ShellKind::PowerShell,
                None,
            )
            .await
            .expect("build language command");
            assert!(
                command.contains(expected_executable),
                "{language} command should call its expected runtime"
            );
            if language != "go" {
                assert!(command.contains("'-o'"));
                assert!(command.contains("if ($LASTEXITCODE -eq 0)"));
            } else {
                assert!(command.contains("'run'"));
            }

            fs::remove_file(file_path).expect("remove test source");
        }
    }

    #[tokio::test]
    async fn run_command_rejects_missing_configured_runtime() {
        let file_path =
            std::env::temp_dir().join(format!("acepp-missing-runtime-{}.js", std::process::id()));
        fs::write(&file_path, "console.log('test');").expect("create test source");
        let paths = HashMap::from([(
            "node".to_string(),
            file_path
                .with_file_name("missing-node.exe")
                .to_string_lossy()
                .to_string(),
        )]);

        let error = build_run_command_internal(
            file_path.to_str().expect("source path is valid UTF-8"),
            "javascript",
            &paths,
            ShellKind::PowerShell,
            None,
        )
        .await
        .expect_err("missing configured runtime should fail");
        assert!(error.contains("Configured node executable"));

        fs::remove_file(file_path).expect("remove test source");
    }

    #[tokio::test]
    async fn java_run_command_uses_the_package_root_as_classpath() {
        let project_path =
            std::env::temp_dir().join(format!("acepp-java-package-{}", std::process::id()));
        let source_root = project_path.join("src");
        let package_path = source_root.join("com").join("example");
        fs::create_dir_all(&package_path).expect("create Java source directory");
        let file_path = package_path.join("Main.java");
        fs::write(
            &file_path,
            "package com.example;\npublic class Main { public static void main(String[] args) {} }",
        )
        .expect("create Java source");
        let paths = HashMap::new();

        let command = build_run_command_internal(
            file_path.to_str().expect("source path is valid UTF-8"),
            "java",
            &paths,
            ShellKind::PowerShell,
            None,
        )
        .await
        .expect("build Java command");

        assert!(command.contains(&format!("'{}'", source_root.to_string_lossy())));
        assert!(command.contains("'com.example.Main'"));
        assert!(command.contains("'-d'"));

        fs::remove_dir_all(project_path).expect("remove Java test project");
    }

    #[tokio::test]
    async fn python_reports_an_invalid_configured_executable() {
        let missing_path = std::env::temp_dir()
            .join(format!("acepp-missing-python-{}", std::process::id()))
            .join("python.exe");
        let paths = HashMap::from([(
            "python".to_string(),
            missing_path.to_string_lossy().to_string(),
        )]);

        let error = resolve_python_executable(&paths)
            .await
            .expect_err("missing configured Python should fail");
        assert!(error.contains("Configured Python executable was not found"));
    }
}
