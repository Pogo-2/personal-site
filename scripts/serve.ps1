# Serves this site locally with rust_http_server.
# Usage (from the repo root):  ./scripts/serve.ps1
#
# Runs the server from its own repo (by default the sibling folder
# ../rust_http_server; set $env:SERVER_REPO to use another path) with
# STATIC_DIR pointed at this repo's static/ folder. Builds the wasm first if
# it's missing. Any other server settings (HTTP_ADDR, POSTHOG_PROJECT_TOKEN,
# RUST_LOG, ...) are taken from your environment as usual.
$root = Split-Path -Parent $PSScriptRoot
$server = if ($env:SERVER_REPO) { $env:SERVER_REPO } else { Join-Path (Split-Path -Parent $root) "rust_http_server" }

if (-not (Test-Path (Join-Path $server "Cargo.toml"))) {
    Write-Host "Can't find the server repo at $server. Set `$env:SERVER_REPO to its path."
    exit 1
}
if (-not (Test-Path (Join-Path $root "static/scene.wasm"))) {
    & (Join-Path $PSScriptRoot "build-wasm.ps1")
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$env:STATIC_DIR = (Resolve-Path (Join-Path $root "static")).Path
Write-Host "Serving $env:STATIC_DIR with $server"
cargo run --release --manifest-path (Join-Path $server "Cargo.toml")
