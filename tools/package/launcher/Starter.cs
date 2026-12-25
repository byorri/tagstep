// Starter of the installed Windows app (ADR 0007). Built with the C# compiler of .NET Framework 4 (C# 5, no newer
// syntax) by tools/package/build.mjs; ProductInfo comes from product.json at build time.
//
//   LernPilot.exe               start the server if needed and open the app window
//   LernPilot.exe --hintergrund start the server and the tray icon only (autostart)
//   LernPilot.exe --beenden     ask a running starter to stop the server and quit (used by setup and uninstall)
//   LernPilot.exe --schuetzen   protect stdin with Windows data protection (DPAPI) and write it to stdout;
//                 --entschuetzen gives it back, to the same Windows user only (used by the server, windowsVault.ts)
//
// The server (runtime\node.exe app\server\main.ts) runs without a window, bound to a job object that ends it with
// the starter. Its output goes to <data>\logs\server.log.
//
// Updates (ADR 0011): the server announces a downloaded, verified setup with a line LERNPILOT_UPDATE {...}. The
// starter checks the SHA-256 itself again, keeps the file locked against changes until Windows has started it, and
// runs the setup outside the job object, after the server has stopped.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Starter
{
    static readonly string BaseDir = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string DataHome = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), ProductInfo.DataFolder);
    static readonly string LogDir = Path.Combine(DataHome, "logs");
    internal static readonly string UpdatesDir = Path.Combine(DataHome, "updates");
    static readonly string NodeExe = Path.Combine(BaseDir, @"runtime\node.exe");
    static readonly string AppDir = Path.Combine(BaseDir, "app");

    [STAThread]
    static int Main(string[] args)
    {
        string mode = args.Length > 0 ? args[0].ToLowerInvariant() : "";
        if (mode == "--schuetzen" || mode == "--entschuetzen") return Dpapi(mode == "--schuetzen");
        bool created;
        using (var mutex = new Mutex(true, @"Local\" + ProductInfo.AppId + "-starter", out created))
        {
            if (mode == "--beenden") return created ? 0 : AskRunningToQuit(mutex);
            if (!created)
            {
                // the first starter owns the server; this one only opens a window to it
                if (mode != "--hintergrund") OpenWindowOfRunning();
                return 0;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var app = new TrayApp(mode != "--hintergrund");
            // a failed start with "Beenden" ends here; Application.Run would wait for a message loop exit
            if (!app.Quitting) Application.Run(app);
            return app.ExitCode;
        }
    }

    // ---- --schuetzen, --entschuetzen ------------------------------------------------------------------------
    static int Dpapi(bool protect)
    {
        using (var input = new MemoryStream())
        using (var output = Console.OpenStandardOutput())
        {
            Console.OpenStandardInput().CopyTo(input);
            try
            {
                byte[] result = protect
                    ? ProtectedData.Protect(input.ToArray(), null, DataProtectionScope.CurrentUser)
                    : ProtectedData.Unprotect(input.ToArray(), null, DataProtectionScope.CurrentUser);
                output.Write(result, 0, result.Length);
                return 0;
            }
            catch (CryptographicException) { return 3; } // another user or PC, or a damaged file
        }
    }

    // ---- --beenden: signal the running starter and wait until it has let go of its mutex --------------------
    static int AskRunningToQuit(Mutex mutex)
    {
        using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\" + ProductInfo.AppId + "-quit"))
            quit.Set();
        try
        {
            if (!mutex.WaitOne(TimeSpan.FromSeconds(45))) return 2;
        }
        catch (AbandonedMutexException)
        {
            // the other starter ended without releasing: it is gone, which is what was asked
        }
        mutex.ReleaseMutex();
        return 0;
    }

    static void OpenWindowOfRunning()
    {
        // the first starter may still be starting: wait for its port and a healthy server
        for (int i = 0; i < 60; i++)
        {
            int port = StoredPort();
            if (port > 0 && Healthy(port)) { OpenWindow(port); return; }
            Thread.Sleep(500);
        }
        MessageBox.Show(ProductInfo.Name + " startet gerade noch. Bitte gleich noch einmal öffnen.", ProductInfo.Name,
            MessageBoxButtons.OK, MessageBoxIcon.Information);
    }

    internal static int StoredPort()
    {
        try
        {
            string json = File.ReadAllText(Path.Combine(DataHome, "config.json"));
            Match m = Regex.Match(json, "\"port\"\\s*:\\s*(\\d+)");
            return m.Success ? int.Parse(m.Groups[1].Value) : 0;
        }
        catch (IOException) { return 0; }
        catch (UnauthorizedAccessException) { return 0; }
    }

    internal static bool Healthy(int port)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
            req.Timeout = 1500;
            req.Host = "localhost:" + port;
            using (var res = (HttpWebResponse)req.GetResponse())
            using (var r = new StreamReader(res.GetResponseStream()))
                return res.StatusCode == HttpStatusCode.OK && r.ReadToEnd().Contains("\"ok\":true");
        }
        catch (WebException) { return false; }
    }

    // ---- the app window: Edge in app mode with its own profile, else the default browser ---------------------
    internal static void OpenWindow(int port)
    {
        string url = "http://localhost:" + port + "/";
        string edge = FindEdge();
        // fits small screens too (laptops at 150 %, the sandbox)
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        int width = Math.Min(1280, area.Width - 40), height = Math.Min(860, area.Height - 40);
        if (edge != null)
        {
            var psi = new ProcessStartInfo(edge,
                "--app=" + url + " --user-data-dir=\"" + Path.Combine(DataHome, "browser") + "\"" +
                " --no-first-run --no-default-browser-check --window-size=" + width + "," + height);
            psi.UseShellExecute = false;
            Process.Start(psi);
            return;
        }
        Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    }

    /// <summary>Closes the app window (the Edge processes of the own profile): with the server gone it shows only an
    /// error, and an uninstall that deletes the data folder needs the profile files closed.</summary>
    internal static void Log(string line)
    {
        try { File.AppendAllText(Path.Combine(LogDir, "server.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + "[Starter] " + line + "\r\n"); }
        catch (IOException) { } // a full or locked log must not stop quitting
    }

    internal static void CloseWindows()
    {
        string profile = Path.Combine(DataHome, "browser");
        var mine = new System.Collections.Generic.List<Process>();
        using (var search = new System.Management.ManagementObjectSearcher(
            "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe'"))
        using (var found = search.Get())
            foreach (System.Management.ManagementObject o in found)
            {
                string cmd = o["CommandLine"] as string;
                if (cmd == null || cmd.IndexOf(profile, StringComparison.OrdinalIgnoreCase) < 0) continue;
                try { mine.Add(Process.GetProcessById(Convert.ToInt32(o["ProcessId"]))); }
                catch (ArgumentException) { } // ended in between
            }
        foreach (var p in mine) if (!p.HasExited && p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow();
        foreach (var p in mine)
        {
            if (!p.WaitForExit(5000) && !p.HasExited)
            {
                try { p.Kill(); }
                catch (InvalidOperationException) { } // ended in between
                catch (System.ComponentModel.Win32Exception) { } // ending already
            }
            p.Dispose();
        }
    }

    static string FindEdge()
    {
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using (var key = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe"))
            {
                if (key == null) continue;
                var path = key.GetValue("") as string;
                if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
            }
        }
        foreach (var dir in new[] {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) })
        {
            string p = Path.Combine(dir, @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(p)) return p;
        }
        return null;
    }

    // ---- the server process ---------------------------------------------------------------------------------
    internal sealed class Server : IDisposable
    {
        public readonly Process Process;
        public readonly string Token;
        readonly IntPtr job;
        readonly object logLock = new object();
        readonly string logFile = Path.Combine(LogDir, "server.log");
        public int Port;
        public readonly ManualResetEvent Ready = new ManualResetEvent(false);
        /// <summary>A setup the server handed over; null for a line that does not pass the checks.</summary>
        public event Action<UpdateRequest> UpdateRequested;

        public Server()
        {
            Directory.CreateDirectory(LogDir);
            RotateLog();
            var bytes = new byte[32];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            Token = BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
            File.Delete(Path.Combine(AppDir, "start-fehler.txt"));

            var psi = new ProcessStartInfo(NodeExe, "\"" + Path.Combine(AppDir, @"server\main.ts") + "\"");
            psi.WorkingDirectory = AppDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.StandardErrorEncoding = Encoding.UTF8;
            psi.EnvironmentVariables["LERNPILOT_HOME"] = DataHome;
            psi.EnvironmentVariables["LERNPILOT_PORT"] = "auto";
            psi.EnvironmentVariables["LERNPILOT_DEPLOYMENT"] = "windows";
            psi.EnvironmentVariables["LERNPILOT_CONTROL"] = Token;
            psi.EnvironmentVariables.Remove("NODE_OPTIONS"); // nothing from outside changes how the server runs
            Process = new Process();
            Process.StartInfo = psi;
            Process.EnableRaisingEvents = true;
            Process.OutputDataReceived += (s, e) => OnLine(e.Data);
            Process.ErrorDataReceived += (s, e) => OnLine(e.Data);
            Process.Start();
            job = KillOnClose.Attach(Process);
            Process.BeginOutputReadLine();
            Process.BeginErrorReadLine();
        }

        void OnLine(string line)
        {
            if (line == null) return;
            Match m = Regex.Match(line, "^LERNPILOT_READY .*\"port\":(\\d+)");
            if (m.Success) { Port = int.Parse(m.Groups[1].Value); Ready.Set(); }
            if (line.StartsWith("LERNPILOT_UPDATE ") && UpdateRequested != null) UpdateRequested(UpdateRequest.Parse(line));
            lock (logLock)
            {
                try { File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + line + "\r\n"); }
                catch (IOException) { } // a full or locked log must not stop the server
            }
        }

        void RotateLog()
        {
            var info = new FileInfo(logFile);
            if (!info.Exists || info.Length < 1024 * 1024) return;
            string old = logFile + ".1";
            File.Delete(old);
            File.Move(logFile, old);
        }

        /// <summary>The server's own explanation (start-fehler.txt), else the last lines of the log.</summary>
        public string Failure()
        {
            string file = Path.Combine(AppDir, "start-fehler.txt");
            if (File.Exists(file)) return File.ReadAllText(file).Trim();
            return "Der Server hat sich ohne Erklärung beendet (Code " + Process.ExitCode + ").";
        }

        /// <summary>Orderly stop by token (the server closes the database), after `wait` the hard way.</summary>
        public void Stop(TimeSpan wait)
        {
            if (Process.HasExited) return;
            if (Port > 0)
            {
                try
                {
                    var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Port + "/api/control/stop");
                    req.Method = "POST";
                    req.Host = "localhost:" + Port;
                    req.Headers["Origin"] = "http://localhost:" + Port;
                    req.Headers["x-lernpilot-control"] = Token;
                    req.ContentLength = 0;
                    req.Timeout = 3000;
                    using (req.GetResponse()) { }
                }
                catch (WebException) { } // not reachable: the hard stop below follows
            }
            if (!Process.WaitForExit((int)wait.TotalMilliseconds) && !Process.HasExited) Process.Kill();
            Process.WaitForExit();
        }

        public void Dispose()
        {
            if (job != IntPtr.Zero) KillOnClose.CloseHandle(job);
            Process.Dispose();
        }
    }

    // ---- updates ----------------------------------------------------------------------------------------------
    internal sealed class UpdateRequest
    {
        public string File, Sha256, Log;

        /// <summary>Only plain file names inside the updates and logs folders are taken: the line cannot point
        /// the starter at any other program.</summary>
        public static UpdateRequest Parse(string line)
        {
            var r = new UpdateRequest();
            string file = Field(line, "file"), sha = Field(line, "sha256"), log = Field(line, "log");
            var name = new Regex("^[A-Za-z0-9][A-Za-z0-9._-]*$");
            if (file == null || !name.IsMatch(file) || !file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) return null;
            if (sha == null || !Regex.IsMatch(sha, "^[0-9a-f]{64}$")) return null;
            r.File = Path.Combine(UpdatesDir, file);
            r.Sha256 = sha;
            r.Log = Path.Combine(LogDir, log != null && name.IsMatch(log) ? log : "update.log");
            return r;
        }

        static string Field(string line, string key)
        {
            Match m = Regex.Match(line, "\"" + key + "\":\"([^\"\\\\]*)\"");
            return m.Success ? m.Groups[1].Value : null;
        }

        /// <summary>Runs the setup if it is still the verified file; returns an explanation when it did not start.</summary>
        public string Run()
        {
            try
            {
                if ((System.IO.File.GetAttributes(File) & FileAttributes.ReparsePoint) != 0)
                    return "Das Setup ist eine Verknüpfung und wurde nicht gestartet.";
                // open with read sharing only: nobody can change or replace the file between the check and the start
                using (var f = new FileStream(File, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    string actual;
                    using (var sha = SHA256.Create())
                        actual = BitConverter.ToString(sha.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
                    if (actual != Sha256) return "Das Setup wurde nach dem Laden verändert und nicht gestartet.";
                    // ShellExecute: Windows applies its own checks (Smart App Control, SmartScreen) as for any program
                    var psi = new ProcessStartInfo(File,
                        "/SILENT /SUPPRESSMSGBOXES /NORESTART /SP- /NEUSTART /LOG=\"" + Log + "\"");
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }
                return null;
            }
            catch (IOException e) { return "Das Setup ließ sich nicht lesen: " + e.Message; }
            catch (UnauthorizedAccessException e) { return "Das Setup ließ sich nicht lesen: " + e.Message; }
            catch (System.ComponentModel.Win32Exception e)
            {
                return "Windows hat das Setup nicht gestartet (" + e.Message + "). Das kann Smart App Control sein: " +
                    "Es blockiert Programme ohne Windows-Codesignatur. Die bisherige Version bleibt installiert.";
            }
        }
    }

    // ---- job object: the server ends with the starter, also when the starter crashes --------------------------
    static class KillOnClose
    {
        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimit
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct IoCounters { public ulong a, b, c, d, e, f; }
        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimit
        {
            public BasicLimit Basic;
            public IoCounters Io;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string name);
        [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int cls, ref ExtendedLimit info, int size);
        [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] internal static extern bool CloseHandle(IntPtr h);

        public static IntPtr Attach(Process p)
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) return IntPtr.Zero;
            var info = new ExtendedLimit();
            info.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(ExtendedLimit))) ||
                !AssignProcessToJobObject(job, p.Handle))
            {
                CloseHandle(job);
                return IntPtr.Zero; // the server still runs; it only would outlive a crashed starter
            }
            return job;
        }
    }
}

