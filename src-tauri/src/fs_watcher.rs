// File system watcher using the notify crate
// @author cline

use notify::{event::ModifyKind, EventKind, Watcher};
use std::path::{Path, PathBuf};
use std::thread;
use tauri::AppHandle;
use tauri::Emitter;

pub type WatcherHandle = notify::RecommendedWatcher;

pub fn canonical_watch_path(path: &str) -> Result<String, String> {
    let path = Path::new(path)
        .canonicalize()
        .map_err(|error| format!("Could not resolve watch path: {error}"))?;
    if !path.is_dir() {
        return Err(format!("Watch path is not a directory: {}", path.display()));
    }
    Ok(path.to_string_lossy().to_string())
}

pub fn add_watch(app_handle: AppHandle, path: String) -> Result<WatcherHandle, String> {
    let (tx, rx) = std::sync::mpsc::channel();

    let mut watcher = notify::recommended_watcher(tx).map_err(|error| error.to_string())?;

    watcher
        .watch(
            PathBuf::from(&path).as_ref(),
            notify::RecursiveMode::Recursive,
        )
        .map_err(|e| e.to_string())?;

    let app_clone = app_handle.clone();
    let path_clone = path.clone();
    thread::Builder::new()
        .name("acepp-file-watcher".to_string())
        .spawn(move || {
            for res in rx {
                match res {
                    Ok(event) => {
                        let event_paths = event.paths;
                        let needs_rescan = event_paths.is_empty();
                        let change_type = match &event.kind {
                            EventKind::Create(_) => "create",
                            EventKind::Modify(ModifyKind::Name(_)) => "rename",
                            EventKind::Modify(_) => "modify",
                            EventKind::Remove(_) => "delete",
                            _ => continue,
                        };
                        // Some platforms report a rename as a single path. In
                        // that case, treat it as a content change so open files
                        // still get re-read instead of waiting for an old/new
                        // path pair that is not available.
                        let emitted_change_type = if change_type == "rename" && event_paths.len() < 2 {
                            "modify"
                        } else {
                            change_type
                        };

                        let mut changes = Vec::new();
                        if emitted_change_type == "rename" && event_paths.len() >= 2 {
                            changes.push((event_paths[1].clone(), Some(event_paths[0].clone())));
                        } else {
                            changes.extend(
                                event_paths.into_iter().map(|event_path| (event_path, None)),
                            );
                        }
                        if changes.is_empty() {
                            changes.push((PathBuf::from(&path_clone), None));
                        }

                        for (event_path, old_path) in changes {
                            let path_str = event_path.to_string_lossy().to_string();
                            let change_type = if needs_rescan { "rescan" } else { emitted_change_type };
                            let mut payload = serde_json::json!({
                                "path": path_str,
                                "changeType": change_type,
                                "watchedPath": path_clone.clone(),
                            });
                            if let Some(old_path) = old_path {
                                payload["oldPath"] =
                                    serde_json::json!(old_path.to_string_lossy().to_string());
                            }
                            if let Err(error) = app_clone.emit("ace:fs-file-changed", payload) {
                                eprintln!("Could not emit filesystem change event: {error}");
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!("Watch error: {}", e);
                        if let Err(error) = app_clone.emit(
                            "ace:fs-file-changed",
                            serde_json::json!({
                                "path": path_clone.clone(),
                                "changeType": "rescan",
                                "watchedPath": path_clone.clone(),
                            }),
                        ) {
                            eprintln!("Could not emit filesystem rescan event: {error}");
                        }
                    }
                }
            }
        })
        .map_err(|error| format!("Could not start filesystem watcher thread: {error}"))?;

    Ok(watcher)
}
