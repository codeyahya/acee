// File system operations (walkdir-based tree, read/write/create/delete)
// @author cline

use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use walkdir::{DirEntry, WalkDir};

const MAX_SEARCH_ENTRIES: usize = 100_000;
const MAX_TEXT_SEARCH_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_TEXT_SEARCH_LINE_CHARS: usize = 240;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResults {
    pub paths: Vec<String>,
    pub truncated: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSearchMatch {
    pub path: String,
    pub line_number: usize,
    pub line_text: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextSearchResults {
    pub matches: Vec<TextSearchMatch>,
    pub truncated: bool,
}

fn skip_search_directory(entry: &DirEntry) -> bool {
    if entry.depth() == 0 || !entry.file_type().is_dir() {
        return false;
    }
    matches!(
        entry.file_name().to_string_lossy().to_lowercase().as_str(),
        ".git"
            | ".hg"
            | ".svn"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | "coverage"
            | ".next"
            | ".nuxt"
            | ".turbo"
            | ".cache"
            | ".venv"
            | "venv"
            | "__pycache__"
    )
}

pub fn search_file_paths(
    root_path: &str,
    query: &str,
    result_limit: usize,
) -> Result<FileSearchResults, String> {
    let root = Path::new(root_path);
    if !root.is_dir() {
        return Err(format!("Search root is not a directory: {root_path}"));
    }
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(FileSearchResults {
            paths: Vec::new(),
            truncated: false,
        });
    }

    let result_limit = result_limit.max(1);
    let mut paths = Vec::new();
    let mut truncated = false;
    let mut scanned = 0;
    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|entry| !skip_search_directory(entry))
    {
        if scanned >= MAX_SEARCH_ENTRIES {
            truncated = true;
            break;
        }
        scanned += 1;
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let relative_path = entry.path().strip_prefix(root).unwrap_or(entry.path());
        if relative_path
            .to_string_lossy()
            .to_lowercase()
            .contains(&query)
        {
            paths.push(entry.path().to_string_lossy().to_string());
            if paths.len() >= result_limit {
                truncated = true;
                break;
            }
        }
    }
    paths.sort_by_key(|path| {
        let path = Path::new(path);
        let file_name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        let relative = path
            .strip_prefix(root)
            .unwrap_or(path)
            .to_string_lossy()
            .to_lowercase();
        (!file_name.contains(&query), relative)
    });
    Ok(FileSearchResults { paths, truncated })
}

pub fn search_text_in_files(
    root_path: &str,
    query: &str,
    result_limit: usize,
) -> Result<TextSearchResults, String> {
    let root = Path::new(root_path);
    if !root.is_dir() {
        return Err(format!("Search root is not a directory: {root_path}"));
    }

    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(TextSearchResults {
            matches: Vec::new(),
            truncated: false,
        });
    }
    if query.len() > 1024 {
        return Err("Search query must be no longer than 1024 bytes.".to_string());
    }

    let result_limit = result_limit.clamp(1, 1000);
    let mut matches = Vec::new();
    let mut truncated = false;
    let mut scanned = 0;
    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|entry| !skip_search_directory(entry))
    {
        if scanned >= MAX_SEARCH_ENTRIES {
            truncated = true;
            break;
        }
        scanned += 1;
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.len() > MAX_TEXT_SEARCH_FILE_BYTES {
            continue;
        }
        let Ok(contents) = fs::read(entry.path()) else {
            continue;
        };
        let Ok(contents) = String::from_utf8(contents) else {
            continue;
        };

        for (line_index, line) in contents.lines().enumerate() {
            if !line.to_lowercase().contains(&query) {
                continue;
            }
            if matches.len() == result_limit {
                truncated = true;
                break;
            }
            let mut line_text: String = line.chars().take(MAX_TEXT_SEARCH_LINE_CHARS).collect();
            if line.chars().count() > MAX_TEXT_SEARCH_LINE_CHARS {
                line_text.push_str("...");
            }
            matches.push(TextSearchMatch {
                path: entry.path().to_string_lossy().to_string(),
                line_number: line_index + 1,
                line_text,
            });
        }
        if truncated {
            break;
        }
    }

    Ok(TextSearchResults { matches, truncated })
}

