# Print static/resume/index.html to static/resume/Benjamin-Germany-Resume.pdf
# with headless Microsoft Edge (or Chrome). Run after editing the resume.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$html = Join-Path $root 'static/resume/index.html'
$pdf = Join-Path $root 'static/resume/Benjamin-Germany-Resume.pdf'

$browsers = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
)
$browser = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Could not find Microsoft Edge or Google Chrome.' }

$url = ([System.Uri](Resolve-Path $html).Path).AbsoluteUri
$profileDir = Join-Path ([System.IO.Path]::GetTempPath()) 'resume-print-profile'
& $browser --headless=new --disable-gpu --no-pdf-header-footer "--user-data-dir=$profileDir" "--print-to-pdf=$pdf" $url | Out-Null
if (-not (Test-Path $pdf)) { throw "Printing failed: $pdf was not written." }
Write-Host "Wrote $pdf"
