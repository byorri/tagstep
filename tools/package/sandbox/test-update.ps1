# Runs inside Windows Sandbox (fresh Windows, no network): the update function of the Windows app with the isolated
# test versions from tools/package/sandbox/update-testpakete.mjs. 0.7.0-beta.3 as published (the last one named
# LernPilot), then 0.7.0-beta.6 (Tagstep) by hand; in the app: manipulated files refused, a setup Windows will not
# start, --beenden installs nothing, the full update to beta.7 (from there without a GitHub sign-in), the backup of
# before restored, back to beta.6 and forward again, a setup killed half-way, beta.8 and the way back to beta.7.
# C:\pkg = test packages (read-only), C:\out = results. Started by: node tools/package/sandbox/run.mjs --update
. "$PSScriptRoot\hilfen.ps1"
function Save-Logs {
  Copy-Item "$data\logs\server.log", "$data\logs\update-*.log", "$data\updates\status.json", "$data\updates\setup-fehler.txt" $out -ErrorAction SilentlyContinue
}
trap { Write-Log ("ABBRUCH Zeile {0}: {1}" -f $_.InvocationInfo.ScriptLineNumber, $_.Exception.Message); Save-Screen 'abbruch'; Save-Logs; Stop-Computer -Force }

$text = 'Update-Test: Eintrag mit Bild'
function Get-Status { Invoke-Api GET '/api/updates' $null }
function Get-Code([scriptblock]$call) {
  try { & $call | Out-Null; return 200 } catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode } else { throw } }
}
function Send-Manifest([string]$dir) {
  $m = [System.IO.File]::ReadAllText("C:\pkg\$dir\manifest-beta.json", [System.Text.Encoding]::UTF8)
  $s = [System.IO.File]::ReadAllText("C:\pkg\$dir\manifest-beta.json.sig")
  Invoke-Api POST '/api/updates/manifest' @{ manifest = $m; signature = $s }
}
function Send-Setup([string]$path) {
  $p = Get-Port
  # -InFile opens the file for writing too, which the read-only C:\pkg refuses
  Invoke-RestMethod -Uri "http://127.0.0.1:$p/api/updates/setup" -Method PUT -Body ([System.IO.File]::ReadAllBytes($path)) -ContentType 'application/vnd.microsoft.portable-executable' -WebSession $script:ws -Headers @{ Origin = "http://127.0.0.1:$p" } -UseBasicParsing
}
# after an install request: the server goes away and a server comes back (the same version or the new one)
# (by the clock: a refused connection to 127.0.0.1 takes about 2 s on Windows)
function Wait-Result([datetime]$since, [int]$seconds = 300, [string]$name = 'warten') {
  $until = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $until) {
    Start-Sleep -Seconds 1
    try { $s = Get-Status } catch { try { Login } catch { Start-Sleep -Milliseconds 0 }; continue }
    if ($s.result -and ([datetime]$s.result.at) -gt $since) { return $s }
  }
  # what is left: processes, the starter's lines, a dialog on the screen; then the app again, so the rest can run
  Save-Screen "kein-ergebnis-$name"
  Write-Log ("        kein Ergebnis nach {0} s; Prozesse: {1}" -f $seconds, ((Get-Process | Where-Object { $_.ProcessName -match 'LernPilot|Tagstep|node|is-' } | ForEach-Object { $_.ProcessName }) -join ', '))
  if (Test-Path "$data\updates\setup-fehler.txt") { Write-Log ("        setup-fehler.txt: {0}" -f (Get-Content "$data\updates\setup-fehler.txt" -Raw)) }
  Get-Content "$data\logs\server.log" -Tail 12 -ErrorAction SilentlyContinue | ForEach-Object { Write-Log "        log: $_" }
  Save-Logs
  Get-Process LernPilot, node -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  if (Test-Path $exe) { Start-Process -FilePath $exe -ArgumentList '--hintergrund'; Wait-Health | Out-Null; try { Login } catch { Start-Sleep -Milliseconds 0 } }
  return $null
}
function Get-Version { (Invoke-RestMethod -Uri "http://127.0.0.1:$(Get-Port)/api/health" -UseBasicParsing -TimeoutSec 5).version }

