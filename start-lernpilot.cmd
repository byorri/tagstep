@echo off
rem Tagstep starten (Windows). Erster Start installiert Abhaengigkeiten und baut die Web-App.
setlocal
set "LP_FEHLER=%~dp0start-fehler.txt"
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 24 fehlt. Bitte von https://nodejs.org installieren. & pause & exit /b 1)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 24 (echo Node.js 24 oder neuer wird benoetigt. & pause & exit /b 1)
rem the marker is written only after a complete npm ci, so an interrupted install is repeated
if not exist node_modules\.lernpilot-installed (
  echo Installiere Abhaengigkeiten ...
  call npm ci || (pause & exit /b 1)
  echo ok> node_modules\.lernpilot-installed
)
if not exist dist\index.html (
  echo Baue Web-App ...
  call npm run build || (pause & exit /b 1)
)
echo Tagstep startet auf http://localhost:8430
node "%~dp0server\main.ts"
rem the autostart window is minimised: show why the server did not start (written by server\main.ts)
if errorlevel 1 if exist "%~dp0start-fehler.txt" powershell -NoProfile -Command "Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show([IO.File]::ReadAllText($env:LP_FEHLER), 'Tagstep', 'OK', 'Warning')"
pause
