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
using System.Threading.Tasks;

internal sealed class DznRunnerService : ServiceBase {
    const string RunnerSid = "S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350";
    const string GuardHash = "9cf85cde62b9b13afe6090aed2773c1c86ca8005a4d8dc641b4add787e899481";
    const string ReporterHash = "4d9e1cfc8adc6975bb56062b3264501fad100815030914c5c7d887a02683ce40";
    readonly ManualResetEvent stopping = new ManualResetEvent(false);
    Thread monitor;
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
        monitor.Start();
    }

    protected override void OnStop() {
        stopping.Set();
        RequestAdditionalTime(35000);
        try { if (monitor != null && !monitor.Join(35000)) throw new InvalidOperationException("Runner shutdown incomplete."); }
        finally { if (localBroker != null) localBroker.Dispose(); }
    }

    static string Root { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "DZN-Autopilot"); } }
    static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); } }
    static string Guard { get { return Path.Combine(Root, "bin", "check-windows-host-state.ps1"); } }
    static string Reporter { get { return Path.Combine(Root, "bin", "send-windows-service-status.ps1"); } }
    static string Node { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"); } }
    static string SnapshotBridge { get { return Path.Combine(Root, "bin", "runner-snapshot.cjs"); } }
    static string BrokerCredentialReader { get { return Path.Combine(Root, "bin", "get-windows-broker-credential.ps1"); } }

    static string HashText(string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text.Replace("\r\n", "\n"));
        try { using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        finally { Array.Clear(bytes, 0, bytes.Length); }
    }

    static bool RunPowerShell(string arguments, int timeout, out string output) {
        output = null;
        try {
            ProcessStartInfo start = new ProcessStartInfo(PowerShell, arguments) { UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = Root };
            start.EnvironmentVariables.Clear();
            string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            start.EnvironmentVariables["SystemRoot"] = windows;
            start.EnvironmentVariables["WINDIR"] = windows;
            start.EnvironmentVariables["PATH"] = Path.Combine(windows, "System32") + ";" + windows;
            start.EnvironmentVariables["PSModulePath"] = Path.Combine(windows, "System32", "WindowsPowerShell", "v1.0", "Modules");
            using (Process child = Process.Start(start)) {
                if (child == null) return false;
                Task<string> stdout = child.StandardOutput.ReadToEndAsync();
                Task<string> stderr = child.StandardError.ReadToEndAsync();
                if (!child.WaitForExit(timeout)) { try { child.Kill(); } catch { } return false; }
                if (!Task.WaitAll(new Task[] { stdout, stderr }, 2000)) return false;
                output = stdout.Result;
                return child.ExitCode == 0 && output.Length <= 1024 && stderr.Result.Length <= 16384;
            }
        } catch { return false; }
    }

    // The script is checked and executed from the in-memory copy; the fixed
    // files and every parent must satisfy the guard's protected ACL policy.
    static bool GuardPaths(params string[] additionalPaths) {
        try {
            string source = File.ReadAllText(Guard);
            if (HashText(source) != GuardHash) return false;
            string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            string paths = PowerShell + "\n" + Guard + "\n" + Reporter;
            foreach (string path in additionalPaths) paths += "\n" + path;
            string paths64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(paths));
            string command = "$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source64 + "')));"
                + "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + paths64 + "')).Split([char]10);"
                + "foreach($t in $p){$r=(&$g -Path $t -NoExitOnFailure|ConvertFrom-Json);"
                + "if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')";
            string output;
            return RunPowerShell("-NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(command)), 15000, out output)
                && output == "ok";
        } catch { return false; }
    }

    static void ReportBlocked() {
        try {
            if (!GuardPaths() || HashText(File.ReadAllText(Reporter)) != ReporterHash) return;
            string ignored;
            RunPowerShell("-NoProfile -NonInteractive -File \"" + Reporter + "\" -Component runner -State blocked", 15000, out ignored);
        } catch { }
    }

    static string HashFile(string path) {
        using (FileStream stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static string Observation(DateTime? at) {
        return at.HasValue ? "\"" + at.Value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture) + "\"" : "null";
    }

    // Only the runner launches this pinned host bridge. Observations travel on
    // its private stdin; neither credentials nor worker-controlled arguments do.
    static bool SendCombinedSnapshot(DateTime? runner, DateTime? watchdog) {
        try {
            if ((!runner.HasValue && !watchdog.HasValue) || !GuardPaths(Node, SnapshotBridge, BrokerCredentialReader)
                || HashFile(Node) != DznSnapshotPins.NodeSha256 || HashFile(SnapshotBridge) != DznSnapshotPins.BridgeSha256) return false;
            ProcessStartInfo start = new ProcessStartInfo(Node, "\"" + SnapshotBridge + "\"") {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Root,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            start.EnvironmentVariables.Clear();
            string windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
            start.EnvironmentVariables["SystemRoot"] = windows;
            start.EnvironmentVariables["WINDIR"] = windows;
            start.EnvironmentVariables["PATH"] = Path.Combine(windows, "System32") + ";" + windows;
            using (Process child = Process.Start(start)) {
                if (child == null) return false;
                Task<string> stdout = child.StandardOutput.ReadToEndAsync(), stderr = child.StandardError.ReadToEndAsync();
                child.StandardInput.Write("{\"runner\":" + Observation(runner) + ",\"watchdog\":" + Observation(watchdog) + "}");
                child.StandardInput.Close();
                if (!child.WaitForExit(20000)) { try { child.Kill(); } catch { } return false; }
                return Task.WaitAll(new Task[] { stdout, stderr }, 2000) && child.ExitCode == 0
                    && stdout.Result.Length == 0 && stderr.Result.Length == 0;
            }
        } catch { return false; }
    }

    // Cloudflare requests can be metered. A blocked service must not send even
    // a status report until a real no-extra-spend boundary is established.
    static bool StatusSpendingBoundaryVerified() { return false; }

    void Monitor() {
        do {
            if (!stopping.WaitOne(0) && localBroker != null) localBroker.RecordRunnerBlocked();
            if (!stopping.WaitOne(0) && StatusSpendingBoundaryVerified() && localBroker != null) {
                DateTime? runner, watchdog;
                if (localBroker.TryGetBlockedObservations(out runner, out watchdog)) SendCombinedSnapshot(runner, watchdog);
            }
        } while (!stopping.WaitOne(TimeSpan.FromSeconds(60)));
    }

    static int Main() {
        if (Environment.UserInteractive) return 1;
        ServiceBase.Run(new DznRunnerService());
        return 0;
    }
}
