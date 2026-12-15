<h1><img src="src/assets/icons/ACEE.png" alt="ACEE logo" width="256" /> ACEE</h1>

  ACEE is a desktop code editor for Windows. It uses Monaco, the editor also used by Visual Studio Code. It has tabs, a file explorer, a terminal, file watching, and code running tools.

  ACEE can show code hints for Python, C and C++, Rust, Go, and Java. These features use language servers. The servers are separate programs and are not included in the ACEE installer. Install the server for each language you want to use, then restart ACEE.

  ## Features

  - Open folders and files in tabs.
  - Edit code with syntax colours from Monaco.
  - Save files and watch for changes made by other programs.
  - Run code in the built-in terminal.
  - Use language server features such as errors, code hints, and navigation for supported languages.
  - Drag files and folders into the app. On Windows, ACEE can add an “Open with ACEE” menu to File Explorer when it starts.

  ## Language servers on Windows

  The server program must be available on your `PATH`. This lets ACEE find it by name. Open a new terminal after installing a server, then restart ACEE.

  ### Python

  Install Node.js, then install Pyright:

  ```powershell
  npm install -g pyright
  ```

  ACEE starts `pyright-langserver --stdio`.

  ### C and C++

  Install LLVM and make sure `clangd.exe` is available. ACEE checks `C:\Program Files\LLVM\bin\clangd.exe` and then checks your `PATH`.

  [Get LLVM and clangd](https://clangd.llvm.org/installation.html)

  ### Rust

  Install Rust with rustup, then add rust-analyzer:

  ```powershell
  rustup component add rust-analyzer
  ```

  Make sure `rust-analyzer` is available on your `PATH`.

  [rust-analyzer installation guide](https://rust-analyzer.github.io/book/installation.html)

  ### Go

  Install Go, then install gopls:

  ```powershell
  go install golang.org/x/tools/gopls@latest
  ```

  Make sure the Go tools folder is on your `PATH`. It is often `%USERPROFILE%\go\bin`.

  [gopls installation guide](https://go.dev/gopls/)

  ### Java

  ACEE needs Java and Eclipse JDT Language Server. Install Java 21 or newer and make sure `java` works in a new terminal.

  Download and extract JDT Language Server from the [Eclipse download page](https://download.eclipse.org/jdtls/milestones/). Put the extracted files here:

  ```text
  %LOCALAPPDATA%\ACEE\servers\jdtls
  ```

  The `plugins` and `config_win` folders must be directly inside the `jdtls` folder. ACEE looks for the launcher JAR inside `plugins`.

  ## Run from source

  To build ACEE, install Node.js, Rust, and the Windows tools listed in the [Tauri setup guide](https://tauri.app/start/prerequisites/). Then run these commands from this folder:

  ```powershell
  npm install
  npm run tauri -- dev
  ```

  To create Windows installers, run:

  ```powershell
  npm run tauri -- build
  ```

  The MSI and EXE installers are placed in `src-tauri/target/release/bundle/`.

  ## Notes

  - The installer does not include language servers or programming language runtimes. Install the tools you need on each computer.
  - Monaco can colour many languages, but ACEE only starts language servers for Python, C and C++, Rust, Go, and Java.
  - ACEE is under active development. Some features and languages may not be ready yet.
