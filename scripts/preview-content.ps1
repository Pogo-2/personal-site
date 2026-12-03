# Preview blog posts locally, drafts included, before publishing them.
# Usage (from the repo root):  ./scripts/preview-content.ps1
#
# Builds content/ into static/content-local/ (gitignored). Then run
# ./scripts/serve.ps1 and open:
#   http://127.0.0.1:8080/?content=/content-local#/blog
# Drafts show with a "Draft" badge here; they're never published.
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root "static/content-local"

cargo run -q -p publisher --manifest-path "$root/Cargo.toml" -- "$root/content" $out --base-url "/content-local" --include-drafts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "Preview: run ./scripts/serve.ps1, then open"
Write-Host "  http://127.0.0.1:8080/?content=/content-local#/blog"
