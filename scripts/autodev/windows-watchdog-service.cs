// Windows Service Control Manager program for the persistent DZN watchdog.
// The installer must run it as NT SERVICE\DznAutopilotWatchdog, configure
// recovery and grant only runner-service query/start rights. It does not
// enable Autopilot, authorise work, grant spending or publish code.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Threading;

internal sealed class DznWatchdogService : ServiceBase {
    const string WatchdogSid = "S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292";
    const string GuardHash = "8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f";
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
    static string BundlePin { get { return Path.Combine(Root, "bin", "service-bundle-manifest.sha256"); } }
    static string Node { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"); } }
    static string RecoveryBridge { get { return Path.Combine(Root, "bin", "watchdog-recovery.cjs"); } }
    static string Runner { get { return Path.Combine(Root, "bin", "dzn-autopilot-runner.exe"); } }

    [StructLayout(LayoutKind.Sequential)]
    struct ServiceConfiguration {
        public uint ServiceType, StartType, ErrorControl;
        public IntPtr BinaryPathName, LoadOrderGroup;
        public uint TagId;
        public IntPtr Dependencies, ServiceStartName, DisplayName;
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenSCManager(string machine, string database, uint access);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr OpenService(IntPtr manager, string name, uint access);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool QueryServiceConfig(IntPtr service, IntPtr config, uint size, out uint needed);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool CloseServiceHandle(IntPtr handle);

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
    bool GuardPaths(bool confidentialPermit, params string[] extra) {
        try {
            string source = File.ReadAllText(Guard);
            if (HashText(source) != GuardHash) return false;
            string source64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(source));
            string paths = confidentialPermit ? Permit : PowerShell + "\n" + Guard;
            if (confidentialPermit && extra.Length != 0) return false;
            foreach (string path in extra) paths += "\n" + path;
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
            if (!GuardPaths(true) || !GuardPaths(false, BundlePin)) return false;
            FileInfo info = new FileInfo(Permit);
            string pin = File.ReadAllText(BundlePin, Encoding.ASCII);
            if (pin.Length != 64) return false;
            foreach (char c in pin) if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
            string expected = PermitContents + ":" + pin;
            return info.Exists && info.Length == Encoding.UTF8.GetByteCount(expected)
                && File.ReadAllText(Permit, Encoding.UTF8) == expected;
        } catch { return false; }
    }

    // Query SCM directly with read-only configuration access. Localized sc.exe
    // output and WMI namespace permissions are not trusted as configuration.
    bool RunnerConfigurationValid() {
        IntPtr manager = IntPtr.Zero, service = IntPtr.Zero, memory = IntPtr.Zero;
        try {
            manager = OpenSCManager(null, null, 0x0001); // SC_MANAGER_CONNECT
            if (manager == IntPtr.Zero) return false;
            service = OpenService(manager, "DznAutopilotRunner", 0x0001); // SERVICE_QUERY_CONFIG
            if (service == IntPtr.Zero) return false;
            uint needed;
            if (QueryServiceConfig(service, IntPtr.Zero, 0, out needed) || Marshal.GetLastWin32Error() != 122
                || needed < Marshal.SizeOf(typeof(ServiceConfiguration)) || needed > 65536) return false;
            memory = Marshal.AllocHGlobal((int)needed);
            uint actual;
            if (!QueryServiceConfig(service, memory, needed, out actual) || actual > needed) return false;
            ServiceConfiguration config = (ServiceConfiguration)Marshal.PtrToStructure(memory, typeof(ServiceConfiguration));
            string binary = Marshal.PtrToStringUni(config.BinaryPathName), account = Marshal.PtrToStringUni(config.ServiceStartName);
            return RunnerConfigurationMatches(config.ServiceType, config.StartType, config.ErrorControl, binary, account, Runner);
        } catch { return false; }
        finally {
            if (memory != IntPtr.Zero) Marshal.FreeHGlobal(memory);
            if (service != IntPtr.Zero) CloseServiceHandle(service);
            if (manager != IntPtr.Zero) CloseServiceHandle(manager);
        }
    }

    static bool RunnerConfigurationMatches(uint type, uint start, uint error, string binary, string account, string expectedRunner) {
        return !String.IsNullOrWhiteSpace(expectedRunner) && Path.IsPathRooted(expectedRunner)
            && type == 0x10 && start == 3 && error == 1
            && String.Equals(binary, "\"" + expectedRunner + "\"", StringComparison.OrdinalIgnoreCase)
            && String.Equals(account, @"NT SERVICE\DznAutopilotRunner", StringComparison.OrdinalIgnoreCase);
    }

    // This checks only the pinned runner and SCM configuration. The runner's
    // independent job, local-usage and publishing gates remain authoritative.
    bool RunnerSafetyVerified() {
        try {
            if (!GuardPaths(false, Node, RecoveryBridge) || !RunnerConfigurationValid()) return false;
            using (FileStream node = new FileStream(Node, FileMode.Open, FileAccess.Read, FileShare.Read))
            using (FileStream bridge = new FileStream(RecoveryBridge, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                if (HashFile(node) != DznSnapshotPins.NodeSha256 || HashFile(bridge) != DznSnapshotPins.RecoveryBridgeSha256) return false;
                return DznContainedProcess.Run(Node, new string[] { RecoveryBridge }, Root, new byte[0], 30000, stopping);
            }
        } catch { return false; }
    }

    void Monitor() {
        do {
            try {
                if (!stopping.WaitOne(0)) DznLocalStatusBroker.SendWatchdogBlockedBeat();
                // A missing or unreadable permit never starts the runner. The
                // installer must not create this permit before the owner has
                // authorised activation and all host checks have passed.
                if (!stopping.WaitOne(0) && RecoveryPermitted() && RunnerSafetyVerified() && !stopping.WaitOne(0)) {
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
