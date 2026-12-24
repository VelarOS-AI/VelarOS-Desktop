// 在命令行复用同一安装中的 Electron。保留 Windows 原始参数、标准流与子进程退出码。
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class WindowsNodeLauncher
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public int Size;
        public string Reserved;
        public string Desktop;
        public string Title;
        public int X, Y, Width, Height, XChars, YChars, Fill, Flags;
        public short ShowWindow, ReservedSize;
        public IntPtr ReservedBytes, StandardInput, StandardOutput, StandardError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr GetCommandLine();

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int handle);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(
        string executable, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes,
        bool inheritHandles, uint creationFlags, IntPtr environment, string cwd,
        ref StartupInfo startup, out ProcessInfo process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint code);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    private static string OriginalArguments()
    {
        string commandLine = Marshal.PtrToStringUni(GetCommandLine());
        if (commandLine.Length == 0) return "";
        if (commandLine[0] == '"')
        {
            int end = commandLine.IndexOf('"', 1);
            return end < 0 ? "" : commandLine.Substring(end + 1);
        }
        int space = commandLine.IndexOfAny(new[] { ' ', '\t' });
        return space < 0 ? "" : commandLine.Substring(space);
    }

    private static int Main()
    {
        try
        {
            string executable = Path.GetFullPath(Path.Combine(
                AppDomain.CurrentDomain.BaseDirectory, "..", "..", "VelarOS.exe"));
            var command = new StringBuilder("\"" + executable + "\"" + OriginalArguments());
            Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", "1");
            var startup = new StartupInfo
            {
                Size = Marshal.SizeOf(typeof(StartupInfo)),
                Flags = 0x100, // STARTF_USESTDHANDLES
                StandardInput = GetStdHandle(-10),
                StandardOutput = GetStdHandle(-11),
                StandardError = GetStdHandle(-12),
            };
            ProcessInfo info;
            if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true, 0,
                               IntPtr.Zero, null, ref startup, out info))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            CloseHandle(info.Thread);
            try
            {
                if (WaitForSingleObject(info.Process, uint.MaxValue) != 0)
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                uint code;
                if (!GetExitCodeProcess(info.Process, out code))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                return unchecked((int)code);
            }
            finally { CloseHandle(info.Process); }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
