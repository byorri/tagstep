@echo off
rem Tagstep: neues Passwort festlegen, wenn das alte vergessen ist (Windows). Der Server darf dabei laufen.
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 24 fehlt. Bitte von https://nodejs.org installieren. & pause & exit /b 1)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if %NODEMAJOR% LSS 24 (echo Node.js 24 oder neuer wird benoetigt. & pause & exit /b 1)
node scripts\passwort.ts
pause
