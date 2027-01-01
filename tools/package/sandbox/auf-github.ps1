# Runs a test made for Windows Sandbox (this folder) on a throwaway runner of GitHub, with the folders the sandbox would
# map. The test itself is not changed. What differs: Windows Server instead of the sandbox, and instead of no network at
# all the firewall lets out only the programs that were already connected (the runner's own).
#   auf-github.ps1 -Test installation -Old <setup of the version before> -New <new setup> -From <folder with both>
# Started by tools/steuerung/workflows; results in C:\out (ADR 0023, ADR 0024).
param([Parameter(Mandatory)][ValidateSet('installation', 'fenster', 'versionswechsel', 'signiert')][string]$Test,
  [Parameter(Mandatory)][string]$Old, [Parameter(Mandatory)][string]$New, [Parameter(Mandatory)][string]$From,
  # only for -Test signiert: what test-kanalwechsel.ps1 expects of the new package
  [string]$Quelle = 'byorri/tagstep', [string]$Schluessel = 'd177a970641b88ec', [switch]$OhneSuche)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Nur auf einem Wegwerf-Rechner von GitHub: installiert und löscht Tagstep.' }
New-Item -ItemType Directory -Force C:\pkg, C:\out | Out-Null
Copy-Item $PSScriptRoot C:\test -Recurse
Copy-Item "$From\$Old", "$From\$New" C:\pkg

# both program folders next to each other, as the setups install them, for e2e/versionswechsel.mjs
if ($Test -eq 'versionswechsel') {
  $prog = "$env:LOCALAPPDATA\Programs\LernPilot"
  foreach ($s in @(@($Old, 'C:\alt'), @($New, 'C:\neu'))) {
    $p = Start-Process "C:\pkg\$($s[0])" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/TASKS=' -Wait -PassThru
    if ($p.ExitCode) { throw "$($s[0]): Exit $($p.ExitCode)" }
    Copy-Item $prog $s[1] -Recurse
  }
  Set-Location "$PSScriptRoot\..\..\.."
  & cmd /c "node e2e\versionswechsel.mjs C:\alt C:\neu > C:\out\versionswechsel.txt 2>&1"
  $code = $LASTEXITCODE
  Get-Content C:\out\versionswechsel.txt -Encoding UTF8
  exit $code
}

# the update from the published version before with the signed files, as the app does it; this test has network
if ($Test -eq 'signiert') {
  Copy-Item "$From\manifest-*" C:\pkg
  $search = if ($OhneSuche) { '-OhneSuche' } else { '' }
  $call = "C:\test\test-kanalwechsel.ps1 -Old $Old -New $New -Manifest . -Quelle $Quelle -Schluessel $Schluessel $search"
  $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "function global:Stop-Computer { [Environment]::Exit(0) }; & $call" -PassThru
  if (-not $p.WaitForExit(20 * 60000)) { $p.Kill(); 'nach 20 Minuten nicht fertig' }
  Get-Content C:\out\ergebnis.txt -Encoding UTF8
  if ((Get-Content C:\out\ergebnis.txt -Raw -Encoding UTF8).Trim() -notmatch 'FERTIG, Fehler: 0$') { exit 1 }
  exit 0
}

$links = Get-NetTCPConnection -State Established | Where-Object { $_.RemoteAddress -notin '127.0.0.1', '::1' }
foreach ($p in Get-Process | Where-Object { $_.Path -and ($_.Id -in $links.OwningProcess -or $_.ProcessName -like 'Runner.*') }) {
  $rule = @{ DisplayName = "Runner $($p.Id)"; Direction = 'Outbound'; Action = 'Allow'; ErrorAction = 'Stop' }
  try {
    New-NetFirewallRule @rule -Program $p.Path | Out-Null
    "darf ins Netz: $($p.Path)"
  } catch {
    # a program Windows takes no rule for: only to where it is connected already
    $to = @(($links | Where-Object { $_.OwningProcess -eq $p.Id }).RemoteAddress | Sort-Object -Unique)
    if ($to) { New-NetFirewallRule @rule -RemoteAddress $to | Out-Null }
    "darf nur zu $($to.Count) Adressen: $($p.Path)"
  }
}
Set-NetFirewallProfile -All -Enabled True -DefaultOutboundAction Block
try {
  foreach ($to in @(@('github.com', 443), @('api.github.com', 443), @('1.1.1.1', 443))) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $open = $c.ConnectAsync($to[0], $to[1]).Wait(5000) } catch { $open = $false }
    $c.Dispose()
    if ($open) { throw "$($to[0]) ist erreichbar, der Test wäre nicht offline" }
  }
  'offline: github.com, api.github.com und 1.1.1.1 nicht erreichbar'
  # like on a fresh PC: no Node, Git or npm in the path
  $path = $env:PATH
  $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\Wbem;$env:SystemRoot\System32\WindowsPowerShell\v1.0"
  $call = if ($Test -eq 'fenster') { "C:\test\test-fenster.ps1 -New $New" } else { "C:\test\test-install.ps1 -Old $Old -New $New" }
  # the scripts shut the sandbox down at the end; here only their process ends
  $p = Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "function global:Stop-Computer { [Environment]::Exit(0) }; & $call" -PassThru
  if (-not $p.WaitForExit(20 * 60000)) { $p.Kill(); 'nach 20 Minuten nicht fertig' }
  $env:PATH = $path
} finally {
  Set-NetFirewallProfile -All -DefaultOutboundAction Allow
}
Get-Content C:\out\ergebnis.txt -Encoding UTF8
if ((Get-Content C:\out\ergebnis.txt -Raw -Encoding UTF8).Trim() -notmatch 'FERTIG, Fehler: 0$') { exit 1 }
