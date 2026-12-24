$ErrorActionPreference = 'Stop'
$version = '0.180.0'
$assetName = "codex-app-server-package-x86_64-pc-windows-msvc.tar.gz"
$sha256 = '08bea6b41148358cae01a29158ad0019dc5423080c972c6ec5a83a259276a9f4'
$url = "https://github.com/openai/codex/releases/download/rust-v$version/$assetName"
$destinationPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\src-tauri\resources\codex\windows-x64'))
if (Test-Path -LiteralPath (Join-Path $destinationPath 'codex-package.json') -PathType Leaf) {
  $existing = Get-Content -Raw -LiteralPath (Join-Path $destinationPath 'codex-package.json') | ConvertFrom-Json
  $required = @('bin/codex-app-server.exe','bin/codex-exec-server.exe','codex-resources/codex-command-runner.exe','codex-resources/codex-windows-sandbox-setup.exe','codex-path/rg.exe','CODEX-OSS-LICENSE.txt','CODEX-RUNTIME-NOTICE.txt','codex-resources/licenses/ripgrep-16.0.0/COPYING','codex-resources/licenses/ripgrep-16.0.0/LICENSE-MIT','codex-resources/licenses/ripgrep-16.0.0/UNLICENSE')
  if ($existing.version -eq $version -and ($required | Where-Object { -not (Test-Path -LiteralPath (Join-Path $destinationPath $_) -PathType Leaf) }).Count -eq 0) {
    Write-Output "Official Codex App Server $version is already prepared at $destinationPath"
    exit 0
  }
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) "ace-codex-$version-$PID"
$archive = Join-Path $work $assetName
$cachedArchive = Join-Path ([System.IO.Path]::GetTempPath()) "ace-codex-$version-$assetName"
$staging = Join-Path $work 'package'
New-Item -ItemType Directory -Force -Path $staging | Out-Null
try {
  if (Test-Path -LiteralPath $cachedArchive -PathType Leaf) {
    Copy-Item -LiteralPath $cachedArchive -Destination $archive
  } else {
    Invoke-WebRequest -Uri $url -OutFile $archive
    Copy-Item -LiteralPath $archive -Destination $cachedArchive
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($archive)
  try { $actualHash = [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
  if ($actualHash -ne $sha256) { throw "Codex 0.180.0 archive SHA-256 mismatch: $actualHash" }
  & tar.exe -xzf $archive -C $staging
  if ($LASTEXITCODE -ne 0) { throw "Could not extract the official Codex archive (tar exit $LASTEXITCODE)." }

  $metadataPath = Join-Path $staging 'codex-package.json'
  $metadata = Get-Content -Raw -LiteralPath $metadataPath | ConvertFrom-Json
  if ($metadata.version -ne $version -or $metadata.target -ne 'x86_64-pc-windows-msvc') {
    throw "Unexpected Codex package metadata: version=$($metadata.version), target=$($metadata.target)"
  }
  foreach ($relativePath in @(
    'bin/codex-app-server.exe',
    'bin/codex-exec-server.exe',
    'codex-resources/codex-command-runner.exe',
    'codex-resources/codex-windows-sandbox-setup.exe',
    'codex-path/rg.exe'
  )) {
    if (-not (Test-Path -LiteralPath (Join-Path $staging $relativePath) -PathType Leaf)) {
      throw "The official Codex package is missing required file $relativePath"
    }
  }

  $licenseUri = "https://raw.githubusercontent.com/openai/codex/rust-v$version/LICENSE"
  Invoke-WebRequest -Uri $licenseUri -OutFile (Join-Path $staging 'CODEX-OSS-LICENSE.txt')
  $ripgrepLicenseDirectory = Join-Path $staging 'codex-resources/licenses/ripgrep-16.0.0'
  New-Item -ItemType Directory -Force -Path $ripgrepLicenseDirectory | Out-Null
  foreach ($licenseFile in @('COPYING','LICENSE-MIT','UNLICENSE')) {
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/BurntSushi/ripgrep/16.0.0/$licenseFile" -OutFile (Join-Path $ripgrepLicenseDirectory $licenseFile)
  }
  $notice = @"
Codex App Server runtime: OpenAI Codex $version
Source: https://github.com/openai/codex/tree/rust-v$version
Release archive SHA-256: $sha256

The Codex project is licensed under Apache License 2.0. The upstream license is
included in CODEX-OSS-LICENSE.txt. The package also contains the official Codex
execution server, command runner, Windows sandbox setup helper, and ripgrep
16.0.0. ripgrep is dual-licensed under MIT or the Unlicense; both upstream
notices are included under codex-resources/licenses/ripgrep-16.0.0/. Review
dependency metadata for any future runtime update before redistributing it.
"@
  Set-Content -LiteralPath (Join-Path $staging 'CODEX-RUNTIME-NOTICE.txt') -Value $notice -Encoding utf8

  $parent = Split-Path -Parent $destinationPath
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
  $swap = "$destinationPath.new"
  if (Test-Path -LiteralPath $swap) { Remove-Item -LiteralPath $swap -Recurse -Force }
  Copy-Item -LiteralPath $staging -Destination $swap -Recurse
  if (Test-Path -LiteralPath $destinationPath) { Remove-Item -LiteralPath $destinationPath -Recurse -Force }
  Move-Item -LiteralPath $swap -Destination $destinationPath
  Write-Output "Prepared official Codex App Server $version at $destinationPath"
}
finally {
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
}