/// <summary>Hidden application context with the tray icon; owns the server.</summary>
sealed class TrayApp : ApplicationContext
{
    readonly NotifyIcon icon = new NotifyIcon();
    readonly SynchronizationContext ui;
    readonly EventWaitHandle quitSignal =
        new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\" + ProductInfo.AppId + "-quit");
    Starter.Server server;
    bool quitting;
    public int ExitCode;
    public bool Quitting { get { return quitting; } }
    bool Running { get { return server != null && !server.Process.HasExited; } }

    public TrayApp(bool openWindow)
    {
        // a WindowsFormsSynchronizationContext needs a control on this thread
        new Control().CreateControl();
        ui = SynchronizationContext.Current;
        icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        icon.Text = ProductInfo.Name;
        var menu = new ContextMenuStrip();
        var open = menu.Items.Add(ProductInfo.Name + " öffnen", null, (s, e) => OpenWindow());
        open.Font = new Font(open.Font, FontStyle.Bold);
        menu.Items.Add("Sicherung wiederherstellen …", null, (s, e) => { if (!Restore() && !Running) Quit(1); });
        menu.Items.Add("Datenordner öffnen", null, (s, e) => Process.Start("explorer.exe", "\"" + DataHomePath() + "\""));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Beenden", null, (s, e) => Quit(0));
        icon.ContextMenuStrip = menu;
        icon.DoubleClick += (s, e) => OpenWindow();
        icon.Visible = true;
        SystemEvents.SessionEnding += (s, e) => Quit(0);
        ThreadPool.RegisterWaitForSingleObject(quitSignal, (st, timedOut) => ui.Post(_ => Quit(0), null), null, -1, false);
        if (StartServer() && openWindow) Starter.OpenWindow(server.Port);
    }

