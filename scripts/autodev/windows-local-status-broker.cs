// Local service-identity channel only. It cannot execute jobs, reserve remote
// usage, publish, report to Cloudflare, or prove that either service is ready.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

internal sealed class DznLocalStatusBroker : IDisposable {
    const string RunnerSid = "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350";
    const string WatchdogSid = "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292";
    const string PipeName = "DZN.Autopilot.Status.v1";
    const string PipePath = @"\\.\pipe\DZN.Autopilot.Status.v1";
    const byte Beat = 0x42, Ack = 0x41;
    readonly object gate = new object();
    NamedPipeServerStream server;
    Thread worker;
    bool stopping;
    long runnerTicks, watchdogTicks;
    DateTime runnerAt, watchdogAt;

    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes { public int Length; public IntPtr Descriptor; [MarshalAs(UnmanagedType.Bool)] public bool Inherit; }
    [StructLayout(LayoutKind.Sequential)]
    struct ServiceStatusProcess {
        public uint Type, State, Controls, Win32Exit, ServiceExit, CheckPoint, WaitHint, ProcessId, Flags;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafePipeHandle CreateNamedPipe(string name, uint openMode, uint pipeMode, uint instances,
        uint outBuffer, uint inBuffer, uint timeout, ref SecurityAttributes security);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out uint pid);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenSCManager(string machine, string database, uint access);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenService(IntPtr manager, string name, uint access);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool QueryServiceStatusEx(IntPtr service, int level, out ServiceStatusProcess status, uint size, out uint needed);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool CloseServiceHandle(IntPtr handle);

