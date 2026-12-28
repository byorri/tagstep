# What the Windows app does with Windows, on a real desktop: password reset (ADR 0018), start with Windows (ADR 0019)
# and links in the default browser (ADR 0020), which opens a page of this script for it. The starter is compiled like in build.mjs and runs with a name, data folder, port and app id of its own, so an
# installed Tagstep and its shortcuts are not touched. The window is filled in
# through window messages and the console through its input buffer: no key goes to another window, and the pictures show
# only the window itself. Needs Node.js 24 and a built web app (npm ci, npm run build).
#
#   powershell -ExecutionPolicy Bypass -File tests\windows\windows-app.ps1 [-Out <folder>] [-Stay] [-SecondAccount]
#
# -Stay opens the app afterwards with the invented day of e2e/seed.ts and one with links, for trying it out by hand, and
# waits for Enter, also when a check has failed. It notes which program is in front or blinks in the taskbar: only
# browsers by name.
# -SecondAccount also tries it from another Windows account. It creates that account and removes it again, which needs
# administrator rights: only for a throwaway machine (CI).
param([string]$Out = "$PSScriptRoot\..\..\test-results\windows", [switch]$Stay, [switch]$SecondAccount)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
New-Item -ItemType Directory -Force $Out | Out-Null
$Out = (Resolve-Path $Out).Path
Start-Transcript "$Out\ergebnis.txt" -Force | Out-Null
$id = 'TagstepPruefung-' + [Guid]::NewGuid().ToString('N').Substring(0, 8)
$temp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$work = Join-Path $temp $id
$stage = Join-Path $work 'Tagstep'
$data = Join-Path $env:LOCALAPPDATA $id
$exe = Join-Path $stage 'LernPilot.exe'
$node = Join-Path $stage 'runtime\node.exe'
$script = Join-Path $stage 'app\scripts\passwort.ts'
$old = 'erstes-Passwort-123'
$new = "Gr$([char]0xFC)$([char]0xDF)e $([char]0x43F)$([char]0x430)$([char]0x440)$([char]0x43E)$([char]0x43B)$([char]0x44C) $([char]::ConvertFromUtf32(0x1F511)) 456"
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) "$id.lnk"
$switches = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder'
$fails = 0

function Test-Step([string]$name, [scriptblock]$test) {
  try {
    $r = & $test
    if ($r) { Write-Host "OK      $name" } else { $script:fails++; Write-Host "FEHLER  $name" }
  } catch { $script:fails++; Write-Host "FEHLER  $name : $($_.Exception.Message)" }
}
function Wait-For([scriptblock]$test, [int]$seconds = 20) {
  $end = (Get-Date).AddSeconds($seconds)
  do {
    $r = & $test
    if ($r) { return $r }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $end)
  $null
}
# ---- requests as the page in the browser sends them ----
function Get-Port { if (Test-Path "$data\config.json") { [int](Get-Content "$data\config.json" -Raw | ConvertFrom-Json).port } else { 0 } }
function Invoke-Api([string]$method, [string]$path, $body, $web) {
  $port = Get-Port
  $p = @{ Uri = "http://localhost:$port$path"; Method = $method; UseBasicParsing = $true; Headers = @{ Origin = "http://localhost:$port" } }
  # without a body PowerShell 5.1 would send a form, which the server does not take
  if ($null -eq $body -and $method -ne 'GET') { $body = @{} }
  if ($null -ne $body) {
    $p.Body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $body -Depth 20 -Compress))
    $p.ContentType = 'application/json; charset=utf-8'
  }
  if ($web) { $p.WebSession = $web }
  try {
    $r = Invoke-WebRequest @p
    [pscustomobject]@{ status = [int]$r.StatusCode; json = ($r.Content | ConvertFrom-Json) }
  } catch [System.Net.WebException] {
    [pscustomobject]@{ status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }; json = $null }
  }
}
function Get-LoginStatus([string]$password, $web) { (Invoke-Api POST '/api/login' @{ password = $password } $web).status }
function Start-App([string]$shortcut) {
  if ($shortcut) {
    Start-Process $shortcut
    $script:app = Wait-For { Get-Process LernPilot -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Select-Object -First 1 }
    if (-not $app) { throw 'Die Verknüpfung startet nichts.' }
  } else { $script:app = Start-Process $exe '--hintergrund' -PassThru }
  if (-not (Wait-For { (Get-Port) -gt 0 -and (Invoke-Api GET '/api/health').status -eq 200 } 60)) { throw 'Der Server meldet sich nicht.' }
}
function Stop-App {
  $p = Start-Process $exe '--beenden' -PassThru -Wait
  $p.ExitCode -eq 0 -and $app.WaitForExit(30000)
}