Set-Content -Path $log -Value "Tagstep Update-Test $(Get-Date -Format 'yyyy-MM-dd HH:mm')" -Encoding UTF8
foreach ($f in Get-ChildItem C:\pkg -Recurse -Filter '*.exe') { Write-Log ("PAKET {0} SHA256 {1}" -f $f.FullName.Substring(7), (Get-FileHash -Algorithm SHA256 $f.FullName).Hash.ToLower()) }
Write-Log ("Windows {0}, Benutzer {1}" -f [Environment]::OSVersion.Version, $env:USERNAME)
Test-Step 'Kein Netzwerk (offline): GitHub ist nicht erreichbar' { -not (Test-Connection 1.1.1.1 -Count 1 -Quiet -ErrorAction SilentlyContinue) }

# 1 the published beta.3 with an entry and a picture
Test-Step 'Installation 0.7.0-beta.3 (Exit 0)' { (Install 'LernPilot-Setup-0.7.0-beta.3.exe') -eq 0 }
Start-Process -FilePath $exe -ArgumentList '--hintergrund'
Wait-Health | Out-Null
$script:ws = New-Object Microsoft.PowerShell.Commands.WebRequestSession
Invoke-Api POST '/api/setup' @{ password = $password } | Out-Null
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 64, 48
[System.Drawing.Graphics]::FromImage($bmp).Clear([System.Drawing.Color]::SteelBlue)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$png = $ms.ToArray()
$imgSha = ([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($png)) -replace '-', '').ToLower()
$imgName = "$imgSha.png"
$p = Get-Port
Invoke-RestMethod -Uri "http://127.0.0.1:$p/files/$imgName" -Method PUT -Body $png -ContentType 'image/png' -WebSession $script:ws -Headers @{ Origin = "http://127.0.0.1:$p" } -UseBasicParsing | Out-Null
# the entry: a paragraph and the picture (Save-Day of hilfen.ps1 would drop the picture)
function Save-Entry([string]$t) {
  $cur = Invoke-Api GET '/api/days/2026-12-15' $null
  $doc = @(
    @{ id = 'b1'; type = 'paragraph'; props = @{}; content = @(@{ type = 'text'; text = $t; styles = @{} }); children = @() },
    @{ id = 'b2'; type = 'image'; props = @{ url = "/files/$imgName"; name = 'bild.png'; caption = 'Testbild'; showPreview = $true; previewWidth = 320 }; content = @(); children = @() }
  )
  Invoke-Api PUT '/api/days/2026-12-15' @{ format = 4; baseRevision = [long]$cur.revision; doc = $doc; meta = @{} } | Out-Null
}
Save-Entry $text
function Test-Data {
  $day = Invoke-Api GET '/api/days/2026-12-15' $null
  $t = $day.doc[0].content[0].text
  $img = @($day.doc | Where-Object { $_.type -eq 'image' })[0].props.url
  $p = Get-Port
  $tmp = "$env:TEMP\bild-check.png"
  Remove-Item $tmp -ErrorAction SilentlyContinue
  try { Invoke-WebRequest -Uri "http://127.0.0.1:$p/files/$imgName" -WebSession $script:ws -UseBasicParsing -OutFile $tmp } catch { Write-Log "        Bild: $($_.Exception.Message)" }
  $h = if (Test-Path $tmp) { (Get-FileHash -Algorithm SHA256 $tmp).Hash.ToLower() } else { '' }
  $ok = $t -eq $text -and $img -eq "/files/$imgName" -and $h -eq $imgSha
  if (-not $ok) { Write-Log "        Text '$t', Bild im Eintrag '$img', Bild-SHA $h" }
  $ok
}
Test-Step 'beta.3: Eintrag mit Bild gespeichert' { Test-Data }