pub fn read_directory(path: &str) -> Result<Value, String> {
    let root = Path::new(path);
    if !root.exists() {
        return Err(format!("Path does not exist: {}", path));
    }
    let meta = fs::metadata(root).map_err(|e| e.to_string())?;
    let root_node = json!({
        "name": root.file_name().unwrap_or_default().to_string_lossy(),
        "path": path,
        "parentPath": root.parent().map(|p| p.to_string_lossy().to_string()).unwrap_or_default(),
        "type": if meta.is_dir() { "directory" } else { "file" },
        "depth": 0,
        "children": if meta.is_dir() { scan_children(root, 1)? } else { Vec::new() },
    });
    Ok(root_node)
}

pub fn path_is_directory(path: &str) -> Result<bool, String> {
    fs::metadata(path)
        .map(|metadata| metadata.is_dir())
        .map_err(|error| error.to_string())
}

fn scan_children(dir: &Path, depth: usize) -> Result<Vec<Value>, String> {
    let mut entries: Vec<_> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .collect();
    entries.sort_by(|a, b| {
        let a_dir = a.file_type().map(|f| f.is_dir()).unwrap_or(false);
        let b_dir = b.file_type().map(|f| f.is_dir()).unwrap_or(false);
        match (a_dir, b_dir) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => a.file_name().cmp(&b.file_name()),
        }
    });

    let mut result = Vec::new();
    for entry in entries {
        let path = entry.path();
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        let meta = entry.file_type().map_err(|e| e.to_string())?;
        let is_dir = meta.is_dir();
        let node = json!({
            "name": name,
            "path": path.to_string_lossy().to_string(),
            "parentPath": dir.to_string_lossy().to_string(),
            "type": if is_dir { "directory" } else { "file" },
            "depth": depth,
            "children": if is_dir { scan_children(&path, depth + 1)? } else { Vec::new() },
        });
        result.push(node);
    }
    Ok(result)
}

pub fn read_file_content(path: &str) -> Result<Value, String> {
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    Ok(json!({ "content": content }))
}

pub fn write_file_content(path: &str, content: &str) -> Result<(), String> {
    fs::write(path, content).map_err(|e| e.to_string())
}

pub fn create_file_entry(path: &str) -> Result<(), String> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn create_dir_entry(path: &str) -> Result<(), String> {
    fs::create_dir_all(path).map_err(|e| e.to_string())
}

pub fn rename_entry(old_path: &str, new_path: &str) -> Result<(), String> {
    if old_path == new_path {
        return Ok(());
    }
    if Path::new(new_path).exists() {
        return Err(format!("Destination already exists: {new_path}"));
    }
    fs::rename(old_path, new_path).map_err(|e| e.to_string())
}

