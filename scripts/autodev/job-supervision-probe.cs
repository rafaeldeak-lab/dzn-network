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
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref Limits info, uint size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr p, IntPtr t, bool inherit, uint flags, IntPtr env, string cwd, ref Startup startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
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
        if (args.Length < 3) return 10;
        IntPtr job = IntPtr.Zero; ProcessInfo info = new ProcessInfo(); bool assigned = false;
        try {
            job = CreateJobObject(IntPtr.Zero, null); if (job == IntPtr.Zero) return 11;
            Limits limits = new Limits(); limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits)))) return 12;
            Startup startup = new Startup(); startup.Size = Marshal.SizeOf(typeof(Startup));
            StringBuilder command = new StringBuilder(Quote(args[0]));
            for (int i = 2; i < args.Length; i++) command.Append(" ").Append(Quote(args[i]));
            if (!CreateProcess(args[0], command, IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero, args[1], ref startup, out info)) return 13;
            if (!AssignProcessToJobObject(job, info.Process)) return 14;
            assigned = true;
            if (ResumeThread(info.Thread) == 0xffffffff) return 15;
            // The host keeps this private pipe open. It is never inherited by
            // the suspended worker. EOF therefore also closes the job after a
            // host crash, without relying on the host's event loop.
            ManualResetEvent hostGone = new ManualResetEvent(false);
            Thread watcher = new Thread(() => { try { using (var input = Console.OpenStandardInput()) { while (input.ReadByte() != -1) {} } } finally { hostGone.Set(); } });
            watcher.IsBackground = true; watcher.Start();
            hostGone.WaitOne(8000); // synthetic maximum; never an agent run
            return 0;
        } finally {
            if (!assigned && info.Process != IntPtr.Zero) TerminateProcess(info.Process, 1);
            if (info.Thread != IntPtr.Zero) CloseHandle(info.Thread);
            if (info.Process != IntPtr.Zero) CloseHandle(info.Process);
            if (job != IntPtr.Zero) CloseHandle(job);
        }
    }
}
