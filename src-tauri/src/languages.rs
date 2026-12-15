// Language → command registry
// @author cline

use std::collections::HashMap;

pub fn language_from_extension(path: &str) -> &'static str {
    let ext = path.rfind('.').map(|i| &path[i..]).unwrap_or("");
    match ext {
        ".js" | ".jsx" => "javascript",
        ".ts" | ".tsx" => "typescript",
        ".py" => "python",
        ".rs" => "rust",
        ".cpp" | ".cc" | ".cxx" => "cpp",
        ".c" | ".h" => "c",
        ".hpp" => "cpp",
        ".go" => "go",
        ".java" => "java",
        ".cs" => "csharp",
        ".html" | ".htm" => "html",
        ".css" => "css",
        ".scss" | ".sass" => "scss",
        ".json" => "json",
        ".md" => "markdown",
        ".xml" => "xml",
        ".yml" | ".yaml" => "yaml",
        ".sh" | ".bash" => "shellscript",
        ".ps1" => "powershell",
        ".sql" => "sql",
        ".rb" => "ruby",
        ".php" => "php",
        ".swift" => "swift",
        ".kt" => "kotlin",
        ".dart" => "dart",
        ".lua" => "lua",
        ".r" => "r",
        ".vue" => "vue",
        _ => "plaintext",
    }
}

pub fn command_for_extension(ext: &str, commands: &HashMap<String, String>) -> Option<String> {
    commands.get(ext).cloned()
}
