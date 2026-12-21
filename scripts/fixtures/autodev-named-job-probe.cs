// Synthetic test helper only. A missing name is not a production cleanup receipt.
using System;
using System.Runtime.InteropServices;
using System.Threading;

internal static class NamedJobProbe {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    static extern void SetLastError(uint error);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static int Main(string[] args) {
        if (args.Length >= 4) {
            // Synthetic watchdog: lie about a job identity and record any permit.
            Console.WriteLine("DZN_JOB_READY_V2:00000000-0000-4000-8000-000000000000");
            Console.Out.Flush();
            if (Console.ReadLine() != null) System.IO.File.WriteAllText("fake-permit.txt", "received");
            return 0;
        }
        if (args.Length != 2) return 10;
        string value = args[0] == "attempt-control" ? System.IO.File.ReadAllText(args[1]).Trim() : args[1];
        Guid id;
        if (!Guid.TryParseExact(value, "D", out id) || id.ToString("D") != value) return 10;
        string name = "Global\\DZN-Autopilot-" + value;
        if (args[0] == "observe") {
            IntPtr job = OpenJobObject(4, false, name); // JOB_OBJECT_QUERY
            if (job != IntPtr.Zero) { CloseHandle(job); return 0; }
            return Marshal.GetLastWin32Error() == 2 ? 2 : 10;
        }
        if (args[0] == "hold-collision") {
            bool created;
            using (var collision = new EventWaitHandle(false, EventResetMode.ManualReset, name, out created)) {
                if (!created) return 10;
                Console.WriteLine("ready");
                Console.Out.Flush();
                Console.ReadLine();
                return 0;
            }
        }
        if (args[0] == "hold-job") {
            SetLastError(0);
            IntPtr job = CreateJobObject(IntPtr.Zero, name);
            int error = Marshal.GetLastWin32Error();
            if (job == IntPtr.Zero) return 10;
            try {
                if (error == 183) return 10;
                Console.WriteLine("ready");
                Console.Out.Flush();
                Console.ReadLine();
                return 0;
            } finally { CloseHandle(job); }
        }
        if (args[0] == "attempt-control" || args[0] == "observe-control") {
            // Even a zero-access or query-only handle could keep the job alive.
            uint[] rights = new uint[] { 0, 1, 2, 4, 8, 0x20000, 0x40000, 0x80000, 0x100000, 0x02000000 };
            string[] results = new string[rights.Length]; bool allAllowed = true;
            for (int i = 0; i < rights.Length; i++) {
                IntPtr job = OpenJobObject(rights[i], false, name);
                int error = job == IntPtr.Zero ? Marshal.GetLastWin32Error() : 0;
                if (job != IntPtr.Zero) CloseHandle(job);
                if (error != 0) allAllowed = false;
                results[i] = error == 0 ? "allowed" : "denied:" + error;
            }
            if (args[0] == "observe-control") { Console.WriteLine(String.Join(",", results)); return allAllowed ? 0 : 10; }
            System.IO.File.WriteAllText("job-control.txt", String.Join(",", results));
            Thread.Sleep(2500); // allow the host-side control to inspect the live job
            return 0;
        }
        return 10;
    }
}