# 2 by hand to beta.6: LernPilot becomes Tagstep; the new installation has no update information yet
Test-Step 'Update von Hand auf 0.7.0-beta.6 (Exit 0)' { (Install 'Tagstep-Setup-0.7.0-beta.6.exe' 'desktopicon,autostart') -eq 0 }
Start-Process -FilePath $exe -ArgumentList '--hintergrund'
Wait-Health | Out-Null
Login
Test-Step "Nach dem Update von Hand: $(Get-Version), Eintrag und Bild erhalten" { (Get-Version) -eq '0.7.0-beta.6' -and (Test-Data) }
Test-Step 'Aus LernPilot wurde Tagstep: Verknüpfungen mit Autostart, ein Eintrag unter Apps' { (Get-Links Tagstep) -eq 'Startmenü Desktop Autostart' -and (Get-Links LernPilot) -eq '' -and @(Get-AppEntries).Count -eq 1 -and (Get-AppEntries) -eq 'Tagstep' }
Test-Step 'Sicherung vor 0.7.0-beta.6 angelegt' { @(Get-ChildItem "$data\backups\db" -Filter 'lernpilot-*-vor-0.7.0-beta.6.sqlite').Count -eq 1 }
$s = Get-Status
Test-Step 'Update-Bereich: Windows, Installieren erlaubt, noch nichts angeboten' { $s.enabled -and $s.canInstall -and $s.deployment -eq 'windows' -and -not $s.offer }
$s = Invoke-Api POST '/api/updates/check' $null
Test-Step "Suche ohne Netz: verständliche Meldung ($($s.error.message))" { $s.error.kind -eq 'offline' -and -not $s.offer }

# 3 manipulated files are refused
$c = Get-Code { Send-Manifest 'manipuliert' }
Test-Step "Veränderte Update-Information abgelehnt ($c)" { $c -eq 422 -and -not (Get-Status).offer }
$c = Get-Code { Send-Manifest 'fremd' }
Test-Step "Fremder Schlüssel abgelehnt ($c)" { $c -eq 422 -and -not (Get-Status).offer }
$c = Get-Code { Send-Manifest 'alt' }
Test-Step "Ältere Version abgelehnt ($c)" { $c -eq 422 -and -not (Get-Status).offer }

# 4 a setup Windows will not start (stands in for Smart App Control): the old version stays and says why
Send-Manifest 'kaputt' | Out-Null
Send-Setup 'C:\pkg\kaputt\Tagstep-Setup-0.7.0-beta.7.exe' | Out-Null
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'neu' } | Out-Null
# Windows answers this file (no program at all) with a message box and waits; a user clicks OK, so does the test
$box = $null
for ($i = 0; $i -lt 60 -and -not $box; $i++) {
  Start-Sleep -Seconds 1
  foreach ($h in [Dlg]::All()) { if ([Dlg]::Static($h) -match 'Tagstep-Setup-0\.7\.0-beta\.7') { $box = $h } }
}
if ($box) {
  Write-Log ("        Windows-Meldung: {0}" -f ([Dlg]::Title($box)))
  Save-Screen '04-windows-meldung'
  [Dlg]::Click($box, 0)
  Start-Sleep -Seconds 3
  if ([Dlg]::Visible($box)) { (New-Object -ComObject WScript.Shell).AppActivate([Dlg]::Title($box)) | Out-Null; Start-Sleep -Milliseconds 500; (New-Object -ComObject WScript.Shell).SendKeys('{ENTER}') }
}
$s = Wait-Result $since 300 'kaputt'
Write-Log ("        Meldung: {0}" -f $s.result.message)
Test-Step 'Setup von Windows nicht gestartet: alte Version läuft wieder, Grund wird gemeldet' { $s -and -not $s.result.ok -and $s.result.message -like '*Windows hat das Setup nicht gestartet*' -and (Get-Version) -eq '0.7.0-beta.6' }
Test-Step 'Danach: Eintrag und Bild erhalten, Sicherung vor dem Update geprüft vorhanden' { (Test-Data) -and (Test-Path "$data\backups\db\$($s.result.backup)") }

