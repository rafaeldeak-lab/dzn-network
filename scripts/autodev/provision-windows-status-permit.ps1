[CmdletBinding()]
param()

# Enable only locally budgeted, blocked-state status snapshots after both
# fixed services and their protected credentials are installed. This does not
# enable jobs or publishing, and is not a Cloudflare spending cap.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$locks = [Collections.Generic.List[IDisposable]]::new()
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try { if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' } }
  finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName), $powershell, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $env:PSModulePath = Join-Path $windows 'System32\WindowsPowerShell\v1.0\Modules'
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $bin = Join-Path $root 'bin'
  $self = Join-Path $bin 'provision-windows-status-permit.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), $self, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  function Read-Locked([string] $Path, [int] $Maximum) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -lt 1 -or $item.Length -gt $Maximum) { throw 'unavailable' }
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $locks.Add($stream)
    if ($stream.Length -ne $item.Length) { throw 'unavailable' }
    $bytes = [byte[]]::new([int]$stream.Length); $offset = 0
    while ($offset -lt $bytes.Length) { $n = $stream.Read($bytes, $offset, $bytes.Length - $offset); if ($n -le 0) { throw 'unavailable' }; $offset += $n }
    return ,$bytes
  }
  function Hash([byte[]] $Bytes) {
    $digest = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($digest.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() } finally { $digest.Dispose() }
  }
  $guardPath = Join-Path $bin 'check-windows-host-state.ps1'
  $guard = [Text.UTF8Encoding]::new($false, $true).GetString((Read-Locked $guardPath 131072)).Replace("`r`n", "`n")
  if ((Hash ([Text.Encoding]::UTF8.GetBytes($guard))) -cne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($guard)
  $manifestPath = Join-Path $bin 'service-bundle-manifest.json'
  $pinPath = Join-Path $bin 'service-bundle-manifest.sha256'
  foreach ($target in @($powershell, $self, $guardPath, $manifestPath, $pinPath)) {
    $observed = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $manifestBytes = Read-Locked $manifestPath 131072
  $pin = [Text.UTF8Encoding]::new($false, $true).GetString((Read-Locked $pinPath 64))
  if ($pin -cnotmatch '^[a-f0-9]{64}$' -or (Hash $manifestBytes) -cne $pin) { throw 'unavailable' }
  $manifest = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($manifestBytes))
  if ($manifest.version -ne 1 -or $manifest.kind -cne 'release-service-bundle' -or $manifest.readyToInstall -ne $true -or $manifest.files -isnot [array]) { throw 'unavailable' }
  foreach ($name in @('provision-windows-status-permit.ps1', 'dzn-autopilot-runner.exe', 'dzn-autopilot-watchdog.exe', 'runner-snapshot.cjs')) {
    $path = Join-Path $bin $name
    $observed = (& $check -Path $path -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
    $entries = @($manifest.files | Where-Object { $_.name -ieq $name })
    $bytes = Read-Locked $path 33554432
    if ($entries.Count -ne 1 -or $entries[0].name -cne $name -or $entries[0].size -ne $bytes.Length -or $entries[0].sha256 -cne (Hash $bytes)) { throw 'unavailable' }
  }
  foreach ($service in @(@('DznAutopilotRunner','dzn-autopilot-runner.exe'), @('DznAutopilotWatchdog','dzn-autopilot-watchdog.exe'))) {
    $configuration = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $service[0] + "'")
    if ($null -eq $configuration -or $configuration.Name -cne $service[0] -or $configuration.State -cne 'Running' -or
        $configuration.StartName -ine ('NT SERVICE\' + $service[0]) -or
        $configuration.PathName -cne ('"' + (Join-Path $bin $service[1]) + '"')) { throw 'unavailable' }
  }
  $runner = Join-Path $root 'private\runner'; $watchdog = Join-Path $root 'private\watchdog'
  foreach ($entry in @(@($runner, 'runner'), @((Join-Path $runner 'status.dpapi'), 'runner'),
      @((Join-Path $runner 'broker-status.dpapi'), 'runner'), @((Join-Path $runner 'owner-authorization.dpapi'), 'runner'),
      @($watchdog, 'watchdog'), @((Join-Path $watchdog 'status.dpapi'), 'watchdog'))) {
    $observed = (& $check -Path $entry[0] -Confidential -ServiceReader $entry[1] -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $state = (& $check -Path (Join-Path $root 'state') -Confidential -ServiceReader runner -RunnerState -NoExitOnFailure | ConvertFrom-Json)
  if (-not $state.ok -or $state.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  $permit = Join-Path $runner 'status.permit'
  $contents = [Text.Encoding]::ASCII.GetBytes('DZN_AUTOPILOT_LOCAL_STATUS_V1')
  if (-not [IO.File]::Exists($permit)) {
    $acl = [Security.AccessControl.FileSecurity]::new(); $acl.SetAccessRuleProtection($true, $false)
    $admin = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    $reader = [Security.Principal.SecurityIdentifier]::new('S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350')
    $acl.SetOwner($admin)
    foreach ($sid in @($admin, $system)) { $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow)) }
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($reader, [Security.AccessControl.FileSystemRights]::Read, [Security.AccessControl.AccessControlType]::Allow))
    # Stage under the protected directory and rename only after a complete
    # write and ACL check. A crash cannot leave a partial active permit.
    $staging = Join-Path $runner ('status-permit.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    $file = [IO.FileStream]::new($staging, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write,
      [IO.FileShare]::None, 4096, [IO.FileOptions]::WriteThrough, $acl)
    try { $file.Write($contents, 0, $contents.Length); $file.Flush($true) } finally { $file.Dispose() }
    $observed = (& $check -Path $staging -Confidential -ServiceReader runner -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
    $file = [IO.FileStream]::new($staging, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
    try {
      if ($file.Length -ne $contents.Length) { throw 'unavailable' }
      $staged = [byte[]]::new($contents.Length); $offset = 0
      while ($offset -lt $staged.Length) { $n = $file.Read($staged, $offset, $staged.Length - $offset); if ($n -le 0) { throw 'unavailable' }; $offset += $n }
      $different = 0
      for ($index = 0; $index -lt $contents.Length; $index++) { $different = $different -bor ($contents[$index] -bxor $staged[$index]) }
      if ($different -ne 0) { throw 'unavailable' }
    } finally { $file.Dispose() }
    [IO.File]::Move($staging, $permit)
  }
  $observed = (& $check -Path $permit -Confidential -ServiceReader runner -NoExitOnFailure | ConvertFrom-Json)
  if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  $actual = Read-Locked $permit 128
  if ($actual.Length -ne $contents.Length) { throw 'unavailable' }
  $different = 0
  for ($index = 0; $index -lt $contents.Length; $index++) { $different = $different -bor ($contents[$index] -bxor $actual[$index]) }
  if ($different -ne 0) { throw 'unavailable' }
  $success = $true
} catch { } finally { foreach ($lock in $locks) { $lock.Dispose() } }
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