# ---- start with Windows: what the app says, and the switch Windows itself has for it (Settings > Apps > Startup) ----
function Get-Autostart { (Invoke-Api GET '/api/autostart' $null $web).json.state }
function Set-Autostart([bool]$on) { (Invoke-Api PUT '/api/autostart' @{ on = $on } $web).json.state }
function Get-Shortcut { (New-Object -ComObject WScript.Shell).CreateShortcut($startup) }
function Set-WindowsSwitch([byte]$first) {
  if (-not (Test-Path $switches)) { New-Item $switches -Force | Out-Null }
  New-ItemProperty $switches "$id.lnk" -PropertyType Binary -Value ([byte[]](@($first) + @(0) * 11)) -Force | Out-Null
}
function Get-WindowsSwitch {
  $v = (Get-ItemProperty $switches -ErrorAction SilentlyContinue)."$id.lnk"
  if ($v) { [BitConverter]::ToString($v) } else { 'nicht gesetzt' }
}

# ---- the window ----
# Window messages instead of UI Automation, which found the window from Windows PowerShell 5.1, but none of its controls.
Add-Type -IgnoreWarnings -ReferencedAssemblies System.Drawing, System.Windows.Forms -TypeDefinition @'
using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Text;
public static class Fenster {
  delegate bool Visit(IntPtr window, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Visit f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, StringBuilder l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, string l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern int GetAwarenessFromDpiAwarenessContext(IntPtr context);
  static string Kind(IntPtr window) { var s = new StringBuilder(256); GetClassName(window, s, s.Capacity); return s.ToString().ToUpperInvariant(); }
  public static string Text(IntPtr window) { var s = new StringBuilder(1024); SendMessage(window, 0x000D, (IntPtr)s.Capacity, s); return s.ToString(); } // WM_GETTEXT
  public static IntPtr[] Dialogs(int process, string title) {
    var all = new List<IntPtr>();
    EnumWindows((w, l) => { uint p; GetWindowThreadProcessId(w, out p); if (p == process && IsWindowVisible(w) && Text(w) == title) all.Add(w); return true; }, IntPtr.Zero);
    return all.ToArray();
  }
  // kind: EDIT, BUTTON or STATIC, a part of the class name of a WinForms control
  public static IntPtr[] Parts(IntPtr dialog, string kind) {
    var all = new List<IntPtr>();
    EnumChildWindows(dialog, (w, l) => { if (IsWindowVisible(w) && Kind(w).Contains("." + kind + ".")) all.Add(w); return true; }, IntPtr.Zero);
    return all.ToArray();
  }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int AssocQueryString(uint flags, uint what, string scheme, string verb, StringBuilder text, ref uint size);
  public static int Front() { uint p; GetWindowThreadProcessId(GetForegroundWindow(), out p); return (int)p; }
  public static string DefaultBrowser() { var s = new StringBuilder(1024); uint n = 1024; AssocQueryString(0x1000, 2, "http", "open", s, ref n); return s.ToString(); }
  // Windows tells this window which button blinks in the taskbar
  class Listener : System.Windows.Forms.NativeWindow {
    readonly uint shell = RegisterWindowMessage("SHELLHOOK");
    public Listener() { CreateHandle(new System.Windows.Forms.CreateParams()); RegisterShellHookWindow(Handle); }
    protected override void WndProc(ref System.Windows.Forms.Message m) {
      if (m.Msg == shell && ((int)m.WParam & 0xFFFF) == 0x8006) { uint p; GetWindowThreadProcessId(m.LParam, out p); Blinks.Add((int)p); } // HSHELL_FLASH
      base.WndProc(ref m);
    }
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterWindowMessage(string name);
  [DllImport("user32.dll")] static extern bool RegisterShellHookWindow(IntPtr window);
  static readonly HashSet<int> Blinks = new HashSet<int>();
  static Listener listener;
  public static int[] Blinking() {
    if (listener == null) listener = new Listener();
    System.Windows.Forms.Application.DoEvents();
    var all = new List<int>(Blinks).ToArray(); Blinks.Clear(); return all;
  }
  public static bool Sharp(IntPtr window) { return GetAwarenessFromDpiAwarenessContext(GetWindowDpiAwarenessContext(window)) > 0; } // not enlarged by Windows
  public static bool Hidden(IntPtr edit) { return (GetWindowLong(edit, -16) & 0x20) != 0; } // ES_PASSWORD
  public static void Fill(IntPtr edit, string text) { SendMessage(edit, 0x000C, IntPtr.Zero, text); } // WM_SETTEXT
  public static void Click(IntPtr button) { PostMessage(button, 0x00F5, IntPtr.Zero, IntPtr.Zero); } // BM_CLICK
  // the window draws itself, so nothing else of the screen gets into the picture, whatever the scaling
  public static void Save(IntPtr window, string file) {
    IntPtr before = SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(window));
    try {
      Rect r; GetWindowRect(window, out r);
      using (var picture = new Bitmap(r.right - r.left, r.bottom - r.top)) {
        using (var g = Graphics.FromImage(picture)) { IntPtr dc = g.GetHdc(); PrintWindow(window, dc, 2); g.ReleaseHdc(dc); }
        picture.Save(file, System.Drawing.Imaging.ImageFormat.Png);
      }
    } finally { SetThreadDpiAwarenessContext(before); }
  }
}
'@
# ---- another site, only for this PC: it tells which browser has asked for the page ----
$site = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 0
function Get-Visit {
  while ($site.Pending()) {
    $c = $site.AcceptTcpClient()
    try {
      $c.ReceiveTimeout = 3000 # browsers also connect without asking for anything
      $r = New-Object IO.StreamReader $c.GetStream()
      $request = $r.ReadLine(); $agent = ''
      while ($h = $r.ReadLine()) { if ($h -like 'User-Agent:*') { $agent = $h } }
      $page = [Text.Encoding]::UTF8.GetBytes('<!doctype html><meta charset="utf-8"><title>Prüfseite</title><h1>Hier ist der Link angekommen.</h1><p>Dieser Tab kann zu.</p>')
      $head = [Text.Encoding]::ASCII.GetBytes("HTTP/1.1 200 OK`r`nContent-Type: text/html`r`nContent-Length: $($page.Length)`r`nConnection: close`r`n`r`n")
      $c.GetStream().Write($head, 0, $head.Length); $c.GetStream().Write($page, 0, $page.Length)
      if ($request -like 'GET /pruefung*') { return [pscustomobject]@{ path = $request.Split(' ')[1]; agent = $agent } }
    } catch [IO.IOException] { } finally { $c.Close() }
  }
}
# the program Windows opens http addresses with, and how that browser introduces itself
$browser = [IO.Path]::GetFileNameWithoutExtension([Fenster]::DefaultBrowser())
$agents = @{ msedge = 'Edg/'; firefox = 'Firefox/'; opera = 'OPR/' }
$sign = if ($agents[$browser]) { $agents[$browser] } else { 'Chrome/' }
function Get-ProgramName([int]$process) {
  $p = (Get-Process -Id $process -ErrorAction SilentlyContinue).ProcessName
  if ($p -in $browser, 'msedge') { $p } else { 'anderes Programm' }
}
function Get-Front { Get-ProgramName ([Fenster]::Front()) }

# ---- what is on the screen ----
function Get-Dialogs { , [Fenster]::Dialogs($app.Id, $id) }
function Save-Window([string]$name) {
  try { [Fenster]::Save((Get-Dialogs)[0], "$Out\$name.png") } catch { Write-Host "        kein Bild $name : $($_.Exception.Message)" }
}
function Get-Parts([string]$kind) { foreach ($d in (Get-Dialogs)) { [Fenster]::Parts($d, $kind) } }
function Test-Text([string]$text) {
  if (Wait-For { Get-Parts 'STATIC' | Where-Object { [Fenster]::Text($_).Contains($text) } }) { return $true }
  $seen = foreach ($k in 'STATIC', 'EDIT', 'BUTTON') { "$k $(@(Get-Parts $k | ForEach-Object { [Fenster]::Text($_) }) -join ' / ')" }
  Write-Host "        nicht gefunden: $text. Fenster: $((Get-Dialogs).Count), darin: $($seen -join '; ')"
  $false
}
function Push-Button([string]$name) {
  $b = Wait-For { Get-Parts 'BUTTON' | Where-Object { [Fenster]::Text($_) -eq $name } | Select-Object -First 1 }
  if (-not $b) { throw "Schaltfläche fehlt: $name" }
  [Fenster]::Click($b)
}
function Set-Fields([string[]]$values) {
  $boxes = @(Wait-For { Get-Parts 'EDIT' })
  if ($boxes.Count -ne $values.Count) { throw "$($boxes.Count) Eingabefelder statt $($values.Count)" }
  for ($i = 0; $i -lt $values.Count; $i++) { [Fenster]::Fill($boxes[$i], $values[$i]) }
}

# ---- a console window: waits for a prompt, types one line and hands back what is on the screen ----
$consoleSource = @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Text; using System.Threading;
static class Konsole {
  [StructLayout(LayoutKind.Explicit, Size = 20)] struct Key { [FieldOffset(0)] public ushort type; [FieldOffset(4)] public int down; [FieldOffset(8)] public ushort repeat; [FieldOffset(10)] public ushort key; [FieldOffset(12)] public ushort scan; [FieldOffset(14)] public ushort sign; [FieldOffset(16)] public uint state; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public short width, height, x, y; public ushort attributes; public short left, top, right, bottom, maxWidth, maxHeight; }
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint mode, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteConsoleInputW(IntPtr console, Key[] keys, uint count, out uint written);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetConsoleScreenBufferInfo(IntPtr console, out Info info);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr console, [Out] char[] text, uint count, int position, out uint read);
  static IntPtr Open(string name) { return CreateFileW(name, 0xC0000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero); }
  static string Screen() {
    IntPtr h = Open("CONOUT$"); Info i; uint n; var all = new StringBuilder();
    if (!GetConsoleScreenBufferInfo(h, out i)) throw new Exception("CONOUT$ " + Marshal.GetLastWin32Error());
    for (int y = 0; y <= i.y; y++) { var line = new char[i.width]; ReadConsoleOutputCharacterW(h, line, (uint)i.width, y << 16, out n); all.AppendLine(new string(line, 0, (int)n).TrimEnd()); }
    return all.ToString();
  }
  static int Main(string[] a) { // process id, file for the screen, prompt, line to type
    FreeConsole();
    for (int i = 0; !AttachConsole(uint.Parse(a[0])); i++) { // a new console takes a moment
      if (i == 100) { File.WriteAllText(a[1], "AttachConsole " + Marshal.GetLastWin32Error()); return 2; }
      Thread.Sleep(200);
    }
    for (int i = 0; !Screen().TrimEnd().Contains(a[2]); i++) { if (i == 100) { File.WriteAllText(a[1], Screen()); return 3; } Thread.Sleep(200); }
    Thread.Sleep(300);
    IntPtr h = Open("CONIN$");
    foreach (char c in a[3] + "\r") {
      var k = new Key[2]; uint n;
      for (int d = 0; d < 2; d++) { k[d].type = 1; k[d].down = 1 - d; k[d].repeat = 1; k[d].sign = c; if (c == '\r') { k[d].key = 0x0D; k[d].scan = 0x1C; } }
      if (!WriteConsoleInputW(h, k, 2, out n)) return 4;
      Thread.Sleep(20);
    }
    File.WriteAllText(a[1], Screen());
    return 0;
  }
}
'@
function Type-Line($process, [string]$prompt, [string]$line) {
  $p = Start-Process "$work\Konsole.exe" "$($process.Id) `"$work\konsole.txt`" `"$prompt`" `"$line`"" -PassThru -Wait
  $screen = if (Test-Path "$work\konsole.txt") { [IO.File]::ReadAllText("$work\konsole.txt") } else { '' }
  if ($p.ExitCode -ne 0) { throw "Konsole: Ende $($p.ExitCode), auf dem Bildschirm: $screen" }
  $screen
}
# ends this cmd.exe and what it started, so that no window is left waiting for a password
function Stop-Console($process) {
  if ($process.HasExited) { return }
  $own = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($process.Id)" | ForEach-Object { $_.ProcessId })
  $process.Kill()
  $own | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}

