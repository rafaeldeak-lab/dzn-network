// Windows Service Control Manager program for the persistent DZN watchdog.
// The installer must run it as NT SERVICE\DznAutopilotWatchdog, configure
// recovery and grant only runner-service query/start rights. It does not
// enable Autopilot, authorise work, grant spending or publish code.
using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

internal sealed class DznWatchdogService : ServiceBase {
    const string WatchdogSid = "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292";
    const string GuardHash = "9cf85cde62b9b13afe6090aed2773c1c86ca8005a4d8dc641b4add787e899481";
    const string ReporterHash = "4d9e1cfc8adc6975bb56062b3264501fad100815030914c5c7d887a02683ce40";
    const string PermitContents = "DZN_AUTOPILOT_RUNNER_RECOVERY_V1";
    readonly ManualResetEvent stopping = new ManualResetEvent(false);
    Thread monitor;

    DznWatchdogService() { ServiceName = "DznAutopilotWatchdog"; CanStop = true; AutoLog = false; }

    protected override void OnStart(string[] args) {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
            if (identity.User == null || identity.User.Value != WatchdogSid) throw new InvalidOperationException("Service identity unavailable.");
        }
        if (args != null && args.Length != 0) throw new InvalidOperationException("Unexpected service arguments.");
        monitor = new Thread(Monitor) { IsBackground = true, Name = "DZN watchdog" };
        monitor.Start();
    }

    protected override void OnStop() {
        stopping.Set();
        RequestAdditionalTime(35000);
        if (monitor != null) monitor.Join(35000);
    }

    static string Root { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "DZN-Autopilot"); } }
    static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); } }
    static string Guard { get { return Path.Combine(Root, "bin", "check-windows-host-state.ps1"); } }
    static string Reporter { get { return Path.Combine(Root, "bin", "send-windows-service-status.ps1"); } }
    static string Permit { get { return Path.Combine(Root, "private", "watchdog", "restart.permit"); } }

    static string HashText(string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text.Replace("\r\n", "\n"));
        try { using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        finally { Array.Clear(bytes, 0, bytes.Length); }
    }

    // Only fixed, host-owned paths reach PowerShell. The guard executes from a
    // pinned in-memory copy so replacement of its on-disk file cannot alter it.
    static bool GuardPaths(bool confidentialPermit) {
        try {
            string source = File.ReadAllText(Guard);
            if (HashText(source) != GuardHash) return false;
            string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            string paths = confidentialPermit ? Permit : PowerShell + "\n" + Guard + "\n" + Reporter;
            string paths64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(paths));
            string command = "$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source64 + "')));"
                + "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + paths64 + "')).Split([char]10);"
                + "foreach($t in $p){$a=@{Path=$t;NoExitOnFailure=$true};"
                + (confidentialPermit ? "$a.Confidential=$true;$a.ServiceReader='watchdog';" : "")
                + "$r=(&$g @a|ConvertFrom-Json);if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};[Console]::Write('ok')";
            string output;
            return RunPowerShell("-NoProfile -NonInteractive -EncodedCommand " + Convert.ToBase64String(Encoding.Unicode.GetBytes(command)), 15000, out output)
                && output == "ok";
        } catch { return false; }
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

    static bool RecoveryPermitted() {
        try {
            if (!GuardPaths(true)) return false;
            FileInfo info = new FileInfo(Permit);
            return info.Exists && info.Length == Encoding.UTF8.GetByteCount(PermitContents)
                && File.ReadAllText(Permit, Encoding.UTF8) == PermitContents;
        } catch { return false; }
    }

    // A permit alone cannot prove the runner's isolation, no-spend gate or
    // publishing controls. Keep recovery disabled until the real host can
    // verify those prerequisites and its live health protocol.
    static bool RunnerSafetyVerified() { return false; }

    // Status requests can consume metered Cloudflare resources too. Do not
    // send them while the host's no-extra-spend boundary is unavailable.
    static bool StatusSpendingBoundaryVerified() { return false; }

    static void ReportBlocked() {
        try {
            if (!GuardPaths(false) || HashText(File.ReadAllText(Reporter)) != ReporterHash) return;
            string ignored;
            RunPowerShell("-NoProfile -NonInteractive -File \"" + Reporter + "\" -Component watchdog -State blocked", 15000, out ignored);
        } catch { }
    }

    void Monitor() {
        do {
            try {
                if (!stopping.WaitOne(0)) DznLocalStatusBroker.SendWatchdogBlockedBeat();
                // A missing or unreadable permit never starts the runner. The
                // installer must not create this permit before the owner has
                // authorised activation and all host checks have passed.
                if (!stopping.WaitOne(0) && RunnerSafetyVerified() && RecoveryPermitted() && !stopping.WaitOne(0)) {
                    using (ServiceController runner = new ServiceController("DznAutopilotRunner")) {
                        runner.Refresh();
                        if (runner.Status == ServiceControllerStatus.Stopped) runner.Start();
                    }
                }
            } catch { }
            // SCM status alone does not prove a responsive runner or safe
            // worker cleanup. Remain blocked until the health protocol exists;
            // do not generate metered traffic without spending assurance.
            if (!stopping.WaitOne(0) && StatusSpendingBoundaryVerified()) ReportBlocked();
        } while (!stopping.WaitOne(TimeSpan.FromSeconds(60)));
    }

    static int Main() {
        // Refuse interactive execution instead of displaying a modal service
        // dialog or running monitoring outside the Service Control Manager.
        if (Environment.UserInteractive) return 1;
        ServiceBase.Run(new DznWatchdogService());
        return 0;
    }
}
