<#
.SYNOPSIS
Runs a local test copy of the site with open pull requests merged in, with no
Docker and without touching your working folder.

.DESCRIPTION
1. Fetches origin and makes a separate checkout (a git worktree, in your temp
   folder) of the base branch, `develop` by default.
2. Merges the open pull requests into it: every PR into the base branch, plus
   PRs stacked on those. If you prefer, pick PRs with -Pr or branches with
   -Branch. A PR that conflicts is skipped and reported.
3. Builds the wasm (reusing this repo's build cache, so it's quick) and the
   blog with drafts included.
4. Runs rust_http_server on that checkout (on port 8081 by default, so it can
   run next to ./scripts/serve.ps1) and opens the browser.

Press Ctrl+C to stop the server. The checkout is reused next time; -Clean
removes it.

.EXAMPLE
./scripts/test-env.ps1
Every open PR into develop, merged together, at http://127.0.0.1:8081

.EXAMPLE
./scripts/test-env.ps1 -Pr 3,4,5
Only PRs #3, #4 and #5.

.EXAMPLE
./scripts/test-env.ps1 -Base main -Branch feat/hero-nav -Port 8090
One branch on top of main, on another port.

.EXAMPLE
./scripts/test-env.ps1 -ServerPrs
Also merge rust_http_server's open PRs into the server that runs it.

.EXAMPLE
./scripts/test-env.ps1 -Clean
Remove the test checkouts.
#>
param(
    [string]$Base = 'develop',
    [int[]]$Pr,
    [string[]]$Branch,
    [int]$Port = 8081,
    [switch]$NoPrs,
    [switch]$ServerPrs,
    [switch]$NoBrowser,
    [switch]$Clean
)

# Not "Stop": Windows PowerShell treats git's and cargo's normal progress
# output on stderr as errors. Exit codes are checked instead.
$root = Split-Path -Parent $PSScriptRoot
$serverRepo = if ($env:SERVER_REPO) { $env:SERVER_REPO } else { Join-Path (Split-Path -Parent $root) 'rust_http_server' }
$siteTree = Join-Path ([System.IO.Path]::GetTempPath()) 'personal-site-test'
$serverTree = Join-Path ([System.IO.Path]::GetTempPath()) 'rust_http_server-test'

function Write-Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Stop-WithError($text) { Write-Host $text -ForegroundColor Red; exit 1 }

function Find-Gh {
    $cmd = Get-Command gh -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $default = Join-Path $env:ProgramFiles 'GitHub CLI\gh.exe'
    if (Test-Path $default) { return $default }
    return $null
}

# Make (or reset) a detached worktree of `$repo` at `$path`, on origin/`$ref`.
function Reset-Worktree($repo, $path, $ref) {
    git -C $repo fetch --quiet --prune origin
    if ($LASTEXITCODE -ne 0) { Stop-WithError "git fetch failed in $repo." }
    if (Test-Path $path) {
        git -C $repo worktree remove --force $path 2>$null
        if (Test-Path $path) { Remove-Item -Recurse -Force $path }
    }
    git -C $repo worktree prune
    git -C $repo worktree add --quiet --detach $path "origin/$ref"
    if ($LASTEXITCODE -ne 0) { Stop-WithError "Couldn't check out origin/$ref from $repo." }
}

# Merge each branch into the worktree; skip (and report) any that conflict.
function Merge-Branches($path, $branches) {
    $merged = @(); $skipped = @()
    foreach ($b in @($branches | Where-Object { $_ })) {
        git -C $path merge --quiet --no-edit "origin/$b" 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $merged += $b
        } else {
            git -C $path merge --abort 2>$null
            $skipped += $b
        }
    }
    foreach ($b in $merged) { Write-Host "  merged   $b" -ForegroundColor Green }
    foreach ($b in $skipped) { Write-Host "  SKIPPED  $b (conflicts; test it on its own with -Branch $b)" -ForegroundColor Yellow }
}

# Branches of the open PRs into `$base`, plus PRs stacked on those, oldest first.
function Get-PrBranches($repoDir, $base, $numbers) {
    $gh = Find-Gh
    if (-not $gh) { Stop-WithError 'The GitHub CLI (gh) is needed to look up PRs. Install it, or pass -Branch.' }
    Push-Location $repoDir
    $json = & $gh pr list --state open --limit 100 --json number,headRefName,baseRefName,title
    Pop-Location
    if ($LASTEXITCODE -ne 0) { Stop-WithError 'gh pr list failed. Run "gh auth login" first.' }
    # Windows PowerShell passes a parsed JSON array down the pipeline as one
    # object, so parse first and then enumerate.
    $parsed = ConvertFrom-Json ($json -join "`n")
    $prs = @($parsed | Sort-Object { [int]$_.number })

    if ($numbers) {
        $chosen = @($prs | Where-Object { $numbers -contains $_.number })
        $open = @($prs | ForEach-Object { $_.number })
        $missing = @($numbers | Where-Object { -not ($open -contains $_) })
        if ($missing.Count) { Write-Host "  not open: #$($missing -join ', #')" -ForegroundColor Yellow }
    } else {
        $heads = @($base)
        $chosen = @()
        do {
            $taken = @($chosen | ForEach-Object { $_.number })
            $added = @($prs | Where-Object { ($heads -contains $_.baseRefName) -and -not ($taken -contains $_.number) })
            $chosen += $added
            $heads += @($added | ForEach-Object { $_.headRefName })
        } while ($added.Count -gt 0)
        $chosen = @($chosen | Sort-Object { [int]$_.number })
    }
    if (-not $chosen.Count) { Write-Host '  (none)' }
    foreach ($p in $chosen) { Write-Host ("  #{0,-4} {1}  ({2})" -f $p.number, $p.title, $p.headRefName) }
    return @($chosen | ForEach-Object { $_.headRefName })
}

