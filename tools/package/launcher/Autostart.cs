// Start with Windows: the shortcut in the user's startup folder, the same one the setup makes (setup-script.mjs). The
// server asks for it with LernPilot.exe --autostart (server/autostart.ts).
// Windows has a switch of its own for every such shortcut (Settings > Apps > Startup, Task Manager). It is only read
// here: what somebody turned off in Windows is turned on again in Windows, not by the program concerned.
// C# 5 like Starter.cs.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

static class Autostart
{
    const string WindowsSwitches = @"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder";
    static readonly string Shortcut = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.Startup, Environment.SpecialFolderOption.DoNotVerify), ProductInfo.Name + ".lnk");

    /// <summary>--autostart, --autostart-ein, --autostart-aus: changes it if asked to and writes what holds now: ein, aus
    /// or gesperrt (turned off in Windows). Ends with 1 and the reason when that did not work.</summary>
    public static int Run(string mode)
    {
        string answer;
        int code = 0;
        try
        {
            if (mode == "--autostart-ein" && !Exists()) Create();
            if (mode == "--autostart-aus" && Exists()) File.Delete(Shortcut);
            answer = !Exists() ? "aus" : OffInWindows() ? "gesperrt" : "ein";
        }
        catch (Exception e)
        {
            if (!(e is IOException || e is UnauthorizedAccessException || e is COMException || e is System.Security.SecurityException)) throw;
            answer = e.Message;
            code = 1;
        }
        byte[] bytes = Encoding.UTF8.GetBytes(answer);
        using (var output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
        return code;
    }

    /// <summary>A shortcut that starts this program, not one left behind by another installation.</summary>
    static bool Exists()
    {
        if (!File.Exists(Shortcut)) return false;
        var link = (IShellLink)new ShellLink();
        var target = new StringBuilder(1024);
        try
        {
            ((IPersistFile)link).Load(Shortcut, 0);
            link.GetPath(target, target.Capacity, IntPtr.Zero, 0);
        }
        catch (COMException) { return false; } // damaged
        return string.Equals(target.ToString(), Application.ExecutablePath, StringComparison.OrdinalIgnoreCase);
    }

    static bool OffInWindows()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(WindowsSwitches))
        {
            // 12 bytes: even (2, 6) = on, odd (3, or 1 on Windows 11 build 26300) = off since the time behind it;
            // nothing there: never touched, so on
            var value = key == null ? null : key.GetValue(Path.GetFileName(Shortcut)) as byte[];
            return value != null && value.Length > 0 && (value[0] & 1) == 1;
        }
    }

    static void Create()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Shortcut));
        string folder = Path.GetDirectoryName(Application.ExecutablePath);
        var link = (IShellLink)new ShellLink();
        link.SetPath(Application.ExecutablePath);
        link.SetArguments("--hintergrund");
        link.SetWorkingDirectory(folder);
        link.SetIconLocation(Path.Combine(folder, "tagstep.ico"), 0);
        ((IPersistFile)link).Save(Shortcut, true);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }

    // every method up to the last one used, in the order of shobjidl_core.h
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLink
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder folder, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string folder);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string text);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int show);
        void SetShowCmd(int show);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string file, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
    }
}
