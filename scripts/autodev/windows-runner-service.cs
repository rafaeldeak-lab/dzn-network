// Persistent Windows SCM entry point for the DZN runner. Until the protected
// job controller, spending boundary and publishing adapter are connected, it
// stays blocked and deliberately does not acquire or execute any task. It
// also sends no status requests while the spending boundary is unavailable.
// The installer must use the dedicated NT SERVICE\DznAutopilotRunner identity.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

internal sealed class DznRunnerService : ServiceBase {
    const string RunnerSid = "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350";
    const string GuardHash = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";
    readonly ManualResetEvent stopping = new ManualResetEvent(false);
    Thread monitor, dispatcher;
    DznLocalStatusBroker localBroker;

    DznRunnerService() { ServiceName = "DznAutopilotRunner"; CanStop = true; AutoLog = false; }

    protected override void OnStart(string[] args) {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
            if (identity.User == null || identity.User.Value != RunnerSid) throw new InvalidOperationException("Service identity unavailable.");
        }
        if (args != null && args.Length != 0) throw new InvalidOperationException("Unexpected service arguments.");
        localBroker = new DznLocalStatusBroker();
        localBroker.Start();
        monitor = new Thread(Monitor) { IsBackground = true, Name = "DZN runner" };
        dispatcher = new Thread(DispatchLoop) { IsBackground = true, Name = "DZN dispatcher" };
        monitor.Start();
        dispatcher.Start();
    }

    protected override void OnStop() {
        stopping.Set();
        RequestAdditionalTime(35000);
        try {
            Stopwatch deadline = Stopwatch.StartNew();
            if (monitor != null && !monitor.Join(30000)) throw new InvalidOperationException("Runner shutdown incomplete.");
            int remaining = Math.Max(0, 30000 - (int)Math.Min(30000, deadline.ElapsedMilliseconds));
            if (dispatcher != null && !dispatcher.Join(remaining)) throw new InvalidOperationException("Dispatcher shutdown incomplete.");
        }
        finally { if (localBroker != null) localBroker.Dispose(); }
    }

    static string Root { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "DZN-Autopilot"); } }
    static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); } }
    static string Guard { get { return Path.Combine(Root, "bin", "check-windows-host-state.ps1"); } }
    static string Node { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"); } }
    static string SnapshotBridge { get { return Path.Combine(Root, "bin", "runner-snapshot.cjs"); } }
    static string DispatchBridge { get { return Path.Combine(Root, "bin", "runner-dispatch.cjs"); } }
    static string PublishBridge { get { return Path.Combine(Root, "bin", "runner-publish.cjs"); } }
    static string BrokerCredentialReader { get { return Path.Combine(Root, "bin", "get-windows-broker-credential.ps1"); } }

    static string HashText(string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text.Replace("\r\n", "\n"));
        try { using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        finally { Array.Clear(bytes, 0, bytes.Length); }
    }

    // The script is checked and executed from the in-memory copy; the fixed
    // files and every parent must satisfy the guard's protected ACL policy.
    bool GuardPaths(params string[] additionalPaths) {
        try {
            string source = File.ReadAllText(Guard);
            if (HashText(source) != GuardHash) return false;
            string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            string paths = PowerShell + "\n" + Guard;
            foreach (string path in additionalPaths) paths += "\n" + path;
            string paths64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(paths));
            string command = "$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source64 + "')));"
                + "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + paths64 + "')).Split([char]10);"
                + "foreach($t in $p){$r=(&$g -Path $t -NoExitOnFailure|ConvertFrom-Json);"
                + "if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};exit 0";
            using (FileStream executable = new FileStream(PowerShell, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(executable) != DznSnapshotPins.PowerShellSha256) return false;
                return DznContainedProcess.Run(PowerShell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand",
                    Convert.ToBase64String(Encoding.Unicode.GetBytes(command)) }, Root, new byte[0], 15000, stopping);
            }
        } catch { return false; }
    }

    static string HashFile(Stream stream) {
        using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static string Observation(DateTime? at) {
        return at.HasValue ? "\"" + at.Value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) + "\"" : "null";
    }

    // Only the runner launches this pinned host bridge. Observations travel on
    // its private stdin; neither credentials nor worker-controlled arguments do.
    bool SendCombinedSnapshot(DateTime? runner, DateTime? watchdog) {
        try {
            if ((!runner.HasValue && !watchdog.HasValue) || !GuardPaths(Node, SnapshotBridge, BrokerCredentialReader)) return false;
            using (FileStream node = new FileStream(Node, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream bridge = new FileStream(SnapshotBridge, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream powershell = new FileStream(PowerShell, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(node) != DznSnapshotPins.NodeSha256 || HashFile(bridge) != DznSnapshotPins.BridgeSha256
                    || HashFile(powershell) != DznSnapshotPins.PowerShellSha256) return false;
                byte[] payload = Encoding.UTF8.GetBytes("{\"runner\":" + Observation(runner) + ",\"watchdog\":" + Observation(watchdog) + "}");
                try { return DznContainedProcess.Run(Node, new string[] { SnapshotBridge }, Root, payload, 20000, stopping); }
                finally { Array.Clear(payload, 0, payload.Length); }
            }
        } catch { return false; }
    }

    // This existence check only avoids starting an unnecessary local process.
    // The bridge independently checks the permit's complete ACL chain, fixed
    // contents, service identity and durable request reservation before send.
    static bool StatusPermitPresent() { return File.Exists(Path.Combine(Root, "private", "runner", "status.permit")); }

    // No task or configuration is supplied on stdin or the command line.
    // The dispatcher remains blocked until a protected launcher and spend
    // boundary are actually connected; this call does not assert readiness.
    bool PollProtectedDispatcher() {
        try {
            if (!GuardPaths(Node, DispatchBridge)) return false;
            using (FileStream node = new FileStream(Node, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream bridge = new FileStream(DispatchBridge, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(node) != DznSnapshotPins.NodeSha256 || HashFile(bridge) != DznSnapshotPins.DispatchBridgeSha256) return false;
                return DznContainedProcess.Run(Node, new string[] { DispatchBridge }, Root, new byte[0], 190000, stopping);
            }
        } catch { return false; }
    }

    // The fixed publisher takes no task data from its caller; it selects the
    // protected journal candidate and remains gated inside the bridge.
    bool PollProtectedPublisher() {
        try {
            if (!GuardPaths(Node, PublishBridge)) return false;
            using (FileStream node = new FileStream(Node, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream bridge = new FileStream(PublishBridge, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(node) != DznSnapshotPins.NodeSha256 || HashFile(bridge) != DznSnapshotPins.PublishBridgeSha256) return false;
                return DznContainedProcess.Run(Node, new string[] { PublishBridge }, Root, new byte[0], 190000, stopping);
            }
        } catch { return false; }
    }

    void Monitor() {
        do {
            if (!stopping.WaitOne(0) && localBroker != null) localBroker.RecordRunnerBlocked();
            if (!stopping.WaitOne(0) && StatusPermitPresent() && localBroker != null) {
                DateTime? runner, watchdog;
                if (localBroker.TryGetBlockedObservations(out runner, out watchdog)) SendCombinedSnapshot(runner, watchdog);
            }
        } while (!stopping.WaitOne(TimeSpan.FromSeconds(60)));
    }

    // A long-running job must not delay the independent status loop. The stop
    // event still terminates the bridge's entire contained process tree.
    void DispatchLoop() {
        do {
            if (!stopping.WaitOne(0)) PollProtectedDispatcher();
            if (!stopping.WaitOne(0)) PollProtectedPublisher();
        } while (!stopping.WaitOne(TimeSpan.FromSeconds(60)));
    }

    static int Main() {
        if (Environment.UserInteractive) return 1;
        ServiceBase.Run(new DznRunnerService());
        return 0;
    }
}
