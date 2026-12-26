// Native test of the shipped Windows job-object containment. It does not
// install services, contact Cloudflare or run an Autopilot job.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

internal static class ContainmentTest {
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes {
        public int Length; public IntPtr Descriptor; [MarshalAs(UnmanagedType.Bool)] public bool Inherit;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XChars, YChars, Fill, Flags; public ushort Show, Reserved2;
        public IntPtr ReservedPtr, StdIn, StdOut, StdErr;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, ref SecurityAttributes security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint GetFinalPathNameByHandle(IntPtr handle, StringBuilder path, uint length, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string app, StringBuilder command, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref Startup startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    static string Self { get { return Assembly.GetExecutingAssembly().Location; } }
    static readonly byte[] Payload = Encoding.UTF8.GetBytes("local-containment-probe");

    static void Require(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); }
    static string PidFile(string directory, string role) { return Path.Combine(directory, role + ".pid"); }
    static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"") + "\""; }
    static string GuardCommand(string source, string path) {
        string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
        string path64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(path));
        return "$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source64 + "')));"
            + "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + path64 + "'));"
            + "$r=(&$g -Path $p -NoExitOnFailure|ConvertFrom-Json);if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1};exit 0";
    }
    static Process OpenRecorded(string directory, string role) {
        int pid;
        Require(Int32.TryParse(File.ReadAllText(PidFile(directory, role)), out pid) && pid > 0, "Invalid test process identifier.");
        Process process = Process.GetProcessById(pid);
        Require(String.Equals(process.MainModule.FileName, Self, StringComparison.OrdinalIgnoreCase), "Unexpected test process image.");
        return process;
    }
    static void WaitForFiles(string directory) {
        Stopwatch timer = Stopwatch.StartNew();
        while (timer.ElapsedMilliseconds < 8000) {
            int child, descendant;
            try {
                if (Int32.TryParse(File.ReadAllText(PidFile(directory, "child")), out child) && child > 0
                    && Int32.TryParse(File.ReadAllText(PidFile(directory, "descendant")), out descendant) && descendant > 0) return;
            } catch (IOException) { }
            Thread.Sleep(25);
        }
        throw new InvalidOperationException("Controlled child processes did not start.");
    }
    static void StopIfOwned(string directory, string role) {
        try {
            if (!File.Exists(PidFile(directory, role))) return;
            using (Process process = OpenRecorded(directory, role)) {
                if (!process.HasExited) { process.Kill(); process.WaitForExit(4000); }
            }
        } catch { /* Never terminate a process whose identity is uncertain. */ }
    }
    static void AssertExited(Process process, string name) {
        Require(process.WaitForExit(8000), name + " remained running after containment ended.");
    }
    static void RunStop(string directory) {
        bool result = true;
        using (ManualResetEvent stop = new ManualResetEvent(false)) {
            Thread thread = new Thread(() => { result = DznContainedProcess.Run(Self, new string[] { "child", directory }, directory, Payload, 190000, stop); });
            try {
                thread.Start(); WaitForFiles(directory);
                using (Process child = OpenRecorded(directory, "child"))
                using (Process descendant = OpenRecorded(directory, "descendant")) {
                    stop.Set(); Require(thread.Join(10000), "Containment did not stop promptly.");
                    Require(!result, "A stopped operation must not report success.");
                    AssertExited(child, "Child"); AssertExited(descendant, "Descendant");
                }
            } finally { stop.Set(); thread.Join(10000); StopIfOwned(directory, "child"); StopIfOwned(directory, "descendant"); }
        }
    }
    static void RunCrash(string directory) {
        ProcessStartInfo start = new ProcessStartInfo(Self, "driver " + Quote(directory)) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = directory };
        using (Process driver = Process.Start(start)) {
            Require(driver != null, "Test driver did not start.");
            try {
                WaitForFiles(directory);
                using (Process child = OpenRecorded(directory, "child"))
                using (Process descendant = OpenRecorded(directory, "descendant")) {
                    driver.Kill(); Require(driver.WaitForExit(5000), "Test driver did not exit.");
                    AssertExited(child, "Child"); AssertExited(descendant, "Descendant");
                }
            } finally {
                if (!driver.HasExited) { driver.Kill(); driver.WaitForExit(5000); }
                StopIfOwned(directory, "child"); StopIfOwned(directory, "descendant");
            }
        }
    }
    static void RunTimeout(string directory) {
        bool result = true;
        using (ManualResetEvent stop = new ManualResetEvent(false)) {
            Thread thread = new Thread(() => { result = DznContainedProcess.Run(Self, new string[] { "child", directory }, directory, Payload, 3000, stop); });
            try {
                thread.Start(); WaitForFiles(directory);
                using (Process child = OpenRecorded(directory, "child"))
                using (Process descendant = OpenRecorded(directory, "descendant")) {
                    Require(thread.Join(9000), "Timed-out containment did not finish.");
                    Require(!result, "A timed-out operation must not report success.");
                    AssertExited(child, "Child"); AssertExited(descendant, "Descendant");
                }
            } finally { stop.Set(); thread.Join(10000); StopIfOwned(directory, "child"); StopIfOwned(directory, "descendant"); }
        }
    }
    static void RunCompletedParent(string directory) {
        bool result = false;
        using (ManualResetEvent stop = new ManualResetEvent(false)) {
            Thread thread = new Thread(() => { result = DznContainedProcess.Run(Self, new string[] { "completed-parent", directory }, directory, Payload, 12000, stop); });
            try {
                thread.Start(); WaitForFiles(directory);
                using (Process child = OpenRecorded(directory, "child"))
                using (Process descendant = OpenRecorded(directory, "descendant")) {
                    File.WriteAllText(Path.Combine(directory, "release.flag"), "release");
                    Require(thread.Join(10000), "Completed-parent containment did not finish.");
                    Require(result, "A successful parent with cleaned descendants should report success.");
                    AssertExited(child, "Child"); AssertExited(descendant, "Descendant");
                }
            } finally { stop.Set(); thread.Join(10000); StopIfOwned(directory, "child"); StopIfOwned(directory, "descendant"); }
        }
    }
    static int Main(string[] args) {
        try {
            if (args.Length == 2 && args[0] == "descendant") {
                File.WriteAllText(PidFile(args[1], "descendant"), Process.GetCurrentProcess().Id.ToString());
                Thread.Sleep(60000); return 0;
            }
            if (args.Length == 2 && (args[0] == "child" || args[0] == "completed-parent")) {
                Require(Console.In.ReadToEnd() == "local-containment-probe", "Private stdin was not delivered.");
                File.WriteAllText(PidFile(args[1], "child"), Process.GetCurrentProcess().Id.ToString());
                ProcessStartInfo start = new ProcessStartInfo(Self, "descendant " + Quote(args[1])) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = args[1] };
                using (Process descendant = Process.Start(start)) {
                    Require(descendant != null, "Descendant not started.");
                    if (args[0] == "completed-parent") {
                        Stopwatch timer = Stopwatch.StartNew();
                        while (!File.Exists(Path.Combine(args[1], "release.flag")) && timer.ElapsedMilliseconds < 10000) Thread.Sleep(25);
                        return File.Exists(Path.Combine(args[1], "release.flag")) ? 0 : 1;
                    }
                    Thread.Sleep(60000);
                }
                return 0;
            }
            if (args.Length == 2 && args[0] == "normal")
                return Console.In.ReadToEnd() == "local-containment-probe" && Environment.GetEnvironmentVariable("DZN_SYNTHETIC_PARENT_SECRET") == null ? 0 : 1;
            if (args.Length == 3 && args[0] == "handle-probe") {
                Require(Console.In.ReadToEnd() == "local-containment-probe", "Private stdin was not delivered.");
                long value; Require(Int64.TryParse(args[1], out value), "Invalid probe handle.");
                StringBuilder path = new StringBuilder(32768);
                uint length = GetFinalPathNameByHandle(new IntPtr(value), path, (uint)path.Capacity, 0);
                string resolved = path.ToString();
                if (resolved.StartsWith(@"\\?\", StringComparison.Ordinal)) resolved = resolved.Substring(4);
                return length > 0 && String.Equals(resolved, args[2], StringComparison.OrdinalIgnoreCase) ? 1 : 0;
            }
            if (args.Length == 2 && args[0] == "breakaway-probe") {
                Require(Console.In.ReadToEnd() == "local-containment-probe", "Private stdin was not delivered.");
                Startup startup = new Startup(); startup.Size = Marshal.SizeOf(typeof(Startup));
                ProcessInfo attempted;
                // A successful escape is never resumed; terminate it while suspended.
                bool escaped = CreateProcess(Self, new StringBuilder(Quote(Self) + " normal " + Quote(args[1])), IntPtr.Zero, IntPtr.Zero,
                    false, 0x09000004, IntPtr.Zero, args[1], ref startup, out attempted);
                if (!escaped) return Marshal.GetLastWin32Error() == 5 ? 0 : 1;
                try { TerminateProcess(attempted.Process, 1); WaitForSingleObject(attempted.Process, 5000); }
                finally { CloseHandle(attempted.Thread); CloseHandle(attempted.Process); }
                return 1;
            }
            if (args.Length == 2 && args[0] == "driver") {
                using (ManualResetEvent stop = new ManualResetEvent(false))
                    return DznContainedProcess.Run(Self, new string[] { "child", args[1] }, args[1], Payload, 20000, stop) ? 0 : 1;
            }
            Require(args.Length == 4 && args[0] == "suite" && Path.IsPathRooted(args[1]) && Path.IsPathRooted(args[2]) && Path.IsPathRooted(args[3]), "Private test paths are required.");
            string root = args[1], bridge = args[2], dispatch = args[3];
            string stopDirectory = Path.Combine(root, "stop"), crashDirectory = Path.Combine(root, "crash"), timeoutDirectory = Path.Combine(root, "timeout"), completedDirectory = Path.Combine(root, "completed");
            Directory.CreateDirectory(stopDirectory); Directory.CreateDirectory(crashDirectory); Directory.CreateDirectory(timeoutDirectory); Directory.CreateDirectory(completedDirectory);
            string synthetic = Path.Combine(root, "synthetic-handle.txt");
            File.WriteAllText(synthetic, "synthetic only");
            using (ManualResetEvent stop = new ManualResetEvent(false)) {
                Environment.SetEnvironmentVariable("DZN_SYNTHETIC_PARENT_SECRET", "synthetic only");
                using (FileStream executablePin = new FileStream(Self, FileMode.Open, FileAccess.Read, FileShare.Read))
                    Require(DznContainedProcess.Run(Self, new string[] { "normal", stopDirectory }, stopDirectory, Payload, 5000, stop), "Pinned contained execution failed.");
                string powershell = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
                string command = Convert.ToBase64String(Encoding.Unicode.GetBytes("$ErrorActionPreference='Stop';exit 0"));
                Require(DznContainedProcess.Run(powershell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand", command }, stopDirectory, new byte[0], 8000, stop), "Contained PowerShell guard execution failed.");
                string failing = Convert.ToBase64String(Encoding.Unicode.GetBytes("exit 17"));
                Require(!DznContainedProcess.Run(powershell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand", failing }, stopDirectory, new byte[0], 8000, stop), "A failing guard must not report success.");
                string guard = File.ReadAllText(Path.GetFullPath(Path.Combine("scripts", "autodev", "check-windows-host-state.ps1"))).Replace("\r\n", "\n");
                string trusted = GuardCommand(guard, Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles));
                string rejected = GuardCommand(guard, Path.Combine(root, "missing"));
                Require(DznContainedProcess.Run(powershell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand", Convert.ToBase64String(Encoding.Unicode.GetBytes(trusted)) }, stopDirectory, new byte[0], 15000, stop), "Contained ACL guard rejected the protected system path.");
                Require(!DznContainedProcess.Run(powershell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand", Convert.ToBase64String(Encoding.Unicode.GetBytes(rejected)) }, stopDirectory, new byte[0], 15000, stop), "Contained ACL guard accepted an unavailable path.");
                string node = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
                byte[] snapshot = Encoding.UTF8.GetBytes("{\"runner\":\"2026-01-01T00:00:00.000Z\",\"watchdog\":null}");
                Require(!DznContainedProcess.Run(node, new string[] { bridge }, stopDirectory, snapshot, 8000, stop), "An unverified host must not send a snapshot.");
                Require(!DznContainedProcess.Run(node, new string[] { dispatch }, stopDirectory, new byte[0], 15000, stop), "An unverified host must not dispatch a job.");
                SecurityAttributes security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = true };
                using (SafeFileHandle handle = CreateFile(synthetic, 0x80000000, 3, ref security, 3, 0x80, IntPtr.Zero)) {
                    Require(handle != null && !handle.IsInvalid, "Synthetic inheritable file could not be opened.");
                    Require(DznContainedProcess.Run(Self, new string[] { "handle-probe", handle.DangerousGetHandle().ToInt64().ToString(), synthetic }, stopDirectory, Payload, 5000, stop), "An unrelated handle was inherited.");
                }
                Require(DznContainedProcess.Run(Self, new string[] { "breakaway-probe", stopDirectory }, stopDirectory, Payload, 5000, stop), "The child could escape the job or the check was inconclusive.");
                stop.Set(); Require(!DznContainedProcess.Run(Self, new string[] { "normal", stopDirectory }, stopDirectory, Payload, 5000, stop), "A stopped host must not launch a child.");
            }
            RunStop(stopDirectory); RunCrash(crashDirectory); RunTimeout(timeoutDirectory); RunCompletedParent(completedDirectory);
            Console.WriteLine("Windows job containment: normal execution, stop, timeout, completed parent and crash cleanup; environment and handles isolated; breakaway denied.");
            return 0;
        } catch (Exception error) { Console.Error.WriteLine(error.Message); return 1; }
    }
}