    static string DataHomePath()
    {
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), ProductInfo.DataFolder);
    }

    bool StartServer()
    {
        try
        {
            server = new Starter.Server();
            server.UpdateRequested += r => ui.Post(_ => { if (r != null) InstallUpdate(r); }, null);
        }
        catch (Exception e)
        {
            // node.exe missing or not startable: the installation is incomplete
            Fail("Der Server ließ sich nicht starten: " + e.Message + "\r\n\r\nBitte " + ProductInfo.Name + " neu installieren.");
            return Running; // Fail may have restored and started it
        }
        int which = WaitHandle.WaitAny(new WaitHandle[] { server.Ready, new ProcessWait(server.Process) }, TimeSpan.FromSeconds(90));
        if (which == 0)
        {
            server.Process.Exited += (s, e) => ui.Post(_ => ServerEnded(), null);
            if (server.Process.HasExited) ServerEnded();
            return true;
        }
        if (which == WaitHandle.WaitTimeout) server.Stop(TimeSpan.FromSeconds(2));
        else server.Process.WaitForExit();
        Fail(which == WaitHandle.WaitTimeout
            ? "Der Server hat sich nach 90 Sekunden nicht gemeldet."
            : server.Failure());
        return Running;
    }

    void ServerEnded()
    {
        if (quitting || server == null || !server.Process.HasExited) return;
        var answer = MessageBox.Show(
            "Der " + ProductInfo.Name + "-Server hat sich unerwartet beendet.\r\n\r\n" + server.Failure() +
            "\r\n\r\nProtokoll: " + Path.Combine(DataHomePath(), @"logs\server.log") + "\r\n\r\nNeu starten?",
            ProductInfo.Name, MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
        server.Dispose();
        server = null;
        if (answer == DialogResult.Yes && StartServer()) Starter.OpenWindow(server.Port);
        else if (server == null) Quit(1);
    }

    /// <summary>Explains why the server did not start and offers the way back: a broken or newer database is
    /// exactly the case for restoring a backup, so that must not need a running server.</summary>
    void Fail(string text)
    {
        var answer = MessageBox.Show(ProductInfo.Name + " " + ProductInfo.Version + " startet nicht.\r\n\r\n" + text +
            "\r\n\r\nProtokoll: " + Path.Combine(DataHomePath(), @"logs\server.log") +
            "\r\n\r\nJetzt eine Sicherung wiederherstellen? Bei „Nein“ wird " + ProductInfo.Name + " beendet.",
            ProductInfo.Name, MessageBoxButtons.YesNo, MessageBoxIcon.Error, MessageBoxDefaultButton.Button2);
        if (answer == DialogResult.Yes && Restore()) return;
        Quit(1);
    }

    /// <summary>Stops the server, closes the window and starts the setup; the setup starts the app again. When
    /// Windows refuses the setup, the server starts again and shows why (updates\setup-fehler.txt).</summary>
    void InstallUpdate(Starter.UpdateRequest r)
    {
        if (quitting) return;
        // the windows first, while the server still runs: what they send when they close still arrives
        try
        {
            Starter.CloseWindows();
        }
        catch (System.Management.ManagementException e)
        {
            Starter.Log("App-Fenster nicht geschlossen: " + e.Message);
        }
        StopServer();
        string error = r.Run();
        if (error == null)
        {
            Starter.Log("Update gestartet: " + r.File);
            Quit(0);
            return;
        }
        Starter.Log("Update nicht gestartet: " + error);
        try { File.WriteAllText(Path.Combine(Starter.UpdatesDir, "setup-fehler.txt"), error); }
        catch (IOException) { }
        if (StartServer()) Starter.OpenWindow(server.Port);
    }

    void OpenWindow()
    {
        if (server != null && !server.Process.HasExited) Starter.OpenWindow(server.Port);
    }

    /// <summary>True when the server runs afterwards.</summary>
    bool Restore()
    {
        using (var dlg = new OpenFileDialog())
        {
            dlg.Title = "Sicherung wiederherstellen";
            dlg.Filter = "Sicherungen (lernpilot-*.sqlite, Sicherungsdatei .zip)|lernpilot-*.sqlite;*.zip";
            dlg.InitialDirectory = Path.Combine(DataHomePath(), @"backups\db");
            if (dlg.ShowDialog() != DialogResult.OK) return Running;
            string snap = Path.GetFileName(dlg.FileName);
            // a backup file (.zip, from "Sicherungsdatei herunterladen") carries its pictures inside
            bool file = dlg.FileName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase);
            string backupDir = file ? dlg.FileName : Path.GetDirectoryName(Path.GetDirectoryName(dlg.FileName));
            if (!file && !string.Equals(Path.GetFileName(Path.GetDirectoryName(dlg.FileName)), "db", StringComparison.OrdinalIgnoreCase))
            {
                MessageBox.Show("Bitte einen Stand im Ordner „db“ einer Sicherung wählen.", ProductInfo.Name,
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return Running;
            }
            if (MessageBox.Show("Den Stand „" + snap + "“ wiederherstellen?\r\n\r\n" + ProductInfo.Name +
                    " wird dafür kurz beendet. Der jetzige Stand bleibt als Sicherheitskopie im Datenordner erhalten.",
                    ProductInfo.Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return Running;
            StopServer();
            string output;
            int code;
            try
            {
                code = RunRestore(backupDir, file ? null : snap, out output);
            }
            catch (System.ComponentModel.Win32Exception e)
            {
                code = 1;
                output = "Die Laufzeit fehlt oder lässt sich nicht starten (" + e.Message + "). Bitte " + ProductInfo.Name + " neu installieren.";
            }
            MessageBox.Show((code == 0 ? "" : "Die Wiederherstellung hat nicht geklappt. Die Daten sind unverändert.\r\n\r\n") + output,
                ProductInfo.Name, MessageBoxButtons.OK, code == 0 ? MessageBoxIcon.Information : MessageBoxIcon.Error);
            if (!StartServer()) return false;
            Starter.OpenWindow(server.Port);
            return true;
        }
    }

    static int RunRestore(string backupDir, string snap, out string output)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        var psi = new ProcessStartInfo(Path.Combine(baseDir, @"runtime\node.exe"),
            "\"" + Path.Combine(baseDir, @"app\scripts\restore.ts") + "\" \"" + backupDir + "\"" + (snap == null ? "" : " \"" + snap + "\""));
        psi.WorkingDirectory = Path.Combine(baseDir, "app");
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        psi.EnvironmentVariables["LERNPILOT_HOME"] = DataHomePath();
        using (var p = Process.Start(psi))
        {
            var err = p.StandardError.ReadToEndAsync();
            string outText = p.StandardOutput.ReadToEnd();
            p.WaitForExit();
            output = (outText + err.Result).Trim();
            return p.ExitCode;
        }
    }

    void StopServer()
    {
        if (server == null) return;
        // the server writes a last backup when it stops (up to 20 s for extra targets)
        server.Stop(TimeSpan.FromSeconds(30));
        server.Dispose();
        server = null;
    }

    void Quit(int code)
    {
        if (quitting) return;
        quitting = true;
        ExitCode = code;
        icon.Visible = false;
        StopServer();
        try
        {
            Starter.CloseWindows();
        }
        catch (System.Management.ManagementException e)
        {
            Starter.Log("App-Fenster nicht geschlossen: " + e.Message);
        }
        icon.Dispose();
        ExitThread();
    }

    /// <summary>Wait handle that is signalled when a process ends.</summary>
    sealed class ProcessWait : WaitHandle
    {
        public ProcessWait(Process p)
        {
            SafeWaitHandle = new Microsoft.Win32.SafeHandles.SafeWaitHandle(p.Handle, false);
        }
    }
}
