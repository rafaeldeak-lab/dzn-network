// Windows Service Control Manager program for the persistent DZN watchdog.
// The installer must run it as NT SERVICE\DznAutopilotWatchdog, configure
// recovery and grant only runner-service query/start rights. It does not
// enable Autopilot, authorise work, grant spending or publish code.
using System;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

internal sealed class DznWatchdogService : ServiceBase {
    const string WatchdogSid = "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292";
    const string GuardHash = "9cf85cde62b9b13afe6090aed2773c1c86ca8005a4d8dc641b4add787e899481";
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
        if (monitor != null && !monitor.Join(35000)) throw new InvalidOperationException("Watchdog shutdown incomplete.");
    }

    static string Root { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "DZN-Autopilot"); } }
    static string PowerShell { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "System32", "WindowsPowerShell", "v1.0", "powershell.exe"); } }
    static string Guard { get { return Path.Combine(Root, "bin", "check-windows-host-state.ps1"); } }
    static string Permit { get { return Path.Combine(Root, "private", "watchdog", "restart.permit"); } }

    static string HashText(string text) {
        byte[] bytes = Encoding.UTF8.GetBytes(text.Replace("\r\n", "\n"));
        try { using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant(); }
        finally { Array.Clear(bytes, 0, bytes.Length); }
    }

    static string HashFile(Stream stream) {
        using (SHA256 hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    // Only fixed, host-owned paths reach PowerShell. The guard executes from a
    // pinned in-memory copy so replacement of its on-disk file cannot alter it.
    bool GuardPaths(bool confidentialPermit) {
        try {
            string source = File.ReadAllText(Guard);
            if (HashText(source) != GuardHash) return false;
            string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            string paths = confidentialPermit ? Permit : PowerShell + "\n" + Guard;
            string paths64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(paths));
            string command = "$ErrorActionPreference='Stop';$g=[ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source64 + "')));"
                + "$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + paths64 + "')).Split([char]10);"
                + "foreach($t in $p){$a=@{Path=$t;NoExitOnFailure=$true};"
                + (confidentialPermit ? "$a.Confidential=$true;$a.ServiceReader='watchdog';" : "")
                + "$r=(&$g @a|ConvertFrom-Json);if(-not $r.ok -or $r.reason -ne 'protected_acl_observed'){exit 1}};exit 0";
            using (FileStream executable = new FileStream(PowerShell, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(executable) != DznSnapshotPins.PowerShellSha256) return false;
                return DznContainedProcess.Run(PowerShell, new string[] { "-NoProfile", "-NonInteractive", "-EncodedCommand",
                    Convert.ToBase64String(Encoding.Unicode.GetBytes(command)) }, Root, new byte[0], 15000, stopping);
            }
        } catch { return false; }
    }

    bool RecoveryPermitted() {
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
