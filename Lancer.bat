@echo off
rem ZelyDash - lanceur (version developpement)
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Installation des dependances...
  call Installer.bat
)
start "" "node_modules\electron\dist\electron.exe" .