pub fn copy_entry(source: &str, destination: &str) -> Result<(), String> {
    let source_path = Path::new(source);
    let destination_path = Path::new(destination);
    if destination_path.exists() {
        return Err(format!("Destination already exists: {destination}"));
    }
    if source_path.is_dir() {
        let canonical_source = source_path.canonicalize().map_err(|e| e.to_string())?;
        let canonical_parent = destination_path
            .parent()
            .ok_or_else(|| "Copy destination must have a parent directory".to_string())?
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if canonical_parent.starts_with(&canonical_source) {
            return Err(
                "A folder cannot be copied into itself or one of its subfolders".to_string(),
            );
        }
        copy_directory(source_path, destination_path)
    } else {
        fs::copy(source_path, destination_path)
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

fn copy_directory(source: &Path, destination: &Path) -> Result<(), String> {
    fs::create_dir(destination).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let source_path = entry.path();
        let destination_path = destination.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_directory(&source_path, &destination_path)?;
        } else {
            fs::copy(source_path, destination_path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

pub fn delete_entry(path: &str, permanent: bool) -> Result<(), String> {
    if permanent {
        let meta = fs::metadata(path).map_err(|e| e.to_string())?;
        if meta.is_dir() {
            fs::remove_dir_all(path).map_err(|e| e.to_string())
        } else {
            fs::remove_file(path).map_err(|e| e.to_string())
        }
    } else {
        trash::delete(path).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::{copy_entry, create_file_entry, search_file_paths, search_text_in_files};
    use std::fs;
    use std::path::PathBuf;

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            let unique = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("system clock should be after Unix epoch")
                .as_nanos();
            let path =
                std::env::temp_dir().join(format!("acepp-fs-test-{}-{unique}", std::process::id()));
            fs::create_dir_all(&path).expect("temporary test directory should be created");
            Self(path)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn copying_a_directory_copies_nested_files_and_does_not_overwrite() {
        let temp = TestDirectory::new();
        let source = temp.0.join("source");
        let nested = source.join("nested");
        fs::create_dir_all(&nested).expect("nested source directory should be created");
        fs::write(nested.join("file.txt"), "original").expect("source file should be written");

        let destination = temp.0.join("copy");
        copy_entry(source.to_str().unwrap(), destination.to_str().unwrap())
            .expect("directory should be copied recursively");
        assert_eq!(
            fs::read_to_string(destination.join("nested").join("file.txt")).unwrap(),
            "original"
        );
        assert!(copy_entry(source.to_str().unwrap(), destination.to_str().unwrap()).is_err());
        assert_eq!(
            fs::read_to_string(destination.join("nested").join("file.txt")).unwrap(),
            "original"
        );
    }

    #[test]
    fn creating_an_existing_file_does_not_truncate_it() {
        let temp = TestDirectory::new();
        let path = temp.0.join("existing.txt");
        fs::write(&path, "preserve this").expect("existing file should be written");

        assert!(create_file_entry(path.to_str().unwrap()).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "preserve this");
    }

    #[test]
    fn file_search_skips_dependency_folders_and_limits_results() {
        let temp = TestDirectory::new();
        let source = temp.0.join("src");
        let dependencies = temp.0.join("node_modules").join("package");
        fs::create_dir_all(&source).expect("source folder should be created");
        fs::create_dir_all(&dependencies).expect("dependency folder should be created");
        fs::write(source.join("match.rs"), "").expect("source file should be created");
        fs::write(dependencies.join("match.rs"), "").expect("dependency file should be created");
        fs::write(source.join("another-match.rs"), "")
            .expect("second source file should be created");

        let results =
            search_file_paths(temp.0.to_str().unwrap(), "match", 1).expect("search should succeed");
        assert_eq!(results.paths.len(), 1);
        assert!(results.paths[0].starts_with(source.to_str().unwrap()));
        assert!(results.truncated);
    }

    #[test]
    fn text_search_finds_case_insensitive_matches_and_skips_dependencies() {
        let temp = TestDirectory::new();
        let source = temp.0.join("src");
        let dependencies = temp.0.join("node_modules").join("package");
        fs::create_dir_all(&source).expect("source folder should be created");
        fs::create_dir_all(&dependencies).expect("dependency folder should be created");
        fs::write(source.join("main.rs"), "first line\nNeedle here\nlast line")
            .expect("source file should be written");
        fs::write(dependencies.join("ignored.rs"), "needle")
            .expect("dependency file should be written");

        let results = search_text_in_files(temp.0.to_str().unwrap(), "NEEDLE", 10)
            .expect("text search should succeed");
        assert_eq!(results.matches.len(), 1);
        assert_eq!(
            results.matches[0].path,
            source.join("main.rs").to_string_lossy().to_string()
        );
        assert_eq!(results.matches[0].line_number, 2);
        assert_eq!(results.matches[0].line_text, "Needle here");
        assert!(!results.truncated);
    }
}
