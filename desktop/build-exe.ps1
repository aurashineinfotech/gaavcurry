# Gaav Curry — Build Windows .exe (Installer + Portable)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$env:NODE_OPTIONS = "--use-system-ca"

Write-Host "Installing Electron & electron-builder..." -ForegroundColor Cyan
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }

Write-Host "Building Windows .exe (NSIS Installer + Portable)..." -ForegroundColor Green
npm run dist
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed with exit code $LASTEXITCODE" }

Write-Host "`nDone! Your .exe files are in: $PSScriptRoot\dist" -ForegroundColor Yellow
