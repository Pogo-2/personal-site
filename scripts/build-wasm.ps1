# Builds the terrain generator to WebAssembly and copies it into static/.
# Usage (from the repo root):  ./scripts/build-wasm.ps1
# (No $ErrorActionPreference = "Stop": Windows PowerShell would treat cargo's
# normal progress output on stderr as an error. The exit code is checked instead.)
$root = Split-Path -Parent $PSScriptRoot

cargo build -p scene --release --target wasm32-unknown-unknown --manifest-path "$root/Cargo.toml"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Copy-Item "$root/target/wasm32-unknown-unknown/release/scene.wasm" "$root/static/scene.wasm" -Force
$size = (Get-Item "$root/static/scene.wasm").Length
Write-Host "static/scene.wasm updated ($([math]::Round($size / 1KB)) KB)"