    public void Start() {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
            if (identity.User == null || identity.User.Value != RunnerSid) throw new InvalidOperationException("Broker identity unavailable.");
        }
        PipeSecurity acl = new PipeSecurity();
        acl.SetAccessRuleProtection(true, false);
        acl.SetOwner(new SecurityIdentifier(RunnerSid));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(RunnerSid), PipeAccessRights.FullControl, AccessControlType.Allow));
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WatchdogSid),
            PipeAccessRights.ReadData | PipeAccessRights.WriteData | PipeAccessRights.ReadAttributes | PipeAccessRights.WriteAttributes | PipeAccessRights.Synchronize,
            AccessControlType.Allow));
        byte[] descriptor = acl.GetSecurityDescriptorBinaryForm();
        IntPtr memory = Marshal.AllocHGlobal(descriptor.Length);
        try {
            Marshal.Copy(descriptor, 0, memory, descriptor.Length);
            SecurityAttributes attributes = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Descriptor = memory, Inherit = false };
            // First instance blocks pipe squatting; reject remote connections.
            SafePipeHandle handle = CreateNamedPipe(PipePath, 0x40080003, 0x00000008, 1, 128, 128, 1000, ref attributes);
            if (handle == null || handle.IsInvalid) { if (handle != null) handle.Dispose(); throw new IOException("Broker pipe unavailable."); }
            try { server = new NamedPipeServerStream(PipeDirection.InOut, true, false, handle); }
            catch { handle.Dispose(); throw; }
        } finally { Marshal.FreeHGlobal(memory); }
        worker = new Thread(Run) { IsBackground = true, Name = "DZN local status broker" };
        worker.Start();
    }

    public void RecordRunnerBlocked() {
        lock (gate) { if (!stopping && worker != null && worker.IsAlive) { runnerTicks = Stopwatch.GetTimestamp(); runnerAt = DateTime.UtcNow; } }
    }

    // A missing or stale component remains null, so publishing the other
    // component cannot refresh it. Liveness is not a readiness attestation.
    public bool TryGetBlockedObservations(out DateTime? runner, out DateTime? watchdog) {
        lock (gate) {
            runner = null; watchdog = null;
            if (stopping || worker == null || !worker.IsAlive) return false;
            long now = Stopwatch.GetTimestamp(), maximum = 120L * Stopwatch.Frequency;
            if (runnerTicks > 0 && now >= runnerTicks && now - runnerTicks <= maximum) runner = runnerAt;
            if (watchdogTicks > 0 && now >= watchdogTicks && now - watchdogTicks <= maximum) watchdog = watchdogAt;
            return runner.HasValue || watchdog.HasValue;
        }
    }

    void Run() {
        while (true) {
            lock (gate) { if (stopping) return; }
            try {
                server.WaitForConnection();
                string sid = null;
                server.RunAsClient(delegate {
                    using (WindowsIdentity client = WindowsIdentity.GetCurrent(true)) {
                        if (client != null && client.User != null) sid = client.User.Value;
                    }
                });
                if (sid == WatchdogSid) {
                    byte[] message = new byte[1];
                    Task<int> read = server.ReadAsync(message, 0, 1);
                    if (!read.Wait(2000)) { lock (gate) { stopping = true; } server.Dispose(); return; }
                    if (read.Result == 1 && message[0] == Beat) {
                        lock (gate) { if (!stopping) { watchdogTicks = Stopwatch.GetTimestamp(); watchdogAt = DateTime.UtcNow; } }
                        Task write = server.WriteAsync(new byte[] { Ack }, 0, 1);
                        if (!write.Wait(2000)) { lock (gate) { stopping = true; } server.Dispose(); return; }
                    }
                }
            } catch {
                // A broken pipe or failed identity check must not leave a
                // busy loop or retain observations as healthy.
                lock (gate) { stopping = true; }
                try { server.Dispose(); } catch { }
                return;
            }
            try { if (server.IsConnected) server.Disconnect(); }
            catch {
                lock (gate) { stopping = true; }
                try { server.Dispose(); } catch { }
                return;
            }
        }
    }

    static bool IsRunnerService(uint pid) {
        IntPtr manager = IntPtr.Zero, service = IntPtr.Zero;
        try {
            manager = OpenSCManager(null, null, 0x0001); // SC_MANAGER_CONNECT
            if (manager == IntPtr.Zero) return false;
            service = OpenService(manager, "DznAutopilotRunner", 0x0004); // SERVICE_QUERY_STATUS
            if (service == IntPtr.Zero) return false;
            ServiceStatusProcess status; uint needed;
            return QueryServiceStatusEx(service, 0, out status, (uint)Marshal.SizeOf(typeof(ServiceStatusProcess)), out needed)
                && status.State == 4 && status.ProcessId == pid; // SERVICE_RUNNING
        } finally { if (service != IntPtr.Zero) CloseServiceHandle(service); if (manager != IntPtr.Zero) CloseServiceHandle(manager); }
    }

    public static bool SendWatchdogBlockedBeat() {
        try {
            using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
                if (identity.User == null || identity.User.Value != WatchdogSid) return false;
            }
            // Generic write also grants the named-pipe create-instance bit.
            // Ask only for the explicit rights allowed to the watchdog.
            PipeAccessRights access = PipeAccessRights.ReadData | PipeAccessRights.WriteData
                | PipeAccessRights.ReadAttributes | PipeAccessRights.WriteAttributes | PipeAccessRights.Synchronize;
            using (NamedPipeClientStream client = new NamedPipeClientStream(".", PipeName, access,
                PipeOptions.Asynchronous, TokenImpersonationLevel.Impersonation, HandleInheritability.None)) {
                client.Connect(2000);
                uint pid;
                // Do not trust an acknowledgement from a squatted pipe.
                if (!GetNamedPipeServerProcessId(client.SafePipeHandle, out pid) || !IsRunnerService(pid)) return false;
                Task write = client.WriteAsync(new byte[] { Beat }, 0, 1);
                if (!write.Wait(2000)) return false;
                byte[] answer = new byte[1]; Task<int> read = client.ReadAsync(answer, 0, 1);
                return read.Wait(2000) && read.Result == 1 && answer[0] == Ack;
            }
        } catch { return false; }
    }

    public void Dispose() {
        lock (gate) { stopping = true; }
        if (server != null) server.Dispose();
        if (worker != null && !worker.Join(5000)) throw new InvalidOperationException("Broker shutdown incomplete.");
    }
}