# 5 the real beta.7: a changed setup is refused, an older release after it too; --beenden installs nothing
Send-Manifest 'beta7' | Out-Null
$c = Get-Code { Send-Setup 'C:\pkg\manipuliert\Tagstep-Setup-0.7.0-beta.7.exe' }
$s = Get-Status
$bad = (Get-FileHash -Algorithm SHA256 'C:\pkg\manipuliert\Tagstep-Setup-0.7.0-beta.7.exe').Hash
$kept = "$data\updates\Tagstep-Setup-0.7.0-beta.7.exe" # the refused one from step 4 may still lie there
Test-Step "Verändertes Setup abgelehnt ($c), nichts übernommen" { $c -eq 422 -and $s.offer.version -eq '0.7.0-beta.7' -and -not $s.offer.downloaded -and -not ((Test-Path $kept) -and (Get-FileHash -Algorithm SHA256 $kept).Hash -eq $bad) }
$c = Get-Code { Invoke-Api POST '/api/updates/install' @{ target = 'neu' } }
Test-Step "Installieren ohne geprüftes Setup abgelehnt ($c)" { $c -eq 422 -and (Get-Version) -eq '0.7.0-beta.6' }
$c = Get-Code { Send-Manifest 'kaputt' }
Test-Step "Ältere Freigabe nach neuerer abgelehnt ($c)" { $c -eq 422 -and (Get-Status).offer.version -eq '0.7.0-beta.7' }
Send-Setup 'C:\pkg\Tagstep-Setup-0.7.0-beta.7.exe' | Out-Null
Start-Process -FilePath $exe -ArgumentList '--beenden' -Wait
Test-Step 'LernPilot.exe --beenden (so beendet das Setup die App) installiert nichts' { (Wait-Gone node) -and (Wait-Gone LernPilot) -and -not (Get-Process | Where-Object { $_.ProcessName -like '*-Setup-0*' }) }
Start-Process -FilePath $exe -ArgumentList '--hintergrund'
Wait-Health | Out-Null
Login
$s = Get-Status
Test-Step "Nach Neustart: weiter $(Get-Version), Update geladen und angeboten" { (Get-Version) -eq '0.7.0-beta.6' -and $s.offer.downloaded -and -not $s.install }

# 6 the full update to beta.7 from the app
Save-Entry "$text (vor beta.7)"
Save-Entry $text
& "$prog\runtime\node.exe" C:\test\zugang.mjs $prog $data
$connected = $LASTEXITCODE -eq 0
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'neu' } | Out-Null
$s = Wait-Result $since 300 'beta7'
Save-Screen '10-nach-update-beta7'
Test-Step "Update in der App auf 0.7.0-beta.7: startet von selbst neu ($(Get-Version)), Ergebnis gemeldet" { $s -and $s.result.ok -and $s.result.from -eq '0.7.0-beta.6' -and $s.result.to -eq '0.7.0-beta.7' -and (Get-Version) -eq '0.7.0-beta.7' }
Test-Step 'Nach dem Update: Eintrag, Bild und Passwort erhalten' { Test-Data }
Test-Step 'Nach dem Update: Verknüpfungen samt Autostart wie vorher, ein Eintrag unter Apps' { (Get-Links Tagstep) -eq 'Startmenü Desktop Autostart' -and (Get-Links LernPilot) -eq '' -and @(Get-AppEntries).Count -eq 1 -and (Get-AppEntries) -eq 'Tagstep' }
Test-Step 'Zwei Sicherungen: vor dem Installieren (geprüft) und beim ersten Start' { (Test-Path "$data\backups\db\$($s.result.backup)") -and @(Get-ChildItem "$data\backups\db" -Filter 'lernpilot-*-vor-0.7.0-beta.7.sqlite').Count -eq 1 }
Test-Step "Rückweg: ehrlich nicht möglich, weil das beta.6-Setup nie geladen wurde ($($s.rollback.reason))" { $s.rollback.version -eq '0.7.0-beta.6' -and -not $s.rollback.possible }
$u = Invoke-Api POST '/api/updates/check' $null
Test-Step "Kein GitHub-Zugang mehr: Datei gelöscht, keine Anmeldung angeboten (Suche: $($u.error.kind))" { $connected -and -not (Test-Path "$data\updates\github-anmeldung.json*") -and -not $u.login.offered -and -not $u.login.connected -and $u.error.kind -eq 'offline' }
Save-Entry "$text (nach dem Update geändert)"
$plan = Invoke-Api POST '/api/restore/check' @{ name = $s.result.backup }
Invoke-Api POST '/api/restore/apply' @{ id = $plan.id; password = $password } | Out-Null
Login
Test-Step 'Sicherung von vor dem Update in der App wiederhergestellt: Eintrag, Bild und Passwort wie vorher' { Test-Data }
Test-Step 'Setup-Protokoll im Protokollordner' { @(Get-ChildItem "$data\logs" -Filter 'update-*.log').Count -ge 1 }