# --- Clean up ----------------------------------------------------------------
if ($Clean) {
    foreach ($pair in @(@($root, $siteTree), @($serverRepo, $serverTree))) {
        if (Test-Path $pair[1]) {
            git -C $pair[0] worktree remove --force $pair[1] 2>$null
            if (Test-Path $pair[1]) { Remove-Item -Recurse -Force $pair[1] }
            Write-Host "Removed $($pair[1])"
        }
        git -C $pair[0] worktree prune 2>$null
    }
    exit 0
}

if (-not (Test-Path (Join-Path $serverRepo 'Cargo.toml'))) {
    Stop-WithError "Can't find the server repo at $serverRepo. Set `$env:SERVER_REPO to its path."
}
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) { Stop-WithError "Port $Port is already in use. Pick another with -Port." }

# --- Site --------------------------------------------------------------------
Write-Step "Site: origin/$Base in $siteTree"
Reset-Worktree $root $siteTree $Base
$branches = @()
if ($Branch) { $branches += $Branch }
if (-not $NoPrs -and -not $Branch) {
    Write-Step 'Open pull requests'
    $branches += Get-PrBranches $root $Base $Pr
}
if (@($branches | Where-Object { $_ }).Count) {
    Write-Step 'Merging'
    Merge-Branches $siteTree $branches
}

Write-Step 'Building the wasm'
# Share this repo's target folder, so only what changed is rebuilt.
$env:CARGO_TARGET_DIR = Join-Path $root 'target'
cargo build -q -p scene --release --target wasm32-unknown-unknown --manifest-path (Join-Path $siteTree 'Cargo.toml')
if ($LASTEXITCODE -ne 0) { Stop-WithError 'The wasm build failed (is the wasm32-unknown-unknown target installed?).' }
Copy-Item (Join-Path $env:CARGO_TARGET_DIR 'wasm32-unknown-unknown/release/scene.wasm') (Join-Path $siteTree 'static/scene.wasm') -Force

Write-Step 'Building the blog (drafts included)'
cargo run -q -p publisher --manifest-path (Join-Path $siteTree 'Cargo.toml') -- (Join-Path $siteTree 'content') (Join-Path $siteTree 'static/content-local') --base-url '/content-local' --include-drafts
if ($LASTEXITCODE -ne 0) { Write-Host '  The blog build failed; the site still runs, without the local blog.' -ForegroundColor Yellow }

$check = Join-Path $siteTree 'scripts/check-site.py'
$pages = Join-Path $siteTree 'scripts/build-pages.py'
if (Get-Command python -ErrorAction SilentlyContinue) {
    if (Test-Path $check) {
        Write-Step 'Site checks'
        python $check
    }
    # The plain copies of each page (/about/, ...), as the Docker build makes them.
    if (Test-Path $pages) {
        Write-Step 'Plain page copies'
        python $pages
    }
} else {
    Write-Host '  Python not found: skipping the site checks and the plain page copies.' -ForegroundColor Yellow
}
Remove-Item Env:CARGO_TARGET_DIR

# --- Server ------------------------------------------------------------------
$serverDir = $serverRepo
if ($ServerPrs) {
    Write-Step "Server: origin/main in $serverTree"
    Reset-Worktree $serverRepo $serverTree 'main'
    Write-Step 'Open server pull requests'
    $serverBranches = Get-PrBranches $serverRepo 'main' $null
    if (@($serverBranches | Where-Object { $_ }).Count) {
        Write-Step 'Merging'
        Merge-Branches $serverTree $serverBranches
    }
    $serverDir = $serverTree
}

# --- Run ---------------------------------------------------------------------
$url = "http://127.0.0.1:$Port/"
Write-Step 'Ready'
Write-Host "  Site:          $url"
Write-Host "  Blog (local):  $($url)?content=/content-local#/blog"
Write-Host "  Resume:        $($url)resume/"
Write-Host "  Plain pages:   $($url)about/  $($url)experience/  ..."
Write-Host "  Debug stats:   $($url)?debug"
Write-Host '  Ctrl+C stops the server.'

if (-not $NoBrowser) {
    # Open the browser once the server is listening (it may need to compile first).
    Start-Job -ArgumentList $Port, $url -ScriptBlock {
        param($port, $url)
        for ($i = 0; $i -lt 600; $i++) {
            if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
                Start-Process $url; return
            }
            Start-Sleep -Milliseconds 500
        }
    } | Out-Null
}

$env:STATIC_DIR = Join-Path $siteTree 'static'
$env:HTTP_ADDR = "127.0.0.1:$Port"
# Build a merged server in its own target folder, so it never clashes with
# (or is locked by) a server you're already running from the server repo.
if ($ServerPrs) { $env:CARGO_TARGET_DIR = "$serverTree-target" }
cargo run --release --manifest-path (Join-Path $serverDir 'Cargo.toml')
