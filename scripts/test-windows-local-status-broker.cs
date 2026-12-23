// Exercises the production broker's fail-closed identity checks as the current
// ordinary user. A real service-to-service test still requires SCM identities.
using System;
using System.Security.Principal;

internal static class LocalStatusBrokerIdentityCheck {
    static int Main() {
        using (WindowsIdentity identity = WindowsIdentity.GetCurrent()) {
            if (identity.User == null || identity.User.Value.StartsWith("S-1-5-80-", StringComparison.Ordinal)) return 2;
        }
        if (DznLocalStatusBroker.SendWatchdogBlockedBeat()) return 3;
        using (var broker = new DznLocalStatusBroker()) {
            DateTime? runner, watchdog;
            broker.RecordRunnerBlocked();
            if (broker.TryGetBlockedObservations(out runner, out watchdog)) return 4;
            try { broker.Start(); return 5; }
            catch (InvalidOperationException) { return 0; }
        }
    }
}