# 6b back to beta.6 in the app: its setup lies there as if GitHub had delivered it (offline here)
Start-Process -FilePath $exe -ArgumentList '--beenden' -Wait
Wait-Gone node | Out-Null
Copy-Item 'C:\pkg\Tagstep-Setup-0.7.0-beta.6.exe' "$data\updates\"
& "$prog\runtime\node.exe" -e "const f=require('node:fs');const [s,d]=process.argv.slice(1);const j=JSON.parse(f.readFileSync(s,'utf8'));j.setups.push({manifest:f.readFileSync(d+'/manifest-beta.json').toString('base64'),signature:f.readFileSync(d+'/manifest-beta.json.sig','utf8')});f.writeFileSync(s,JSON.stringify(j))" "$data\updates\status.json" 'C:\pkg\beta6'
Start-Process -FilePath $exe -ArgumentList '--hintergrund'
Wait-Health | Out-Null
Login
$s = Get-Status
Test-Step "Rückweg zu 0.7.0-beta.6 angeboten ($($s.rollback.reason))" { $s.rollback.version -eq '0.7.0-beta.6' -and $s.rollback.possible }
Save-Entry "$text (in beta.7 geschrieben)"
Save-Entry $text
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'vorher' } | Out-Null
$s = Wait-Result $since 300 'rueckweg-beta6'
Test-Step "Zurück auf 0.7.0-beta.6 aus der App ($(Get-Version))" { $s -and $s.result.ok -and $s.result.target -eq 'vorher' -and (Get-Version) -eq '0.7.0-beta.6' }
Test-Step 'Nach dem Rückweg: Eintrag, Bild, Passwort erhalten; Verknüpfungen wie vorher' { (Test-Data) -and (Get-Links Tagstep) -eq 'Startmenü Desktop Autostart' -and (Get-Links LernPilot) -eq '' }
Send-Manifest 'beta7' | Out-Null
Send-Setup 'C:\pkg\Tagstep-Setup-0.7.0-beta.7.exe' | Out-Null
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'neu' } | Out-Null
$s = Wait-Result $since 300 'wieder-beta7'
Test-Step "Wieder auf 0.7.0-beta.7 ($(Get-Version)): Daten und Verknüpfungen da" { $s -and $s.result.ok -and (Get-Version) -eq '0.7.0-beta.7' -and (Test-Data) -and (Get-Links Tagstep) -eq 'Startmenü Desktop Autostart' -and (Get-Links LernPilot) -eq '' }

