// Host-only process containment for the snapshot bridge. The caller must pin
// the executable and script and verify their protected paths before calling.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

internal static class DznContainedProcess {
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
        public long ProcessTime, JobTime; public uint Flags; public UIntPtr Min, Max;
        public uint Active; public UIntPtr Affinity; public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct Counters { public ulong A, B, C, D, E, F; }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public BasicLimits Basic; public Counters Counters; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [StructLayout(LayoutKind.Sequential)] struct Accounting {
        public long TotalUser, TotalKernel, PeriodUser, PeriodKernel;
        public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XChars, YChars, Fill, Flags; public ushort Show, Reserved2;
        public IntPtr ReservedPtr, StdIn, StdOut, StdErr;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct StartupEx { public Startup Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes {
        public int Length; public IntPtr Descriptor; [MarshalAs(UnmanagedType.Bool)] public bool Inherit;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Limits info, uint size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out Accounting info, uint size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref StartupEx startup, out ProcessInfo info);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern SafeFileHandle CreateFile(string name, uint access, uint share, ref SecurityAttributes security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool waitAll, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    static string Quote(string value) {
        StringBuilder result = new StringBuilder("\""); int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { result.Append('\\', slashes * 2 + 1); result.Append(c); }
            else { result.Append('\\', slashes); result.Append(c); }
            slashes = 0;
        }
        result.Append('\\', slashes * 2); result.Append('"'); return result.ToString();
    }

    // The child is created suspended inside a non-inheritable kill-on-close
    // job. Only its stdin and NUL output handles are inherited. Closing the
    // job on a service crash terminates the process tree, without breakaway.
    public static bool Run(string executable, string[] args, string directory, byte[] input, int timeoutMs, WaitHandle stop) {
        if (String.IsNullOrEmpty(executable) || !Path.IsPathRooted(executable) || args == null || args.Length > 8
            || String.IsNullOrEmpty(directory) || !Path.IsPathRooted(directory)
            || input == null || input.Length > 512 || timeoutMs < 1 || timeoutMs > 300000 || stop == null) return false;
        foreach (string arg in args) if (arg == null || arg.Length > 30000 || arg.IndexOf('\0') >= 0) return false;
        IntPtr job = IntPtr.Zero, attributes = IntPtr.Zero, jobList = IntPtr.Zero, handles = IntPtr.Zero, environment = IntPtr.Zero;
        ProcessInfo child = new ProcessInfo(); bool attributesReady = false, created = false, cleaned = false, success = false;
        try {
            if (stop.WaitOne(0)) return false;
            using (AnonymousPipeServerStream pipe = new AnonymousPipeServerStream(PipeDirection.Out, HandleInheritability.Inheritable, 1024)) {
                SecurityAttributes security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = true };
                using (SafeFileHandle nul = CreateFile("NUL", 0x40000000, 3, ref security, 3, 0x80, IntPtr.Zero)) {
                    if (nul == null || nul.IsInvalid) return false;
                    job = CreateJobObject(IntPtr.Zero, null);
                    if (job == IntPtr.Zero) return false;
                    Limits limits = new Limits(); limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                    if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits)))) return false;
                    IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
                    if (size == IntPtr.Zero || size.ToInt64() > 1048576) return false;
                    attributes = Marshal.AllocHGlobal(size);
                    if (!InitializeProcThreadAttributeList(attributes, 2, 0, ref size)) return false;
                    attributesReady = true;
                    jobList = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobList, job);
                    handles = Marshal.AllocHGlobal(IntPtr.Size * 2);
                    Marshal.WriteIntPtr(handles, 0, pipe.ClientSafePipeHandle.DangerousGetHandle());
                    Marshal.WriteIntPtr(handles, IntPtr.Size, nul.DangerousGetHandle());
                    if (!UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x0002000d), jobList, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero)
                        || !UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x00020002), handles, new IntPtr(IntPtr.Size * 2), IntPtr.Zero, IntPtr.Zero)) return false;
                    StartupEx startup = new StartupEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupEx)); startup.Attributes = attributes;
                    startup.Startup.Flags = 0x100; // STARTF_USESTDHANDLES
                    startup.Startup.StdIn = pipe.ClientSafePipeHandle.DangerousGetHandle();
                    startup.Startup.StdOut = nul.DangerousGetHandle(); startup.Startup.StdErr = nul.DangerousGetHandle();
                    string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
                    string variables = "PATH=" + Path.Combine(windows, "System32") + ";" + windows
                        + "\0PSModulePath=" + Path.Combine(windows, "System32", "WindowsPowerShell", "v1.0", "Modules")
                        + "\0SystemRoot=" + windows + "\0WINDIR=" + windows + "\0\0";
                    environment = Marshal.StringToHGlobalUni(variables);
                    StringBuilder command = new StringBuilder(Quote(executable));
                    foreach (string arg in args) command.Append(" ").Append(Quote(arg));
                    if (command.Length > 32766) return false;
                    // EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW |
                    // CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED
                    if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080404, environment, directory, ref startup, out child)) return false;
                    created = true;
                    bool inside;
                    if (!IsProcessInJob(child.Process, job, out inside) || !inside) return false;
                    pipe.DisposeLocalCopyOfClientHandle();
                    pipe.Write(input, 0, input.Length); pipe.Flush(); pipe.Dispose();
                    if (stop.WaitOne(0) || ResumeThread(child.Thread) == 0xffffffff) return false;
                    uint result = WaitForMultipleObjects(2, new IntPtr[] { stop.SafeWaitHandle.DangerousGetHandle(), child.Process }, false, (uint)timeoutMs);
                    uint exitCode;
                    success = result == 1 && !stop.WaitOne(0) && GetExitCodeProcess(child.Process, out exitCode) && exitCode == 0;
                    if (!TerminateJobObject(job, 1)) return false;
                    Stopwatch clock = Stopwatch.StartNew();
                    while (clock.ElapsedMilliseconds < 4000) {
                        Accounting accounting;
                        if (!QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) return false;
                        if (accounting.ActiveProcesses == 0) { cleaned = true; break; }
                        Thread.Sleep(20);
                    }
                    return cleaned && success && !stop.WaitOne(0);
                }
            }
        } catch { return false; }
        finally {
            if (created && !cleaned && job != IntPtr.Zero) TerminateJobObject(job, 1);
            if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
            if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
            if (attributesReady) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (jobList != IntPtr.Zero) Marshal.FreeHGlobal(jobList);
            if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
            if (environment != IntPtr.Zero) Marshal.FreeHGlobal(environment);
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }
}
