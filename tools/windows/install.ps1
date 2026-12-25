# Tagstep installieren (ohne Administratorrechte). Aufruf über install-lernpilot.cmd
#   -Tailscale   zusätzlich https://<pc>.ts.net:8443 im eigenen Tailnet freigeben (Port 443 bleibt unberührt)
#   -NoAutostart keine Verknüpfung im Autostart-Ordner
#   -NoStart     Tagstep nach der Installation nicht starten
param(
  [switch]$Tailscale,
  [switch]$NoAutostart,
  [switch]$NoStart,
  [string]$StartupDir = [Environment]::GetFolderPath('Startup'),
  [string]$DesktopDir = [Environment]::GetFolderPath('Desktop')
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $root

function Invoke-Step([string]$Name, [scriptblock]$Body) {
  Write-Host "-> $Name"
  & $Body
}

try {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js 24 fehlt (https://nodejs.org).' }
  if ([int]((node --version).TrimStart('v').Split('.')[0]) -lt 24) { throw 'Node.js 24 oder neuer wird benötigt.' }
  # a git worktree is a development copy (.git is a file there): it must never become the installation
  if (Test-Path (Join-Path $root '.git') -PathType Leaf) { throw 'Dies ist ein Entwicklungs-Worktree. Installiert wird nur im Produktivordner.' }

  Invoke-Step 'Laufenden Tagstep beenden (falls vorhanden)' {
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -like "*$root\server\main.ts*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  }
  Invoke-Step 'Abhängigkeiten installieren' {
    Remove-Item 'node_modules\.lernpilot-installed' -ErrorAction SilentlyContinue
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci fehlgeschlagen' }
    Set-Content 'node_modules\.lernpilot-installed' 'ok'
  }
  Invoke-Step 'Web-App bauen' {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Build fehlgeschlagen' }
  }
  Invoke-Step 'Diesen Ordner als Produktivinstallation markieren (Standard-Datenordner, Port 8430)' {
    Set-Content '.lernpilot-production' 'Von install.ps1 angelegt. Nur dieser Ordner nutzt %LOCALAPPDATA%\LernPilot und Port 8430.'
  }
  if (-not $NoAutostart) {
    Invoke-Step 'Autostart bei der Windows-Anmeldung einrichten' {
      $shell = New-Object -ComObject WScript.Shell
      $lnk = $shell.CreateShortcut((Join-Path $StartupDir 'LernPilot-Server.lnk'))
      # own console host: in Windows Terminal an update of the Terminal app closes the window and ends the server
      $lnk.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
      $lnk.Arguments = "cmd.exe /c `"$(Join-Path $root 'start-lernpilot.cmd')`""
      $lnk.WorkingDirectory = $root
      $lnk.WindowStyle = 7 # minimiert
      $lnk.Description = 'Startet den Tagstep-Server'
      $lnk.Save()
    }
  }
  Invoke-Step 'Desktop-Verknüpfung anlegen' {
    # the name before 0.7.0-beta.4; an icon file with a new path, because Windows remembers icons by path
    Remove-Item (Join-Path $DesktopDir 'LernPilot.url') -ErrorAction SilentlyContinue
    Set-Content -Path (Join-Path $DesktopDir 'Tagstep.url') -Encoding ASCII -Value "[InternetShortcut]`r`nURL=http://localhost:8430/`r`nIconFile=$(Join-Path $root 'tools\package\launcher\tagstep.ico')`r`nIconIndex=0`r`n"
  }
  if ($Tailscale) {
    Invoke-Step 'Tailscale: https://<pc>.ts.net:8443 nur im eigenen Tailnet freigeben' {
      $ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
      if (-not $ts) { $ts = 'C:\Program Files\Tailscale\tailscale.exe' }
      & $ts serve --bg --https=8443 http://127.0.0.1:8430
      if ($LASTEXITCODE -ne 0) { throw 'tailscale serve fehlgeschlagen' }
      & $ts serve status
    }
  }
  if (-not $NoStart) {
    Invoke-Step 'Tagstep starten' { Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\conhost.exe') -ArgumentList "cmd.exe /c `"$(Join-Path $root 'start-lernpilot.cmd')`"" -WorkingDirectory $root -WindowStyle Minimized }
  }
  Write-Host "`nAm Server-PC http://localhost:8430 öffnen und beim ersten Mal das Passwort festlegen."
  if ($Tailscale) { Write-Host 'Danach auf Laptop und iPhone (mit Tailscale verbunden): https://<pc-name>.<tailnet>.ts.net:8443' }
  Write-Host "`nInstallation abgeschlossen." -ForegroundColor Green
} catch {
  Write-Host "`nInstallation abgebrochen: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
