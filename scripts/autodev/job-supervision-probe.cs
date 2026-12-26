// Synthetic local feasibility probe. Not a production launcher.
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class JobProbe {
    [StructLayout(LayoutKind.Sequential)] struct Basic {
        public long ProcessTime, JobTime; public uint Flags; public UIntPtr Min, Max;
        public uint Active; public UIntPtr Affinity; public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct Counters { public ulong A, B, C, D, E, F; }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public Basic Basic; public Counters Counters; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X,Y,XSize,YSize,XChars,YChars,Fill,Flags; public ushort Show,Reserved2;
        public IntPtr ReservedPtr, StdIn, StdOut, StdErr;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupEx { public Startup Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Limits info, uint size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref StartupEx startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool waitAll, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr process, out long creation, out long exit, out long kernel, out long user);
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
    static int Main(string[] args) {
        // Observe both handles together. The host is first so a host that has
        // already exited cannot be mistaken for an independent timeout.
        if (args.Length == 4 && args[0] == "--observe-pair") {
            uint pid, hostPid;
            if (!uint.TryParse(args[1], out pid) || pid == 0 || !uint.TryParse(args[2], out hostPid) || hostPid == 0 || pid == hostPid) return 20;
            string[] anchor = args[3].Split(':'); long startTick, startUtc;
            if (anchor.Length != 2 || !long.TryParse(anchor[0], out startTick) || !long.TryParse(anchor[1], out startUtc)
                || startTick <= 0 || startUtc <= 0) return 20;
            IntPtr host = OpenProcess(0x00101000, false, hostPid); if (host == IntPtr.Zero) return 21;
            IntPtr target = OpenProcess(0x00101000, false, pid);
            if (target == IntPtr.Zero) { CloseHandle(host); return 21; }
            try {
                var clock = System.Diagnostics.Stopwatch.StartNew();
                Console.WriteLine("READY"); Console.Out.Flush();
                uint waited = WaitForMultipleObjects(2, new IntPtr[] { host, target }, false, 12000);
                long hostCreated, hostExit, hostKernel, hostUser, workerCreated, workerExit, workerKernel, workerUser;
                if (waited != 1 || !GetProcessTimes(host, out hostCreated, out hostExit, out hostKernel, out hostUser)
                    || !GetProcessTimes(target, out workerCreated, out workerExit, out workerKernel, out workerUser)
                    || hostCreated <= 0 || workerExit <= hostCreated) return 23;
                long nowTick = System.Diagnostics.Stopwatch.GetTimestamp();
                long monotonicMs = (long)((nowTick - startTick) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
                long exitMs = (DateTime.FromFileTimeUtc(workerExit).Ticks - startUtc) / 10000;
                // Fail closed when the wall-clock process timestamp disagrees
                // with monotonic elapsed time, including a delayed observer.
                if (monotonicMs < 0 || exitMs < 0 || Math.Abs(monotonicMs - exitMs) > 300) return 24;
                Console.WriteLine("EXIT:" + clock.ElapsedMilliseconds + ":" + waited + ":" + exitMs + ":" + monotonicMs); Console.Out.Flush();
                return waited == 1 ? 0 : 22;
            } finally { CloseHandle(target); CloseHandle(host); }
        }
        // Synthetic observer holds one process handle while measuring exit;
        // it never signals, modifies, or opens the target with write access.
        if (args.Length == 2 && args[0] == "--observe") {
            uint pid; if (!uint.TryParse(args[1], out pid) || pid == 0) return 20;
            IntPtr target = OpenProcess(0x00100000, false, pid); if (target == IntPtr.Zero) return 21;
            try {
                var clock = System.Diagnostics.Stopwatch.StartNew();
                Console.WriteLine("READY"); Console.Out.Flush();
                uint waited = WaitForSingleObject(target, 12000);
                Console.WriteLine("EXIT:" + clock.ElapsedMilliseconds); Console.Out.Flush();
                return waited == 0 ? 0 : 22;
            } finally { CloseHandle(target); }
        }
        if (args.Length < 3) return 10;
        IntPtr job = IntPtr.Zero, attributes = IntPtr.Zero, jobList = IntPtr.Zero;
        ProcessInfo info = new ProcessInfo(); bool created = false, attributesReady = false;
        try {
            job = CreateJobObject(IntPtr.Zero, null); if (job == IntPtr.Zero) return 11;
            Limits limits = new Limits(); limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits)))) return 12;
            // Supply the Job Object at process creation, rather than creating
            // an unassigned suspended process and attaching it afterwards.
            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            if (size == IntPtr.Zero || size.ToInt64() > 1048576) return 13;
            attributes = Marshal.AllocHGlobal(size);
            if (!InitializeProcThreadAttributeList(attributes, 1, 0, ref size)) return 14;
            attributesReady = true;
            jobList = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobList, job);
            if (!UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x0002000d), jobList, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero)) return 15;
            StartupEx startup = new StartupEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupEx)); startup.Attributes = attributes;
            StringBuilder command = new StringBuilder(Quote(args[0]));
            for (int i = 2; i < args.Length; i++) command.Append(" ").Append(Quote(args[i]));
            // The host keeps this private pipe open. It is never inherited by
            // the suspended worker. EOF therefore also closes the job after a
            // host crash, without relying on the host's event loop.
            ManualResetEvent hostGone = new ManualResetEvent(false);
            Thread watcher = new Thread(() => { try { using (var input = Console.OpenStandardInput()) { while (input.ReadByte() != -1) {} } } finally { hostGone.Set(); } });
            watcher.IsBackground = true; watcher.Start();
            if (hostGone.WaitOne(0)) return 19;
            System.IO.File.WriteAllText(System.IO.Path.Combine(args[1], "clock-anchor.txt"),
                System.Diagnostics.Stopwatch.GetTimestamp().ToString() + ":" + DateTime.UtcNow.Ticks.ToString());
            if (!CreateProcess(args[0], command, IntPtr.Zero, IntPtr.Zero, false, 0x08080004, IntPtr.Zero, args[1], ref startup, out info)) return 16;
            created = true;
            bool inJob;
            if (!IsProcessInJob(info.Process, job, out inJob) || !inJob) return 17;
            // Opt-in fixture only: allow the test to stop the host or this
            // supervisor while the already-assigned process is suspended.
            if (Environment.GetEnvironmentVariable("DZN_JOB_PROBE_PAUSE_BEFORE_RESUME") == "1") {
                System.IO.File.WriteAllText(System.IO.Path.Combine(args[1], "suspended.pid"), info.ProcessId.ToString());
                hostGone.WaitOne(8000);
            }
            if (hostGone.WaitOne(0)) return 19;
            if (ResumeThread(info.Thread) == 0xffffffff) return 18;
            // A deliberately late fixture is used only to prove the test can
            // reject a deadline miss. This probe must never run agent work.
            int limit = Environment.GetEnvironmentVariable("DZN_JOB_PROBE_TEST_LATE") == "1" ? 9000 : 8000;
            hostGone.WaitOne(limit);
            return 0;
        } finally {
            if (created && info.Process != IntPtr.Zero) TerminateProcess(info.Process, 1);
            if (info.Thread != IntPtr.Zero) CloseHandle(info.Thread);
            if (info.Process != IntPtr.Zero) CloseHandle(info.Process);
            if (attributesReady) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (jobList != IntPtr.Zero) Marshal.FreeHGlobal(jobList);
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }
}
