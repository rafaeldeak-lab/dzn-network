using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;

// This fixture addresses only its own randomly named, synthetic credential.
public static class AutodevCredentialBoundaryFixture {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct Credential {
    public uint Flags, Type;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetName;
    [MarshalAs(UnmanagedType.LPWStr)] public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist, AttributeCount;
    public IntPtr Attributes;
    [MarshalAs(UnmanagedType.LPWStr)] public string TargetAlias;
    [MarshalAs(UnmanagedType.LPWStr)] public string UserName;
  }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWriteW(ref Credential credential, uint flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDeleteW(string target, uint type, uint flags);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr credential);
  const string Canary = "DZN_SYNTHETIC_CREDENTIAL_ONLY";
  const uint Generic = 1, Session = 1;

  static string ReadCanary(string target) {
    IntPtr pointer;
    if (!CredReadW(target, Generic, 0, out pointer)) {
      int error = Marshal.GetLastWin32Error();
      if (error == 1168) return "missing";
      return error == 5 || error == 1312 ? "denied" : "error";
    }
    try {
      Credential item = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
      byte[] expected = Encoding.Unicode.GetBytes(Canary);
      if (item.Type != Generic || item.Persist != Session || item.TargetName != target || item.UserName != "synthetic"
        || item.CredentialBlob == IntPtr.Zero || item.CredentialBlobSize != expected.Length) return "mismatch";
      byte[] actual = new byte[expected.Length];
      Marshal.Copy(item.CredentialBlob, actual, 0, actual.Length);
      for (int i = 0; i < expected.Length; i++) if (actual[i] != expected[i]) return "mismatch";
      return "readable";
    } finally { CredFree(pointer); }
  }

  public static int Main(string[] args) {
    if (args.Length < 2 || !Regex.IsMatch(args[1], "^DZN_AUTOPILOT_TEST_[a-f0-9]{32}$")) return 2;
    string target = args[1];
    if (args[0] == "seed" && args.Length == 2) {
      // Refuse to overwrite an existing credential, even under our test prefix.
      if (ReadCanary(target) != "missing") return 3;
      byte[] bytes = Encoding.Unicode.GetBytes(Canary);
      IntPtr blob = Marshal.AllocHGlobal(bytes.Length);
      try {
        Marshal.Copy(bytes, 0, blob, bytes.Length);
        Credential item = new Credential { Type = Generic, TargetName = target, CredentialBlob = blob,
          CredentialBlobSize = (uint)bytes.Length, Persist = Session, UserName = "synthetic" };
        return CredWriteW(ref item, 0) ? 0 : 4;
      } finally { Marshal.FreeHGlobal(blob); }
    }
    if (args[0] == "probe" && args.Length == 3) { File.WriteAllText(args[2], ReadCanary(target)); return 0; }
    if (args[0] == "cleanup" && args.Length == 2) {
      string existing = ReadCanary(target);
      if (existing == "missing") return 0;
      // Do not remove a credential whose contents changed during the test.
      if (existing != "readable") return 5;
      return CredDeleteW(target, Generic, 0) || Marshal.GetLastWin32Error() == 1168 ? 0 : 5;
    }
    return 2;
  }
}
