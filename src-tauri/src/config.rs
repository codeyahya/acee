// Config persistence for ACE++
// Do not delete the .algo extension config; it is intentional.
// @author cline

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::{
    fs,
    sync::{Mutex, OnceLock},
};

static CONFIG_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub theme: String,
    pub font_family: String,
    pub font_size: u32,
    pub word_wrap: bool,
    pub minimap: bool,
    pub line_numbers: bool,
    pub tab_size: u32,
    #[serde(default)]
    pub autosave: bool,
    pub language_commands: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub runtime_paths: std::collections::HashMap<String, String>,
    pub workspaces: WorkspaceConfig,
    pub session: SessionConfig,
    pub ui: UiConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfig {
    pub last_workspace: Option<String>,
    pub recent: Vec<String>,
    pub max_recent: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionConfig {
    pub open_files: Vec<String>,
    pub active_file: Option<String>,
    #[serde(default)]
    pub expanded_paths: Vec<String>,
    #[serde(default)]
    pub selected_node: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiConfig {
    pub sidebar_width: u32,
    pub terminal_height: u32,
    pub show_full_path_in_tabs: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        let mut language_commands = std::collections::HashMap::new();
        language_commands.insert(".py".to_string(), r#"python "{file}""#.to_string());
        language_commands.insert(".algo".to_string(), r#"algo "{file}""#.to_string());
        language_commands.insert(".js".to_string(), r#"node "{file}""#.to_string());
        language_commands.insert(".ts".to_string(), r#"npx ts-node "{file}""#.to_string());
        language_commands.insert(
            ".rs".to_string(),
            r#"rustc "{file}" -o "{out}" && "{out}""#.to_string(),
        );
        language_commands.insert(
            ".cpp".to_string(),
            r#"g++ "{file}" -o "{out}" && "{out}""#.to_string(),
        );
        language_commands.insert(".go".to_string(), r#"go run "{file}""#.to_string());
        language_commands.insert(
            ".java".to_string(),
            r#"javac "{file}" && java "{class}""#.to_string(),
        );
        language_commands.insert(".cs".to_string(), r#"dotnet run --file "{file}""#.to_string());
        language_commands.insert(
            ".kt".to_string(),
            r#"kotlinc "{file}" -include-runtime -d "{out}.jar" && java -jar "{out}.jar""#.to_string(),
        );
        language_commands.insert(".swift".to_string(), r#"swift "{file}""#.to_string());
        language_commands.insert(".sh".to_string(), r#"bash "{file}""#.to_string());
        language_commands.insert(
            ".ps1".to_string(),
            r#"powershell -File "{file}""#.to_string(),
        );
        language_commands.insert(".html".to_string(), r#"start "" "{file}""#.to_string());

        Self {
            theme: "fleet-dark".to_string(),
            font_family: "'JetBrains Mono NFM', 'Consolas', monospace".to_string(),
            font_size: 14,
            word_wrap: true,
            minimap: true,
            line_numbers: true,
            tab_size: 4,
            autosave: false,
            language_commands,
            runtime_paths: std::collections::HashMap::new(),
            workspaces: WorkspaceConfig {
                last_workspace: None,
                recent: Vec::new(),
                max_recent: 10,
            },
            session: SessionConfig {
                open_files: Vec::new(),
                active_file: None,
                expanded_paths: Vec::new(),
                selected_node: None,
            },
            ui: UiConfig {
                sidebar_width: 280,
                terminal_height: 200,
                show_full_path_in_tabs: false,
            },
        }
    }
}

pub fn config_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("ACE++"))
}

pub fn config_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join("settings.json"))
}

fn legacy_config_dir() -> Option<PathBuf> {
    let previous_name = ["AC", "EE"].concat();
    dirs::config_dir().map(|directory| directory.join(previous_name))
}

pub fn load_config() -> AppConfig {
    let path = match config_path() {
        Some(p) => p,
        None => return AppConfig::default(),
    };
    let mut read_path = path.clone();
    if !read_path.exists() {
        let mut legacy_paths = vec![path.with_file_name("config.json")];
        if let Some(legacy_dir) = legacy_config_dir() {
            legacy_paths.push(legacy_dir.join("settings.json"));
            legacy_paths.push(legacy_dir.join("config.json"));
        }
        if let Some(legacy_path) = legacy_paths
            .into_iter()
            .find(|candidate| candidate.exists())
        {
            if let Some(parent) = path.parent() {
                if fs::create_dir_all(parent).is_ok() && fs::copy(&legacy_path, &path).is_ok() {
                    read_path = path;
                } else {
                    read_path = legacy_path;
                }
            } else {
                read_path = legacy_path;
            }
        }
    }
    match fs::read_to_string(&read_path) {
        Ok(content) => match serde_json::from_str(&content) {
            Ok(cfg) => cfg,
            Err(_) => AppConfig::default(),
        },
        Err(_) => AppConfig::default(),
    }
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    let mut next = cfg.clone();
    if let Some(path) = config_path().filter(|path| path.is_file()) {
        if let Ok(contents) = fs::read_to_string(path) {
            if let Ok(current) = serde_json::from_str::<AppConfig>(&contents) {
                // A window can hold an older copy of settings than another
                // window. Keep the centrally updated startup workspace when
                // persisting window-local session and preference changes.
                next.workspaces.last_workspace = current.workspaces.last_workspace;
            }
        }
    }
    save_config_unlocked(&next)
}

pub fn set_last_workspace(path: Option<String>) -> Result<(), String> {
    let lock = CONFIG_WRITE_LOCK.get_or_init(|| Mutex::new(()));
    let _guard = lock.lock().map_err(|error| error.to_string())?;
    let mut cfg = load_config();
    cfg.workspaces.last_workspace = path;
    save_config_unlocked(&cfg)
}

fn save_config_unlocked(cfg: &AppConfig) -> Result<(), String> {
    let path = config_path().ok_or("Config dir not available")?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())?;
    Ok(())
}
