[CmdletBinding()]
param()

# Fixed layout primitive for the future verified installer. It does not install
# or start a service, copy an executable, create a database or provision a
# credential. The installer must authenticate this script before executing it.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VerbosePreference = 'SilentlyContinue'
$DebugPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' }
  } finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $expectedPowerShell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($expectedPowerShell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  # Read the exact verifier into memory before executing it. The outer
  # installer is responsible for authenticating this script and the bundle.
  $checkerText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'check-windows-host-state.ps1')).Replace("`r`n", "`n")
  $checkerBytes = [Text.Encoding]::UTF8.GetBytes($checkerText)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $checkerHash = ([BitConverter]::ToString($digest.ComputeHash($checkerBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose(); [Array]::Clear($checkerBytes, 0, $checkerBytes.Length) }
  if ($checkerHash -ne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($checkerText)
  $programFiles = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
  $parent = (& $check -Path $programFiles -NoExitOnFailure | ConvertFrom-Json)
  if (-not $parent.ok -or $parent.reason -ne 'protected_acl_observed') { throw 'unavailable' }

  $admin = 'S-1-5-32-544'
  $system = 'S-1-5-18'
  $runner = 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350'
  $watchdog = 'S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292'
  $root = Join-Path $programFiles 'DZN-Autopilot'
  $directories = @(
    @{ path = $root; readers = @($runner, $watchdog); privateReader = $null },
    @{ path = (Join-Path $root 'bin'); readers = @($runner, $watchdog); privateReader = $null },
    @{ path = (Join-Path $root 'runtime'); readers = @($runner); privateReader = $null },
    @{ path = (Join-Path $root 'model'); readers = @($runner); privateReader = $null },
    @{ path = (Join-Path $root 'state'); readers = @($runner); privateReader = 'runner'; runnerState = $true },
    @{ path = (Join-Path $root 'workspaces'); readers = @($runner); privateReader = 'runner'; runnerWorkspace = $true },
    @{ path = (Join-Path $root 'private'); readers = @($runner, $watchdog); privateReader = $null },
    @{ path = (Join-Path $root 'private\runner'); readers = @($runner); privateReader = 'runner' },
    @{ path = (Join-Path $root 'private\watchdog'); readers = @($watchdog); privateReader = 'watchdog' }
  )
  foreach ($entry in $directories) {
    $isState = $entry.ContainsKey('runnerState') -and $entry.runnerState
    $isWorkspace = $entry.ContainsKey('runnerWorkspace') -and $entry.runnerWorkspace
    $inheritance = if ($isState -or $isWorkspace) { [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit }
      else { [Security.AccessControl.InheritanceFlags]::None }
    $readerRights = if ($isState -or $isWorkspace) { [Security.AccessControl.FileSystemRights]::Modify }
      else { [Security.AccessControl.FileSystemRights]::ReadAndExecute }
    # Never alter a pre-existing security descriptor or follow an existing
    # reparse point. Verify it and fail closed if it is not already correct.
    if (-not [IO.Directory]::Exists($entry.path)) {
      $acl = [Security.AccessControl.DirectorySecurity]::new()
      $acl.SetAccessRuleProtection($true, $false)
      $acl.SetOwner([Security.Principal.SecurityIdentifier]::new($admin))
      foreach ($sid in @($admin, $system)) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
          [Security.Principal.SecurityIdentifier]::new($sid), [Security.AccessControl.FileSystemRights]::FullControl,
          $inheritance, [Security.AccessControl.PropagationFlags]::None,
          [Security.AccessControl.AccessControlType]::Allow))
      }
      foreach ($sid in $entry.readers) {
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
          [Security.Principal.SecurityIdentifier]::new($sid), $readerRights,
          $inheritance, [Security.AccessControl.PropagationFlags]::None,
          [Security.AccessControl.AccessControlType]::Allow))
      }
      $null = [IO.Directory]::CreateDirectory($entry.path, $acl)
    }
    $params = @{ Path = $entry.path; NoExitOnFailure = $true }
    if ($entry.privateReader) { $params.Confidential = $true; $params.ServiceReader = $entry.privateReader }
    if ($isState) { $params.RunnerState = $true }
    if ($isWorkspace) { $params.RunnerWorkspace = $true }
    $observed = (& $check @params | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }

    $acl = [IO.Directory]::GetAccessControl($entry.path)
    if (-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $admin) { throw 'unavailable' }
    $expected = @{}; $expected[$admin] = [long] [Security.AccessControl.FileSystemRights]::FullControl
    $expected[$system] = [long] [Security.AccessControl.FileSystemRights]::FullControl
    # Windows adds Synchronize to allow rules when a rule is constructed.
    foreach ($sid in $entry.readers) {
      $expected[$sid] = [long] $readerRights -bor [long] [Security.AccessControl.FileSystemRights]::Synchronize
    }
    $seen = @{}
    foreach ($rule in $acl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier])) {
      $sid = $rule.IdentityReference.Value
      if ($rule.IsInherited -or $rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
          -not $expected.ContainsKey($sid) -or $seen.ContainsKey($sid) -or
          [long] $rule.FileSystemRights -ne $expected[$sid] -or
          $rule.InheritanceFlags -ne $inheritance -or
          $rule.PropagationFlags -ne [Security.AccessControl.PropagationFlags]::None) { throw 'unavailable' }
      $seen[$sid] = $true
    }
    if ($seen.Count -ne $expected.Count) { throw 'unavailable' }
  }
  $success = $true
} catch {
  # Output never includes protected paths, security descriptors or secrets.
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