# 7 a setup killed half-way: no data lost, the next start says so, the same setup finishes the job
Send-Manifest 'beta8' | Out-Null
Send-Setup 'C:\pkg\Tagstep-Setup-0.7.0-beta.8.exe' | Out-Null
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'neu' } | Out-Null
$killed = $false
for ($i = 0; $i -lt 120 -and -not $killed; $i++) {
  $setup = Get-Process | Where-Object { $_.ProcessName -like '*-Setup-0*' -or ($_.Path -and $_.Path -like "$env:TEMP\is-*") }
  if ($setup -and -not (Get-Process node -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 1500; $setup | Stop-Process -Force; $killed = $true }
  Start-Sleep -Milliseconds 250
}
Start-Sleep -Seconds 3
Test-Step 'Setup mittendrin abgebrochen (Prozess beendet)' { $killed }
Test-Step 'Nach dem Abbruch: Datenordner unberührt' { (Test-Path "$data\lernpilot.db") -and (Test-Path "$data\config.json") }
$started = $false
if (Test-Path $exe) {
  Start-Process -FilePath $exe -ArgumentList '--hintergrund'
  $started = $null -ne (Wait-Health 60)
}
Write-Log ("        Programm nach Abbruch: {0}" -f $(if ($started) { "startet ($(Get-Version))" } else { 'startet nicht' }))
if ($started) {
  $s = Wait-Result $since 30 'nach-abbruch'
  Login
  Test-Step "Nach Abbruch: Hinweis „nicht abgeschlossen“ oder fertig, Eintrag und Bild da ($($s.result.message))" { $s -and (Test-Data) }
  Start-Process -FilePath $exe -ArgumentList '--beenden' -Wait
  Wait-Gone node | Out-Null
}
# the way out the guide describes: run the setup that is still in the updates folder
Get-Process LernPilot -ErrorAction SilentlyContinue | Stop-Process -Force
Test-Step 'Das geladene Setup liegt noch im Update-Ordner' { Test-Path "$data\updates\Tagstep-Setup-0.7.0-beta.8.exe" }
Test-Step 'Dieses Setup von Hand: Exit 0' { $r = Start-Process -FilePath "$data\updates\Tagstep-Setup-0.7.0-beta.8.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$out\setup-nach-abbruch.log" -Wait -PassThru; $r.ExitCode -eq 0 }
Start-Process -FilePath $exe -ArgumentList '--hintergrund'
Wait-Health | Out-Null
Login
$s = Get-Status
Test-Step "Danach: $(Get-Version), Eintrag und Bild erhalten" { (Get-Version) -eq '0.7.0-beta.8' -and (Test-Data) }

# 8 the way back to beta.7 (its setup was kept), from the app
Test-Step "Rückweg zu 0.7.0-beta.7 angeboten ($($s.rollback.reason))" { $s.rollback.version -eq '0.7.0-beta.7' -and $s.rollback.possible }
$since = Get-Date
Invoke-Api POST '/api/updates/install' @{ target = 'vorher' } | Out-Null
$s = Wait-Result $since 300 'rueckweg'
Test-Step "Zurück auf 0.7.0-beta.7 aus der App ($(Get-Version))" { $s -and $s.result.ok -and $s.result.target -eq 'vorher' -and (Get-Version) -eq '0.7.0-beta.7' }
Test-Step 'Nach dem Rückweg: Eintrag und Bild erhalten' { Test-Data }

# 9 nothing secret in the status file, and the access that step 6 deleted did not come back
Test-Step 'Kein Zugang gespeichert, Statusdatei ohne Token' { -not (Test-Path "$data\updates\github-anmeldung.json") -and -not (Select-String -Path "$data\updates\status.json" -Pattern 'token' -Quiet) }

Start-Process -FilePath $exe -ArgumentList '--beenden' -Wait
Save-Logs  # the starter's lines are in server.log, marked [Starter]
Get-ChildItem "$data\backups\db" | Select-Object Name, Length | Out-File "$out\sicherungen.txt" -Encoding UTF8
Write-Log "FERTIG, Fehler: $script:fails"
Stop-Computer -Force
