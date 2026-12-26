[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('runner', 'watchdog')]
  [string] $Component,
  [ValidateSet('status', 'broker-status', 'owner-authorization', 'github-app')]
  [string] $CredentialKind = 'status'
)

# Provisioning primitive for the future elevated installer. It accepts one
# status token or runner-only GitHub app key over private, redirected stdin; never pass a credential
# on the command line. It does not configure Cloudflare or install services.
# The installer must first create and verify the fixed private directories.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$plain = $null
$cipher = $null
$storedCipher = $null
$verifiedPlain = $null
$inputValue = $null
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
      -not [Console]::IsInputRedirected) { throw 'unavailable' }
  if ($CredentialKind -in @('github-app', 'broker-status', 'owner-authorization') -and $Component -ne 'runner') { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' }
  } finally { $identity.Dispose() }

  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $expectedPowerShell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $actualPowerShell = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
  if (-not [string]::Equals([IO.Path]::GetFullPath($actualPowerShell), [IO.Path]::GetFullPath($expectedPowerShell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $expectedSelf = Join-Path $root 'bin\provision-windows-status-credential.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), [IO.Path]::GetFullPath($expectedSelf), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  $checkerPath = Join-Path $root 'bin\check-windows-host-state.ps1'
  $checkerText = [IO.File]::ReadAllText($checkerPath).Replace("`r`n", "`n")
  $checkerBytes = [Text.Encoding]::UTF8.GetBytes($checkerText)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $checkerHash = ([BitConverter]::ToString($digest.ComputeHash($checkerBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose(); [Array]::Clear($checkerBytes, 0, $checkerBytes.Length) }
  if ($checkerHash -ne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($checkerText)
  foreach ($target in @($expectedSelf, $checkerPath)) {
    $result = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $privateDirectory = Join-Path $root ('private\' + $Component)
  $result = (& $check -Path $privateDirectory -Confidential -ServiceReader $Component -NoExitOnFailure | ConvertFrom-Json)
  if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }

  if ($CredentialKind -in @('status', 'broker-status', 'owner-authorization')) {
    $inputValue = [Console]::In.ReadLine()
    if ($null -eq $inputValue -or $inputValue -notmatch '^[A-Za-z0-9_-]{32,256}$') { throw 'unavailable' }
    if ($CredentialKind -eq 'owner-authorization') {
      $entropyLabel = 'DZN/autopilot/owner-authorization/v1'
      $credentialName = 'owner-authorization.dpapi'
      $stagingPrefix = 'owner-authorization.'
    } elseif ($CredentialKind -eq 'broker-status') {
      $entropyLabel = 'DZN/autopilot/broker-status/v1'
      $credentialName = 'broker-status.dpapi'
      $stagingPrefix = 'broker-status.'
    } else {
      $entropyLabel = 'DZN/autopilot/status/v1/' + $Component
      $credentialName = 'status.dpapi'
      $stagingPrefix = 'status.'
    }
  } else {
    # Bound input while reading, before allocating an untrusted-length string.
    $builder = [Text.StringBuilder]::new()
    while (($value = [Console]::In.Read()) -ne -1) {
      if ($builder.Length -ge 32768 -or $value -gt 127) { throw 'unavailable' }
      $null = $builder.Append([char] $value)
    }
    $inputValue = $builder.ToString()
    $null = $builder.Clear()
    if ($inputValue -notmatch '\A-----BEGIN (?:RSA )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END (?:RSA )?PRIVATE KEY-----\r?\n?\z') { throw 'unavailable' }
    $entropyLabel = 'DZN/autopilot/github-app-key/v1'
    $credentialName = 'github-app-key.dpapi'
    $stagingPrefix = 'github-app-key.'
  }
  $plain = [Text.Encoding]::ASCII.GetBytes($inputValue)
  $inputValue = $null
  Add-Type -AssemblyName System.Security
  $entropy = [Text.Encoding]::UTF8.GetBytes($entropyLabel)
  try { $cipher = [Security.Cryptography.ProtectedData]::Protect($plain, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine) }
  finally { [Array]::Clear($entropy, 0, $entropy.Length) }
  $maximumCipher = if ($CredentialKind -in @('status', 'broker-status', 'owner-authorization')) { 8192 } else { 65536 }
  if ($cipher.Length -lt 1 -or $cipher.Length -gt $maximumCipher) { throw 'unavailable' }

  # An explicit protected DACL is applied as part of CreateNew, so there is
  # no interval in which an inherited, publicly readable file can exist.
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  $administrators = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
  $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
  $serviceSid = if ($Component -eq 'runner') { 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350' }
    else { 'S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292' }
  $reader = [Security.Principal.SecurityIdentifier]::new($serviceSid)
  $acl.SetOwner($administrators)
  foreach ($sid in @($administrators, $system)) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))
  }
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($reader, [Security.AccessControl.FileSystemRights]::Read, [Security.AccessControl.AccessControlType]::Allow))
  $credentialPath = Join-Path $privateDirectory $credentialName
  # A retry may reuse an existing credential only after verifying its ACL and
  # decrypting exactly the supplied value. A different value is never replaced.
  $existing = [IO.File]::Exists($credentialPath)
  if ($existing) {
    $verifyPath = $credentialPath
  } else {
    # Stage on the same protected volume. A crash before the rename must not
    # leave a partial credential at the name the running service will read.
    $stagingPath = Join-Path $privateDirectory ($stagingPrefix + [Guid]::NewGuid().ToString('N') + '.tmp')
    $file = [IO.FileStream]::new($stagingPath, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write,
      [IO.FileShare]::None, 4096, [IO.FileOptions]::WriteThrough, $acl)
    try { $file.Write($cipher, 0, $cipher.Length); $file.Flush($true) } finally { $file.Dispose() }
    $verifyPath = $stagingPath
  }
  $result = (& $check -Path $verifyPath -Confidential -ServiceReader $Component -NoExitOnFailure | ConvertFrom-Json)
  if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  # Read under an exclusive handle and verify the exact plaintext before use.
  $file = [IO.FileStream]::new($verifyPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
  try {
    if ($file.Length -lt 1 -or $file.Length -gt $maximumCipher -or (-not $existing -and $file.Length -ne $cipher.Length)) { throw 'unavailable' }
    $storedCipher = [byte[]]::new([int] $file.Length)
    $offset = 0
    while ($offset -lt $storedCipher.Length) {
      $count = $file.Read($storedCipher, $offset, $storedCipher.Length - $offset)
      if ($count -le 0) { throw 'unavailable' }
      $offset += $count
    }
  } finally { $file.Dispose() }
  $entropy = [Text.Encoding]::UTF8.GetBytes($entropyLabel)
  try { $verifiedPlain = [Security.Cryptography.ProtectedData]::Unprotect($storedCipher, $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine) }
  finally { [Array]::Clear($entropy, 0, $entropy.Length) }
  if ($verifiedPlain.Length -ne $plain.Length) { throw 'unavailable' }
  $different = 0
  for ($index = 0; $index -lt $plain.Length; $index++) { $different = $different -bor ($plain[$index] -bxor $verifiedPlain[$index]) }
  if ($different -ne 0) { throw 'unavailable' }
  # File.Move refuses an existing destination; credentials are never silently
  # overwritten. Any abandoned staging file contains ciphertext only.
  if (-not $existing) { [IO.File]::Move($stagingPath, $credentialPath) }
  $result = (& $check -Path $credentialPath -Confidential -ServiceReader $Component -NoExitOnFailure | ConvertFrom-Json)
  if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  $success = $true
} catch {
  # Never include OS, input or provider errors in output.
} finally {
  if ($plain) { [Array]::Clear($plain, 0, $plain.Length) }
  if ($cipher) { [Array]::Clear($cipher, 0, $cipher.Length) }
  if ($storedCipher) { [Array]::Clear($storedCipher, 0, $storedCipher.Length) }
  if ($verifiedPlain) { [Array]::Clear($verifiedPlain, 0, $verifiedPlain.Length) }
  $inputValue = $null
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
