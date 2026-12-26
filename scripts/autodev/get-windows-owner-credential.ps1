[CmdletBinding()]
param()

# Fixed service-only credential reader for the owner authorization. It
# writes key bytes only to a redirected private output pipe and produces no
# diagnostics. Worker isolation from the runner identity remains a release gate.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$cipher = $null
$plain = $null
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
      -not [Console]::IsOutputRedirected) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    if ($identity.User.Value -ne 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350') { throw 'unavailable' }
  } finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($powershell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $self = Join-Path $root 'bin\get-windows-owner-credential.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), [IO.Path]::GetFullPath($self), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $checkerPath = Join-Path $root 'bin\check-windows-host-state.ps1'
  $checkerText = [IO.File]::ReadAllText($checkerPath).Replace("`r`n", "`n")
  $checkerBytes = [Text.Encoding]::UTF8.GetBytes($checkerText)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $checkerHash = ([BitConverter]::ToString($digest.ComputeHash($checkerBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose(); [Array]::Clear($checkerBytes, 0, $checkerBytes.Length) }
  if ($checkerHash -ne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($checkerText)
  foreach ($target in @($powershell, $self, $checkerPath)) {
    $result = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $privateDirectory = Join-Path $root 'private\runner'
  $credentialPath = Join-Path $privateDirectory 'owner-authorization.dpapi'
  foreach ($target in @($privateDirectory, $credentialPath)) {
    $result = (& $check -Path $target -Confidential -ServiceReader runner -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  Add-Type -AssemblyName System.ServiceProcess
  $service = [ServiceProcess.ServiceController]::new('DznAutopilotRunner')
  try { $service.Refresh(); if ($service.Status -ne [ServiceProcess.ServiceControllerStatus]::Running) { throw 'unavailable' } }
  finally { $service.Dispose() }
  $file = [IO.FileStream]::new($credentialPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try {
    if ($file.Length -lt 1 -or $file.Length -gt 8192) { throw 'unavailable' }
    $cipher = [byte[]]::new([int] $file.Length)
    $offset = 0
    while ($offset -lt $cipher.Length) {
      $count = $file.Read($cipher, $offset, $cipher.Length - $offset)
      if ($count -le 0) { throw 'unavailable' }
      $offset += $count
    }
  } finally { $file.Dispose() }
  Add-Type -AssemblyName System.Security
  $entropy = [Text.Encoding]::UTF8.GetBytes('DZN/autopilot/owner-authorization/v1')
  try { $plain = [Security.Cryptography.ProtectedData]::Unprotect($cipher, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine) }
  finally { [Array]::Clear($entropy, 0, $entropy.Length) }
  if ($plain.Length -lt 32 -or $plain.Length -gt 256) { throw 'unavailable' }
  if ([Text.Encoding]::ASCII.GetString($plain) -notmatch '^[A-Za-z0-9_-]{32,256}$') { throw 'unavailable' }
  $output = [Console]::OpenStandardOutput()
  $output.Write($plain, 0, $plain.Length)
  $output.Flush()
  $success = $true
} catch {
  # Errors and sensitive data must never reach stdout or stderr.
} finally {
  if ($plain) { [Array]::Clear($plain, 0, $plain.Length) }
  if ($cipher) { [Array]::Clear($cipher, 0, $cipher.Length) }
}
if ($success) { exit 0 }
exit 1
