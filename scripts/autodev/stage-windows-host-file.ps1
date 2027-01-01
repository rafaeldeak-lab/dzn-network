[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $Source,
  [Parameter(Mandatory = $true)] [string] $Target,
  [Parameter(Mandatory = $true)] [ValidatePattern('^[a-f0-9]{64}$')] [string] $Sha256,
  [Parameter(Mandatory = $true)] [long] $Size
)

# One-file staging primitive for an authenticated future installer. Arguments
# are file metadata, never credentials. The installer must authenticate this
# script and its manifest before calling it. No service or flag is changed.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$success = $false
$stagingPath = $null
$targetDirectory = $null
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
      $Source -notmatch '^[A-Za-z]:\\' -or $Source.Substring(2).Contains(':') -or
      $Source -match '[\x00-\x1f]' -or $Size -lt 1 -or $Size -gt 68719476736) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' }
  } finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $expectedPowerShell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($expectedPowerShell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  # Only the fixed service binaries, model and offline runtime can be staged.
  $binNames = @('check-windows-host-state.ps1', 'send-windows-service-status.ps1',
    'provision-windows-status-credential.ps1', 'provision-windows-credential-bundle.ps1', 'provision-windows-status-permit.ps1', 'provision-windows-recovery-permit.ps1', 'register-windows-services.ps1', 'get-windows-github-app-key.ps1', 'get-windows-broker-credential.ps1', 'get-windows-owner-credential.ps1', 'offline-proposal-worker.mjs', 'job-watchdog.exe',
    'dzn-autopilot-runner.exe', 'dzn-autopilot-watchdog.exe', 'runner-host.mjs', 'watchdog-host.mjs', 'runner-snapshot.cjs', 'runner-dispatch.cjs', 'runner-publish.cjs', 'watchdog-recovery.cjs', 'offline-runtime-manifest.json', 'offline-runtime-manifest.sha256', 'service-bundle-manifest.json', 'service-bundle-manifest.sha256')
  $parts = $Target -split '\\'
  if ($parts.Count -ne 2 -or $parts[1] -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' -or
      $parts[1] -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') { throw 'unavailable' }
  $valid = ($parts[0] -ceq 'bin' -and $parts[1] -cin $binNames) -or
    ($parts[0] -ceq 'runtime' -and ($parts[1] -ceq 'llama-cli.exe' -or $parts[1] -cmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.dll$')) -or
    ($parts[0] -ceq 'model' -and $parts[1] -ceq 'model.gguf')
  if (-not $valid) { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $targetDirectory = [IO.Path]::GetFullPath((Join-Path $root $parts[0]))
  $targetPath = [IO.Path]::GetFullPath((Join-Path $targetDirectory $parts[1]))
  if (-not [string]::Equals([IO.Path]::GetDirectoryName($targetPath), $targetDirectory, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  $checkerText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'check-windows-host-state.ps1')).Replace("`r`n", "`n")
  $checkerBytes = [Text.Encoding]::UTF8.GetBytes($checkerText)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $checkerHash = ([BitConverter]::ToString($digest.ComputeHash($checkerBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose(); [Array]::Clear($checkerBytes, 0, $checkerBytes.Length) }
  if ($checkerHash -ne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($checkerText)
  $result = (& $check -Path $targetDirectory -NoExitOnFailure | ConvertFrom-Json)
  if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { throw 'unavailable' }

  $admin = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
  $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
  $runner = [Security.Principal.SecurityIdentifier]::new('S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350')
  $watchdog = [Security.Principal.SecurityIdentifier]::new('S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292')
  $readers = if ($parts[0] -ceq 'bin') { @($runner, $watchdog) } else { @($runner) }
  $access = if ($parts[1] -match '\.(?i:exe|dll)$') { [Security.AccessControl.FileSystemRights]::ReadAndExecute } else { [Security.AccessControl.FileSystemRights]::Read }
  function Test-StagedFile([string] $Path) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -ne $Size) { return $false }
    $result = (& $check -Path $Path -NoExitOnFailure | ConvertFrom-Json)
    if (-not $result.ok -or $result.reason -ne 'protected_acl_observed') { return $false }
    $acl = $item.GetAccessControl()
    if (-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $admin.Value) { return $false }
    $expected = @{}; $expected[$admin.Value] = [long] [Security.AccessControl.FileSystemRights]::FullControl
    $expected[$system.Value] = [long] [Security.AccessControl.FileSystemRights]::FullControl
    foreach ($reader in $readers) { $expected[$reader.Value] = [long] $access -bor [long] [Security.AccessControl.FileSystemRights]::Synchronize }
    $seen = @{}
    foreach ($rule in $acl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier])) {
      $sid = $rule.IdentityReference.Value
      if ($rule.IsInherited -or $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
          -not $expected.ContainsKey($sid) -or $seen.ContainsKey($sid) -or [long] $rule.FileSystemRights -ne $expected[$sid] -or
          $rule.InheritanceFlags -ne [Security.AccessControl.InheritanceFlags]::None -or
          $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) { return $false }
      $seen[$sid] = $true
    }
    if ($seen.Count -ne $expected.Count) { return $false }
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $actual = ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
    finally { $hash.Dispose(); $stream.Dispose() }
    return $actual -ceq $Sha256
  }
  if ([IO.File]::Exists($targetPath)) {
    if (-not (Test-StagedFile $targetPath)) { throw 'unavailable' }
    $success = $true
  } else {
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true, $false); $acl.SetOwner($admin)
    foreach ($sid in @($admin, $system)) {
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))
    }
    foreach ($sid in $readers) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, $access, [Security.AccessControl.AccessControlType]::Allow)) }
    $stagingPath = Join-Path $targetDirectory ('stage.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $inputFile = [IO.FileStream]::new([IO.Path]::GetFullPath($Source), [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
      if ($inputFile.Length -ne $Size) { throw 'unavailable' }
      $outputFile = [IO.FileStream]::new($stagingPath, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write,
        [IO.FileShare]::None, 1048576, [IO.FileOptions]::WriteThrough, $acl)
      try {
        $buffer = [byte[]]::new(1048576)
        [long] $remaining = $Size
        while ($remaining -gt 0) {
          $count = $inputFile.Read($buffer, 0, [int] [Math]::Min($remaining, $buffer.Length))
          if ($count -le 0) { throw 'unavailable' }
          $outputFile.Write($buffer, 0, $count); $remaining -= $count
        }
        $outputFile.Flush($true)
      } finally { $outputFile.Dispose() }
    } finally { $inputFile.Dispose() }
    if (-not (Test-StagedFile $stagingPath)) { throw 'unavailable' }
    # Same-volume no-overwrite rename; existing installed files are never replaced.
    [IO.File]::Move($stagingPath, $targetPath); $stagingPath = $null
    if (-not (Test-StagedFile $targetPath)) { throw 'unavailable' }
    $success = $true
  }
} catch {
  # Avoid displaying source paths, provider details or file contents.
} finally {
  # Remove only this invocation's new, verified-location staging file. The
  # existing DZN test executable and all other files are untouched.
  if ($stagingPath -and $targetDirectory -and [IO.File]::Exists($stagingPath) -and
      [string]::Equals([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($stagingPath)), $targetDirectory, [StringComparison]::OrdinalIgnoreCase)) {
    try { [IO.File]::Delete($stagingPath) } catch { }
  }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
