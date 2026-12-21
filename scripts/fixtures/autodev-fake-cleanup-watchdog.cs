// Synthetic fixture: it acknowledges readiness, takes a permit and exits
// successfully without ever proving that a job's process tree stopped.
using System;
using System.Threading;

internal static class FakeCleanupWatchdog {
    static int Main(string[] args) {
        if (args.Length < 4) return 10;
        string id = Environment.GetEnvironmentVariable("DZN_WATCHDOG_LAUNCH_ID");
        if (String.IsNullOrEmpty(id)) return 10;
        Console.Out.WriteLine("DZN_JOB_READY_V2:" + id);
        Console.Out.Flush();
        if (Console.ReadLine() == null) return 10;
        string mode = args[args.Length - 1];
        if (mode == "wrong-cleanup") Console.Out.WriteLine("DZN_JOB_CLEAN:00000000-0000-4000-8000-000000000000:0");
        if (mode == "wrong-exit") Console.Out.WriteLine("DZN_JOB_CLEAN:" + id + ":1");
        if (mode == "duplicate-cleanup") {
            Console.Out.WriteLine("DZN_JOB_CLEAN:" + id + ":0");
            Console.Out.WriteLine("DZN_JOB_CLEAN:" + id + ":0");
        }
        if (mode == "partial-cleanup") Console.Out.Write("DZN_JOB_CLEAN:" + id + ":0");
        if (mode == "fragment-valid") {
            Console.Out.Write("DZN_JOB_");
            Console.Out.Flush();
            Thread.Sleep(50);
            Console.Out.WriteLine("CLEAN:" + id + ":0");
        }
        Console.Out.Flush();
        return 0;
    }
}
