# Gaav Curry — Build Windows .exe (Installer + Portable)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "Installing Electron & electron-builder..." -ForegroundColor Cyan
npm install

Write-Host "Building Windows .exe (NSIS Installer + Portable)..." -ForegroundColor Green
npm run dist

Write-Host "`nDone! Your .exe files are in: $PSScriptRoot\dist" -ForegroundColor Yellow
