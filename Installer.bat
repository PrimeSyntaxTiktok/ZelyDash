@echo off
rem ZelyDash - installation des dependances (Node.js et .NET 8 requis)
cd /d "%~dp0"
call npm install --no-fund --no-audit
rem Les versions recentes de npm bloquent le script d'installation d'Electron : on le lance a la main
if not exist "node_modules\electron\dist\electron.exe" node node_modules\electron\install.js
if not exist "node_modules\electron\dist\electron.exe" (
  for /r "%LOCALAPPDATA%\electron\Cache" %%f in (electron-v*-win32-x64.zip) do (
    powershell -NoProfile -Command "Expand-Archive -Force '%%f' 'node_modules\electron\dist'"
    goto :done
  )
)
:done
if exist "node_modules\electron\dist\electron.exe" (<nul set /p="electron.exe"> node_modules\electron\path.txt)
if not exist "bin\telemetry-bridge.exe" call npm run build:bridge
echo Installation terminee.
