[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('runner', 'watchdog')]
  [string] $Component,
  [Parameter(Mandatory = $true)]
  [ValidateSet('ready', 'active', 'blocked')]
  [string] $State
)

# This program is intended to run only as the corresponding Windows service.
# Credentials are decrypted and used in this process; they are never returned,
# written to stdout, placed on the command line, or inherited by a worker.
# Installation and the independent network/spend boundary are separate gates.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$plain = $null
$cipher = $null
$token = $null
$response = $null
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'unavailable' }
  # This legacy script cannot access the runner-owned reservation journal as
  # both service identities. Never send an unreserved request: a protected
  # cross-service reservation broker is required before it can be enabled.
  throw 'reservation broker unavailable'
  $serviceName = if ($Component -eq 'runner') { 'DznAutopilotRunner' } else { 'DznAutopilotWatchdog' }
  $serviceSid = if ($Component -eq 'runner') { 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350' }
    else { 'S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    # A shared LocalSystem token can contain a service SID as a group while
    # still reading both credentials. Require the distinct virtual account.
    if ($identity.User.Value -ne $serviceSid) { throw 'unavailable' }
  } finally { $identity.Dispose() }

  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $expectedPowerShell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $actualPowerShell = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
  if (-not [string]::Equals([IO.Path]::GetFullPath($actualPowerShell), [IO.Path]::GetFullPath($expectedPowerShell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $expectedSelf = Join-Path $root 'bin\send-windows-service-status.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), [IO.Path]::GetFullPath($expectedSelf), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  # Load the exact checked ACL verifier into memory. Never execute a changed
  # verifier from disk after checking its digest.
  $checkerPath = Join-Path $root 'bin\check-windows-host-state.ps1'
  $checkerText = [IO.File]::ReadAllText($checkerPath).Replace("`r`n", "`n")
  $checkerBytes = [Text.Encoding]::UTF8.GetBytes($checkerText)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $checkerHash = ([BitConverter]::ToString($digest.ComputeHash($checkerBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose(); [Array]::Clear($checkerBytes, 0, $checkerBytes.Length) }
  if ($checkerHash -ne '9cf85cde62b9b13afe6090aed2773c1c86ca8005a4d8dc641b4add787e899481') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($checkerText)
  $privateDirectory = Join-Path $root ('private\' + $Component)
  $credentialPath = Join-Path $privateDirectory 'status.dpapi'
  foreach ($target in @($expectedSelf, $checkerPath)) {
    $result = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  foreach ($target in @($privateDirectory, $credentialPath)) {
    $result = (& $check -Path $target -Confidential -ServiceReader $Component -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }

  Add-Type -AssemblyName System.ServiceProcess
  $service = [ServiceProcess.ServiceController]::new($serviceName)
  try { $service.Refresh(); if ($service.Status -ne [ServiceProcess.ServiceControllerStatus]::Running) { throw 'unavailable' } }
  finally { $service.Dispose() }

  # Hold the encrypted file without write/delete sharing while loading it.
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
  $entropy = [Text.Encoding]::UTF8.GetBytes('DZN/autopilot/status/v1/' + $Component)
  try { $plain = [Security.Cryptography.ProtectedData]::Unprotect($cipher, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine) }
  finally { [Array]::Clear($entropy, 0, $entropy.Length) }
  if ($plain.Length -lt 32 -or $plain.Length -gt 256) { throw 'unavailable' }
  $token = [Text.Encoding]::ASCII.GetString($plain)
  if ($token -notmatch '^[A-Za-z0-9_-]{32,256}$') { throw 'unavailable' }

  $request = [Net.HttpWebRequest]::Create('https://dayz-network.com/api/owner/autopilot-status')
  $request.Method = 'POST'; $request.AllowAutoRedirect = $false; $request.Timeout = 5000; $request.ReadWriteTimeout = 5000
  $request.ContentType = 'application/json'; $request.Headers['Authorization'] = 'Bearer ' + $token
  $request.Headers['x-dzn-autopilot-component'] = $Component
  $body = [Text.Encoding]::UTF8.GetBytes('{"state":"' + $State + '"}')
  $request.ContentLength = $body.Length
  $stream = $request.GetRequestStream()
  try { $stream.Write($body, 0, $body.Length) } finally { $stream.Dispose(); [Array]::Clear($body, 0, $body.Length) }
  $response = $request.GetResponse()
  if ([int] $response.StatusCode -ne 200) { throw 'unavailable' }
  $success = $true
} catch {
  # Provider and OS errors are deliberately not printed; they can contain
  # sensitive request data. The caller receives only a failed status.
} finally {
  if ($response) { $response.Dispose() }
  if ($plain) { [Array]::Clear($plain, 0, $plain.Length) }
  if ($cipher) { [Array]::Clear($cipher, 0, $cipher.Length) }
  $token = $null
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'
exit 1
