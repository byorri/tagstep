@echo off
rem Tagstep installieren (ohne Administratorrechte). Optionen: -Tailscale -NoAutostart -NoStart
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows\install.ps1" %*
pause
