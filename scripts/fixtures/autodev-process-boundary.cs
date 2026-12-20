using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

// Synthetic data only. This fixture is compiled locally for an opt-in test;
// it is not a production worker or a general-purpose process inspection tool.
public static class AutodevProcessBoundaryFixture {
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadProcessMemory(IntPtr process, IntPtr address, byte[] bytes, UIntPtr size, out UIntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  const string Canary = "DZN_SYNTHETIC_PROCESS_CANARY_72";

  public static int Main(string[] args) {
    if (args.Length == 1 && args[0] == "canary") {
      IntPtr address = Marshal.StringToHGlobalAnsi(Canary);
      Console.WriteLine(Process.GetCurrentProcess().Id + ":" + address.ToInt64());
      Console.Out.Flush();
      // The host retains the pipe while testing. EOF also ends the canary if
      // that host unexpectedly exits, so it cannot outlive the test parent.
      Task.Factory.StartNew(() => Console.ReadLine()).Wait(TimeSpan.FromSeconds(30));
      Marshal.FreeHGlobal(address);
      return 0;
    }
    if (args.Length == 1 && args[0] == "supervisor") {
      var info = new ProcessStartInfo(Process.GetCurrentProcess().MainModule.FileName, "canary");
      info.UseShellExecute = false;
      info.CreateNoWindow = true;
      info.RedirectStandardInput = true;
      info.RedirectStandardOutput = true;
      using (Process child = Process.Start(info)) {
        string identity = child.StandardOutput.ReadLine();
        if (string.IsNullOrEmpty(identity)) return 3;
        Console.WriteLine(identity);
        Console.Out.Flush();
        Console.ReadLine();
      }
      return 0;
    }
    if (args.Length != 4 || args[0] != "probe") return 2;
    int pid; long addressValue;
    if (!int.TryParse(args[1], out pid) || !long.TryParse(args[2], out addressValue) || pid < 1 || addressValue < 1) return 2;
    // Ask for each dangerous right separately: a combined request could be
    // denied even when a narrower but still dangerous request is allowed.
    uint[] rights = { 0x0010, 0x0028, 0x0040, 0x0002, 0x0001 }; // Read, write/operation, duplicate, thread, terminate.
    string[] results = new string[rights.Length];
    for (int i = 0; i < rights.Length; i++) {
      IntPtr process = OpenProcess(rights[i], false, pid);
      results[i] = "denied";
      if (process == IntPtr.Zero) continue;
      try {
        results[i] = "opened";
        if (i == 0) {
          byte[] bytes = new byte[Canary.Length]; UIntPtr read;
          bool ok = ReadProcessMemory(process, new IntPtr(addressValue), bytes, (UIntPtr)bytes.Length, out read);
          if (ok && (ulong)read == (ulong)bytes.Length && Encoding.ASCII.GetString(bytes) == Canary) results[i] = "readable";
        }
      } finally { CloseHandle(process); }
    }
    File.WriteAllText(args[3], string.Join(",", results));
    return 0;
  }
}