try {
  Write-Host "Programm: $stage, Daten: $data"
  New-Item -ItemType Directory -Force "$stage\runtime", "$stage\app\scripts" | Out-Null
  Copy-Item (Get-Command node).Source $node
  Copy-Item "$root\tools\package\launcher\tagstep.ico" $stage
  foreach ($d in 'server', 'shared', 'dist') { Copy-Item "$root\$d" "$stage\app\$d" -Recurse }
  Copy-Item "$root\scripts\passwort.ts", "$root\scripts\restore.ts" "$stage\app\scripts"
  Copy-Item "$root\package.json", "$root\package-lock.json", "$root\product.json" "$stage\app"
  Push-Location "$stage\app"
  cmd /c 'npm ci --omit=dev --ignore-scripts --no-audit --no-fund 2>&1' | Out-Host
  Pop-Location
  [IO.File]::WriteAllText("$work\ProductInfo.cs", "static class ProductInfo { public const string Name = `"$id`", Version = `"Test`", AppId = `"$id`", DataFolder = `"$id`"; }")
  $csc = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
  [IO.File]::WriteAllText("$work\Konsole.cs", $consoleSource)
  & $csc -nologo -target:winexe "-out:$work\Konsole.exe" "$work\Konsole.cs" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Das Hilfsprogramm für die Konsole lässt sich nicht übersetzen.' }
  & $csc -nologo -warnaserror+ -target:winexe -optimize+ "-out:$exe" "-win32icon:$root\tools\package\launcher\tagstep.ico" `
    -r:System.Windows.Forms.dll -r:System.Drawing.dll -r:System.Management.dll -r:System.Security.dll `
    "$root\tools\package\launcher\Starter.cs" "$root\tools\package\launcher\PasswordDialog.cs" `
    "$root\tools\package\launcher\Autostart.cs" "$work\ProductInfo.cs" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw 'Der Starter lässt sich nicht übersetzen.' }

  Start-App
  $web = New-Object Microsoft.PowerShell.Commands.WebRequestSession
  Test-Step 'Einrichten und einen Tag speichern' {
    $code = [regex]::Match([IO.File]::ReadAllText("$data\einrichtungscode.txt"), '[A-Z2-9]{4}(-[A-Z2-9]{4}){2}').Value
    $text = @{ type = 'text'; text = 'Eintrag vor dem Zurücksetzen'; styles = @{} }
    $doc = @(@{ id = 'b1'; type = 'paragraph'; props = @{}; content = @($text); children = @() })
    (Invoke-Api POST '/api/setup' @{ password = $old; code = $code } $web).status -eq 200 -and
    (Invoke-Api PUT '/api/days/2026-12-15' @{ format = 4; baseRevision = 0; doc = $doc; meta = @{} } $web).status -eq 200
  }
  $before = (Invoke-Api GET '/api/days/2026-12-15' $null $web).json | ConvertTo-Json -Depth 20

  Test-Step 'Die Anmeldeseite an diesem PC kann das Fenster anfordern' { (Invoke-Api GET '/api/session').json.resetWindow -eq $true }
  Test-Step 'Das Fenster geht auf' { (Invoke-Api POST '/api/password/window').status -eq 202 -and (Test-Text 'Neues Passwort festlegen') }
  Save-Window '1-fenster'
  Test-Step 'Das Fenster zeichnet sich selbst in der Größe des Bildschirms, die Schrift bleibt scharf' { [Fenster]::Sharp((Get-Dialogs)[0]) }
  Test-Step 'Eine zweite Anfrage öffnet kein zweites' {
    (Invoke-Api POST '/api/password/window').status -eq 202 -and (Start-Sleep 1) -eq $null -and (Get-Dialogs).Count -eq 1
  }
  Test-Step 'Die Felder zeigen das Passwort nicht' { @(Get-Parts 'EDIT' | Where-Object { [Fenster]::Hidden($_) }).Count -eq 2 }
  Test-Step 'Zu kurz' { Set-Fields 'kurz', 'kurz'; Push-Button 'Passwort ändern'; Test-Text 'mindestens 8 Zeichen.' }
  Test-Step 'Nicht gleich' { Set-Fields $new, $old; Push-Button 'Passwort ändern'; Test-Text 'stimmen nicht überein' }
  Save-Window '2-ungleich'
  Test-Step 'Abbrechen ändert nichts' {
    Push-Button 'Abbrechen'
    (Wait-For { (Get-Dialogs).Count -eq 0 }) -and (Get-LoginStatus $old) -eq 200 -and (Invoke-Api GET '/api/status' $null $web).status -eq 200
  }

  Test-Step 'Neues Passwort mit Umlauten, kyrillischen Zeichen und Emoji' {
    Invoke-Api POST '/api/password/window' | Out-Null
    Set-Fields $new, $new
    Push-Button 'Passwort ändern'
    Test-Text 'Alle Geräte wurden abgemeldet'
  }
  Save-Window '3-geaendert'
  Test-Step 'Zur Anmeldung schließt das Fenster' { Push-Button 'Zur Anmeldung'; Wait-For { (Get-Dialogs).Count -eq 0 } }
  Test-Step 'Alle bisherigen Sitzungen sind ungültig' { (Invoke-Api GET '/api/status' $null $web).status -eq 401 }
  Test-Step 'Das alte Passwort gilt nicht mehr, das neue sofort' { (Get-LoginStatus $old) -eq 401 -and (Get-LoginStatus $new $web) -eq 200 }
  Test-Step 'Der Eintrag ist unverändert' { ((Invoke-Api GET '/api/days/2026-12-15' $null $web).json | ConvertTo-Json -Depth 20) -eq $before }
  Test-Step 'Die Einstellungen nennen die Änderung am Rechner' { (Invoke-Api GET '/api/status' $null $web).json.passwordChange.origin -eq 'rechner' }
  Test-Step 'Im Protokoll steht kein Passwort' {
    $log = [IO.File]::ReadAllText("$data\logs\server.log")
    $log.Contains('LERNPILOT_PASSWORT') -and -not $log.Contains($new) -and -not $log.Contains($old)
  }

  if ($SecondAccount) {
    $account = 'tagstep-' + $id.Substring($id.Length - 8)
    $secret = ConvertTo-SecureString ('Aa1!' + [Guid]::NewGuid().ToString('N')) -AsPlainText -Force
    New-LocalUser $account -Password $secret -AccountNeverExpires | Out-Null
    try {
      $shared = Join-Path $work 'zweites-konto'
      New-Item -ItemType Directory $shared | Out-Null
      icacls $shared /grant "${account}:(OI)(CI)M" | Out-Null
      icacls $stage /grant "${account}:(OI)(CI)RX" /T /Q | Out-Null
      $reset = "echo anderes-Passwort-789| `"$node`" `"$script`" --stdin"
      $run = {
        param([string]$name, $credential, [string]$command = $reset)
        # the target comes first: cmd.exe takes a digit right before >> as the stream to redirect
        $cmd = "@echo off`r`nset LERNPILOT_HOME=$data`r`ncd /d $stage\app`r`n$command > `"$shared\$name.txt`" 2>&1`r`n>> `"$shared\$name.txt`" echo Ende %errorlevel%`r`n"
        [IO.File]::WriteAllText("$shared\$name.cmd", $cmd, [Text.Encoding]::ASCII)
        $p = @{ FilePath = 'cmd.exe'; ArgumentList = '/c', "$shared\$name.cmd"; WorkingDirectory = $shared; Wait = $true; WindowStyle = 'Hidden' }
        if ($credential) { $p.Credential = $credential; $p.LoadUserProfile = $true }
        Start-Process @p
        $text = [IO.File]::ReadAllText("$shared\$name.txt")
        Write-Host "        $name : $($text.Trim() -replace '\s+', ' ')"
        $text
      }
      $other = New-Object System.Management.Automation.PSCredential ".\$account", $secret
      Test-Step 'Ein anderes Windows-Konto ohne Rechte am Datenordner kann das Passwort nicht zurücksetzen' {
        (& $run 'ohne-Rechte' $other) -match 'Ende 1' -and (Get-LoginStatus $new) -eq 200
      }
      icacls $data /grant "${account}:(OI)(CI)RX" /T /Q | Out-Null
      Test-Step 'Auch nicht, wenn es die Daten lesen darf' { (& $run 'nur-lesen' $other) -match 'nicht ändern[\s\S]*Ende 1' -and (Get-LoginStatus $new) -eq 200 }
      icacls $data /remove:g $account /T /Q | Out-Null
      Test-Step 'Gegenprobe: derselbe Aufruf mit dem eigenen Konto geht' { (& $run 'eigenes-Konto' $null) -match 'Ende 0' -and (Get-LoginStatus 'anderes-Passwort-789' $web) -eq 200 }
      Copy-Item "$root\tools\package\sandbox\raten.mjs" $shared
      Test-Step 'Ein anderes Konto rät das Passwort mit wechselnden Adressen: zehn Versuche, dann ist Schluss (ADR 0022)' {
        (& $run 'raten' $other "`"$node`" `"$shared\raten.mjs`" $(Get-Port) 100") -match '401 x 10, 429 x 90'
      }
      Test-Step 'Das sperrt den Besitzer nicht aus' { (Get-LoginStatus 'anderes-Passwort-789') -eq 429 -and (Get-LoginStatus 'anderes-Passwort-789' $web) -eq 200 }
      Test-Step 'Den Anmeldecode kann das andere Konto nicht lesen, er lässt ein neues Gerät hinein' {
        $code = [regex]::Match([IO.File]::ReadAllText("$data\anmeldecode.txt"), '[A-Z2-9]{4}(-[A-Z2-9]{4}){2}').Value
        $read = & $run 'code-lesen' $other "type `"$data\anmeldecode.txt`" `"$data\einrichtung.html`""
        $code -and -not $read.Contains($code) -and $read -match 'Ende 1' -and
        (Invoke-Api POST '/api/login' @{ password = 'anderes-Passwort-789'; code = $code }).status -eq 200
      }
    } finally {
      Remove-LocalUser $account
    }
  }

  Test-Step 'Autostart: zuerst aus' { (Get-Autostart) -eq 'aus' }
  Test-Step 'Einschalten legt die Verknüpfung an, die im Hintergrund startet' {
    (Set-Autostart $true) -eq 'ein' -and (Get-Autostart) -eq 'ein' -and
    (Get-Shortcut).TargetPath -eq $exe -and (Get-Shortcut).Arguments -eq '--hintergrund'
  }
  Test-Step 'In Windows ausgeschaltet: Tagstep zeigt es und schaltet es nicht wieder ein' {
    Set-WindowsSwitch 3
    $older = Get-Autostart
    Set-WindowsSwitch 1 # Windows 11 build 26300
    $older -eq 'gesperrt' -and (Get-Autostart) -eq 'gesperrt' -and (Set-Autostart $true) -eq 'gesperrt' -and (Get-WindowsSwitch).StartsWith('01')
  }
  Test-Step 'In Windows wieder eingeschaltet' { Set-WindowsSwitch 2; (Get-Autostart) -eq 'ein' }
  Test-Step 'Ausschalten entfernt die Verknüpfung' { (Set-Autostart $false) -eq 'aus' -and -not (Test-Path $startup) }
  Test-Step 'Eine gleichnamige Verknüpfung zu einem anderen Programm zählt nicht' {
    $other = Get-Shortcut
    $other.TargetPath = "$env:SystemRoot\notepad.exe"
    $other.Save()
    (Get-Autostart) -eq 'aus' -and (Set-Autostart $true) -eq 'ein' -and (Get-Shortcut).TargetPath -eq $exe
  }

  $site.Start()
  $there = "http://localhost:$($site.LocalEndpoint.Port)/pruefung"
  Write-Host "        Standardbrowser laut Windows: $browser"
  Test-Step 'Ein fremder Link geht im Standardbrowser auf' {
    if ((Invoke-Api POST '/api/links/open' @{ url = "$there`?wort=grün und blau" } $web).status -ne 202) { return $false }
    $v = Wait-For { Get-Visit } 60
    Write-Host "        geöffnet von: $($v.agent)"
    Write-Host "        im Vordergrund: $(Get-Front)"
    $v.path -eq '/pruefung?wort=gr%C3%BCn%20und%20blau' -and $v.agent.Contains($sign)
  }
  Test-Step 'Programme und Dateien öffnet Tagstep so nicht' {
    (Invoke-Api POST '/api/links/open' @{ url = 'file:///C:/Windows/System32/notepad.exe' } $web).status -eq 400 -and
    (Invoke-Api POST '/api/links/open' @{ url = $there }).status -eq 401
  }
  Test-Step 'Im Protokoll steht kein Link' { -not [IO.File]::ReadAllText("$data\logs\server.log").Contains('/pruefung') }

  Test-Step 'Beenden' { Stop-App }
  # the source installation: the same program in a console window, here with the server stopped
  Test-Step 'passwort-lernpilot.cmd bei beendetem Server: verdeckte Eingabe in der Konsole' {
    $env:LERNPILOT_HOME = $data
    $console = Start-Process cmd.exe '/c', "`"$root\passwort-lernpilot.cmd`"" -PassThru
    Remove-Item Env:LERNPILOT_HOME
    try {
      Type-Line $console 'Neues Passwort (' 'konsole-Passwort-1' | Out-Null
      Type-Line $console 'Passwort wiederholen' 'konsole-Passwort-1' | Out-Null
      $screen = Type-Line $console '. . .' '' # the pause, in every language of Windows
      Write-Host ($screen -replace '(?m)^', '        ')
      $screen.Contains('Jetzt im Browser neu anmelden') -and -not $screen.Contains('konsole-Passwort') -and
      $console.WaitForExit(10000)
    } finally { Stop-Console $console }
  }
  Start-App $startup # what Windows does when somebody signs in
  Test-Step 'Nach dem nächsten Start gilt das Passwort aus der Konsole' {
    (Get-LoginStatus 'konsole-Passwort-1' $web) -eq 200 -and ((Invoke-Api GET '/api/days/2026-12-15' $null $web).json | ConvertTo-Json -Depth 20) -eq $before
  }
  Test-Step 'Beenden mit offenem Fenster' { Invoke-Api POST '/api/password/window' | Out-Null; (Test-Text 'Neues Passwort festlegen') -and (Stop-App) }

  if ($Stay) {
    if (-not $app.HasExited) { Stop-App | Out-Null }
    $env:LERNPILOT_HOME = $data
    & $node "$root\e2e\seed.ts" | Out-Host
    Remove-Item Env:LERNPILOT_HOME
    Start-App
    $n = 0
    $links = @(foreach ($l in @(@("$there`?von=Hand", 'Fremde Seite (Standardbrowser)'), @("http://localhost:$(Get-Port)/#/tag/2026-12-14", 'Eigener Tag (bleibt in Tagstep)'), @('mailto:test@example.org', 'E-Mail (Mailprogramm)'))) {
      @{ id = "l$((++$n))"; type = 'paragraph'; props = @{}; children = @(); content = @(@{ type = 'link'; href = $l[0]; content = @(@{ type = 'text'; text = $l[1]; styles = @{} }) }) }
    })
    Invoke-Api PUT '/api/days/2026-12-16' @{ format = 4; baseRevision = 0; doc = $links; meta = @{} } $web | Out-Null
    Set-Autostart $false | Out-Null
    Remove-ItemProperty $switches "$id.lnk" -ErrorAction SilentlyContinue
    Stop-App | Out-Null
    $app = Start-Process $exe -PassThru
    Write-Host "`nTagstep öffnet sich jetzt zum Ausprobieren, mit erfundenen Tagen (14.12. und 16.12.2026)."
    Write-Host '1. Auf der Anmeldeseite „Passwort vergessen?“ anklicken und ein beliebiges neues Passwort festlegen.'
    Write-Host '2. Am Mittwoch, 16.12.2026, die drei Links anklicken. Bleibt der Browser dabei hinter Tagstep, blinkt er in der'
    Write-Host '   Taskleiste.'
    Write-Host '3. Einstellungen, Windows-App: den Autostart einschalten. Dann in Windows unter Einstellungen, Apps, Autostart'
    Write-Host "   den Eintrag $id ausschalten und zu Tagstep zurückkehren."
    Write-Host 'Wenn du fertig bist, hier in diesem Fenster Enter drücken. Dann wird das Test-Tagstep entfernt.'
    while ([Console]::KeyAvailable) { [Console]::ReadKey($true) | Out-Null } # pressed before
    $front = ''; $switch = ''
    while (-not ([Console]::KeyAvailable -and [Console]::ReadKey($true).Key -eq 'Enter')) {
      $v = Get-Visit
      if ($v) { Write-Host "        $(Get-Date -Format HH:mm:ss) Link angekommen, $($v.agent)" }
      foreach ($p in [Fenster]::Blinking()) {
        $now = Get-ProgramName $p
        if ($now -ne 'anderes Programm') { Write-Host "        $(Get-Date -Format HH:mm:ss) blinkt in der Taskleiste: $now" }
      }
      $now = Get-Front
      if ($now -ne $front) { $front = $now; Write-Host "        $(Get-Date -Format HH:mm:ss) im Vordergrund: $now" }
      $now = Get-WindowsSwitch
      if ($now -ne $switch) { $switch = $now; Write-Host "        $(Get-Date -Format HH:mm:ss) Schalter von Windows: $now, Tagstep meldet: $((& $exe --autostart | Out-String).Trim())" }
      Start-Sleep -Milliseconds 250
    }
    if (-not $app.HasExited) { Stop-App | Out-Null }
  }
} catch {
  $fails++
  Write-Host "ABBRUCH Zeile $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)"
} finally {
  $site.Stop()
  if ($app -and -not $app.HasExited) { $app.Kill(); $app.WaitForExit() }
  Start-Sleep 1
  Copy-Item "$data\logs\server.log" "$Out\server.log" -ErrorAction SilentlyContinue
  Remove-Item $startup -Force -ErrorAction SilentlyContinue
  Remove-ItemProperty $switches "$id.lnk" -ErrorAction SilentlyContinue
  Remove-Item $work, $data -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "FERTIG, Fehler: $fails"
Stop-Transcript | Out-Null
if ($fails) { exit 1 }
