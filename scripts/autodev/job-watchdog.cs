// Host-only Windows worker supervisor. This adapter is not a complete runner:
// binary provenance, filesystem isolation, spend enforcement and release
// authorization must be provided independently by a trusted host.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class JobWatchdog {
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
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X,Y,XSize,YSize,XChars,YChars,Fill,Flags; public ushort Show,Reserved2;
        public IntPtr ReservedPtr, StdIn, StdOut, StdErr;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupEx { public Startup Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll")] static extern void SetLastError(uint error);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Limits info, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out Accounting info, uint size, IntPtr returned);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref StartupEx startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool waitAll, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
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
    static long NowMs() { return (DateTime.UtcNow.Ticks - 621355968000000000L) / 10000; }
    // Codes 0-4 mean cleanup was confirmed: 0 success, 1 worker failure,
    // 2 host disconnect, 3 deadline, 4 expired usage permit.
    static int Main(string[] args) {
        long deadline, initialExpiry;
        if (args.Length < 4 || !long.TryParse(args[0], out deadline) || !long.TryParse(args[1], out initialExpiry)
            || deadline <= NowMs() || deadline - NowMs() > 300000 || initialExpiry <= NowMs()
            || initialExpiry - NowMs() > 2500 || !System.IO.Path.IsPathRooted(args[2]) || !System.IO.Path.IsPathRooted(args[3])) return 10;
        string launchId = Environment.GetEnvironmentVariable("DZN_WATCHDOG_LAUNCH_ID");
        // Never expose the host correlation identifier to the sandboxed child.
        Environment.SetEnvironmentVariable("DZN_WATCHDOG_LAUNCH_ID", null);
        string jobName = null;
        if (launchId != null) {
            Guid parsed;
            if (!Guid.TryParseExact(launchId, "D", out parsed) || parsed.ToString("D") != launchId
                || launchId[14] != '4' || "89ab".IndexOf(launchId[19]) < 0) return 10;
            jobName = "Global\\DZN-Autopilot-" + launchId;
        }
        IntPtr job = IntPtr.Zero, attributes = IntPtr.Zero, jobList = IntPtr.Zero;
        ProcessInfo info = new ProcessInfo(); bool attributesReady = false, created = false, cleaned = false;
        int outcome = 10;
        try {
            SetLastError(0);
            job = CreateJobObject(IntPtr.Zero, jobName);
            int createError = Marshal.GetLastWin32Error();
            if (job == IntPtr.Zero || (jobName != null && createError == 183)) return 10;
            Limits limits = new Limits(); limits.Basic.Flags = 0x2000;
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits)))) return 10;
            IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            if (size == IntPtr.Zero || size.ToInt64() > 1048576) return 10;
            attributes = Marshal.AllocHGlobal(size);
            if (!InitializeProcThreadAttributeList(attributes, 1, 0, ref size)) return 10;
            attributesReady = true; jobList = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobList, job);
            if (!UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x0002000d), jobList, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero)) return 10;
            StartupEx startup = new StartupEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupEx)); startup.Attributes = attributes;
            StringBuilder command = new StringBuilder(Quote(args[3]));
            for (int i = 4; i < args.Length; i++) command.Append(" ").Append(Quote(args[i]));
            {
                // The background reader may observe EOF during process exit;
                // leave this event to OS cleanup so it cannot signal a disposed handle.
                ManualResetEvent hostGone = new ManualResetEvent(false);
                AutoResetEvent permit = new AutoResetEvent(false);
                long permittedUntil = 0;
                Thread watcher = new Thread(() => {
                    try { using (var input = Console.OpenStandardInput()) {
                        int value; StringBuilder message = new StringBuilder();
                        while ((value = input.ReadByte()) != -1) {
                            if (value == 10) {
                                long expiry, now = NowMs();
                                if (message.Length == 0 || !long.TryParse(message.ToString(), out expiry)
                                    || expiry <= now || expiry - now > 2500) break;
                                Interlocked.Exchange(ref permittedUntil, expiry); permit.Set(); message.Length = 0;
                            } else {
                                if (value < 48 || value > 57 || message.Length >= 16) break;
                                message.Append((char)value);
                            }
                        }
                    } } catch { } finally { hostGone.Set(); }
                });
                watcher.IsBackground = true; watcher.Start();
                if (hostGone.WaitOne(0) || deadline <= NowMs()) return 10;
                if (!CreateProcess(args[3], command, IntPtr.Zero, IntPtr.Zero, false, 0x08080004, IntPtr.Zero, args[2], ref startup, out info)) return 10;
                created = true;
                bool inJob; if (!IsProcessInJob(info.Process, job, out inJob) || !inJob || hostGone.WaitOne(0) || deadline <= NowMs()) return 10;
                // The host must not authorize a named launch until the job is
                // configured and the initial child is suspended inside it.
                // Version 2 announces support for the later cleanup frame.
                // Older hosts reject this frame instead of running with a
                // mismatched watchdog protocol.
                if (jobName != null) { Console.Out.WriteLine("DZN_JOB_READY_V2:" + launchId); Console.Out.Flush(); }
                // The initial host authorization must arrive while the worker
                // is still suspended and must not outlive its original check.
                long initialRemaining = Math.Min(initialExpiry, deadline) - NowMs();
                if (initialRemaining <= 0 || initialRemaining > 2500) return 10;
                uint initialWait = WaitForMultipleObjects(2, new IntPtr[] { hostGone.SafeWaitHandle.DangerousGetHandle(), permit.SafeWaitHandle.DangerousGetHandle() }, false, (uint)initialRemaining);
                if (initialWait != 1 || hostGone.WaitOne(0) || Interlocked.Read(ref permittedUntil) != initialExpiry
                    || initialExpiry <= NowMs() || deadline <= NowMs()) return 10;
                if (ResumeThread(info.Thread) == 0xffffffff) return 10;
                long remaining = deadline - NowMs();
                long firstPermitRemaining = initialExpiry - NowMs();
                if (remaining <= 0 || remaining > 300000 || firstPermitRemaining <= 0 || firstPermitRemaining > 2500) outcome = 3;
                else {
                    var monotonic = System.Diagnostics.Stopwatch.StartNew();
                    long permitDeadline = firstPermitRemaining, runtimeDeadline = remaining;
                    while (true) {
                        long runtimeLeft = runtimeDeadline - monotonic.ElapsedMilliseconds;
                        long permitLeft = permitDeadline - monotonic.ElapsedMilliseconds;
                        if (runtimeLeft <= 0) { outcome = 3; break; }
                        if (permitLeft <= 0) { outcome = 4; break; }
                        uint waited = WaitForMultipleObjects(3, new IntPtr[] { hostGone.SafeWaitHandle.DangerousGetHandle(), info.Process, permit.SafeWaitHandle.DangerousGetHandle() }, false, (uint)Math.Min(runtimeLeft, permitLeft));
                        if (waited == 0) { outcome = 2; break; }
                        if (monotonic.ElapsedMilliseconds >= runtimeDeadline) { outcome = 3; break; }
                        if (monotonic.ElapsedMilliseconds >= permitDeadline) { outcome = 4; break; }
                        if (waited == 1) { uint code; outcome = GetExitCodeProcess(info.Process, out code) && code == 0 ? 0 : 1; break; }
                        if (waited == 2) {
                            long permitRemaining = Interlocked.Read(ref permittedUntil) - NowMs();
                            if (permitRemaining <= 0 || permitRemaining > 2500) { outcome = 4; break; }
                            permitDeadline = monotonic.ElapsedMilliseconds + permitRemaining; continue;
                        }
                        if (waited != 0x102) break;
                    }
                }
                if (!TerminateJobObject(job, 1)) return 10;
                var clock = System.Diagnostics.Stopwatch.StartNew();
                while (clock.ElapsedMilliseconds < 4000) {
                    Accounting accounting;
                    if (!QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero)) return 10;
                    if (accounting.ActiveProcesses == 0) { cleaned = true; break; }
                    Thread.Sleep(20);
                }
                if (!cleaned || outcome < 0 || outcome > 4) return 10;
                // This private frame is emitted only after the job reports no
                // active processes. It is not durable crash-recovery proof.
                if (jobName != null) { Console.Out.WriteLine("DZN_JOB_CLEAN:" + launchId + ":" + outcome); Console.Out.Flush(); }
                return outcome;
            }
        } finally {
            if (created && !cleaned && job != IntPtr.Zero) TerminateJobObject(job, 1);
            if (info.Thread != IntPtr.Zero) CloseHandle(info.Thread);
            if (info.Process != IntPtr.Zero) CloseHandle(info.Process);
            if (attributesReady) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (jobList != IntPtr.Zero) Marshal.FreeHGlobal(jobList);
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }
}
