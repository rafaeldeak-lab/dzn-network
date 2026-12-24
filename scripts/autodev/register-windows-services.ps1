[CmdletBinding()]
param()

# Called only from the authenticated installer after protected staging and
# credential provisioning. Creates only the two fixed demand-start services;
# neither service is started and Autopilot remains disabled.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$created = [Collections.Generic.List[string]]::new()
$locks = [Collections.Generic.List[IDisposable]]::new()
$sc = $null
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try { if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' } }
  finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $sc = Join-Path $windows 'System32\sc.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName), $powershell, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $env:PSModulePath = Join-Path $windows 'System32\WindowsPowerShell\v1.0\Modules'
  $scLock = [IO.FileStream]::new($sc, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  $locks.Add($scLock)
  $signature = Get-AuthenticodeSignature -LiteralPath $sc
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $bin = Join-Path $root 'bin'
  $self = Join-Path $bin 'register-windows-services.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), $self, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  function Read-Locked([string] $Path, [long] $Maximum) {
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
  $guard = [Text.UTF8Encoding]::new($false, $true).GetString((Read-Locked (Join-Path $bin 'check-windows-host-state.ps1') 131072)).Replace("`r`n", "`n")
  if ((Hash ([Text.Encoding]::UTF8.GetBytes($guard))) -cne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($guard)
  $manifestPath = Join-Path $bin 'service-bundle-manifest.json'
  $pinPath = Join-Path $bin 'service-bundle-manifest.sha256'
  foreach ($target in @($sc, $powershell, $self, $manifestPath, $pinPath)) {
    $observed = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $manifestBytes = Read-Locked $manifestPath 131072
  $pin = [Text.UTF8Encoding]::new($false, $true).GetString((Read-Locked $pinPath 64))
  if ($pin -cnotmatch '^[a-f0-9]{64}$' -or (Hash $manifestBytes) -cne $pin) { throw 'unavailable' }
  $manifest = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($manifestBytes))
  if ($manifest.version -ne 1 -or $manifest.kind -cne 'release-service-bundle' -or $manifest.readyToInstall -ne $true -or $manifest.files -isnot [array]) { throw 'unavailable' }
  foreach ($name in @('register-windows-services.ps1', 'dzn-autopilot-runner.exe', 'dzn-autopilot-watchdog.exe')) {
    $path = Join-Path $bin $name
    $observed = (& $check -Path $path -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
    $entries = @($manifest.files | Where-Object { $_.name -ieq $name })
    $bytes = Read-Locked $path 33554432
    if ($entries.Count -ne 1 -or $entries[0].name -cne $name -or $entries[0].size -ne $bytes.Length -or $entries[0].sha256 -cne (Hash $bytes)) { throw 'unavailable' }
  }
  $runnerSid = 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350'
  $watchdogSid = 'S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292'
  $full = 'CCDCLCSWRPWPDTLOCRSDRCWDWO'
  $services = @(
    @{ name = 'DznAutopilotRunner'; exe = (Join-Path $bin 'dzn-autopilot-runner.exe'); sddl = "D:P(A;;$full;;;SY)(A;;$full;;;BA)(A;;CCLCRP;;;$watchdogSid)(A;;LC;;;$runnerSid)" },
    @{ name = 'DznAutopilotWatchdog'; exe = (Join-Path $bin 'dzn-autopilot-watchdog.exe'); sddl = "D:P(A;;$full;;;SY)(A;;$full;;;BA)(A;;LC;;;$watchdogSid)" }
  )
  function Invoke-FixedSc([string] $Arguments) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $sc; $start.Arguments = $Arguments; $start.WorkingDirectory = $root
    $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $start.EnvironmentVariables.Clear(); $start.EnvironmentVariables['SystemRoot'] = $windows; $start.EnvironmentVariables['WINDIR'] = $windows
    $start.EnvironmentVariables['PATH'] = (Join-Path $windows 'System32') + ';' + $windows
    $process = [Diagnostics.Process]::Start($start)
    try {
      if (-not $process.WaitForExit(30000)) { try { $process.Kill() } catch { }; throw 'unavailable' }
      $output = $process.StandardOutput.ReadToEnd()
      if ($output.Length -gt 16384) { throw 'unavailable' }
      return [pscustomobject]@{ ExitCode = $process.ExitCode; Output = $output }
    } finally { $process.Dispose() }
  }
  $existing = @($services | Where-Object { Get-Service -Name $_.name -ErrorAction SilentlyContinue })
  if ($existing.Count -ne 0 -and $existing.Count -ne 2) { throw 'unavailable' }
  if ($existing.Count -eq 0) {
    foreach ($service in $services) {
      # Windows PowerShell 5 strips literal quotes in native argument arrays.
      # Build the fixed command line so the SCM stores a quoted binary path.
      $arguments = 'create ' + $service.name + ' type= own start= demand error= normal binPath= "\"' + $service.exe + '\"" obj= "NT SERVICE\' + $service.name + '"'
      if ((Invoke-FixedSc $arguments).ExitCode -ne 0) { throw 'unavailable' }
      $created.Add($service.name)
      if ((Invoke-FixedSc ('sidtype ' + $service.name + ' unrestricted')).ExitCode -ne 0) { throw 'unavailable' }
      if ((Invoke-FixedSc ('sdset ' + $service.name + ' ' + $service.sddl)).ExitCode -ne 0) { throw 'unavailable' }
    }
  }
  foreach ($service in $services) {
    $configuration = Get-CimInstance -ClassName Win32_Service -Filter ("Name='" + $service.name + "'")
    if ($null -eq $configuration -or $configuration.Name -cne $service.name -or $configuration.State -cne 'Stopped' -or
        $configuration.StartMode -cne 'Manual' -or $configuration.StartName -ine ('NT SERVICE\' + $service.name) -or
        $configuration.PathName -cne ('"' + $service.exe + '"')) { throw 'unavailable' }
    $shown = Invoke-FixedSc ('sdshow ' + $service.name)
    $actualSddl = @($shown.Output -split "`r?`n" | Where-Object { $_ -match '^D:' } | Select-Object -First 1)[0]
    if ($shown.ExitCode -ne 0 -or -not $actualSddl) { throw 'unavailable' }
    $actual = [Security.AccessControl.RawSecurityDescriptor]::new($actualSddl)
    $expected = [Security.AccessControl.RawSecurityDescriptor]::new($service.sddl)
    $actualBytes = [byte[]]::new($actual.DiscretionaryAcl.BinaryLength); $actual.DiscretionaryAcl.GetBinaryForm($actualBytes, 0)
    $expectedBytes = [byte[]]::new($expected.DiscretionaryAcl.BinaryLength); $expected.DiscretionaryAcl.GetBinaryForm($expectedBytes, 0)
    if (($actual.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclProtected) -eq 0 -or
        $actualBytes.Length -ne $expectedBytes.Length) { throw 'unavailable' }
    $different = 0
    for ($index = 0; $index -lt $actualBytes.Length; $index++) { $different = $different -bor ($actualBytes[$index] -bxor $expectedBytes[$index]) }
    if ($different -ne 0) { throw 'unavailable' }
    $sidType = Invoke-FixedSc ('qsidtype ' + $service.name)
    if ($sidType.ExitCode -ne 0 -or $sidType.Output -notmatch '\bUNRESTRICTED\b') { throw 'unavailable' }
    # A pre-existing automatic recovery action could bypass the watchdog's
    # explicit permit. Only the default absent recovery configuration is safe.
    $registryPath = 'SYSTEM\CurrentControlSet\Services\' + $service.name
    $registry = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($registryPath, $false)
    if ($null -eq $registry) { throw 'unavailable' }
    try {
      if ($null -ne $registry.GetValue('FailureActions', $null) -or
          $null -ne $registry.GetValue('FailureActionsOnNonCrashFailures', $null)) { throw 'unavailable' }
    } finally { $registry.Dispose() }
    $trustedOwners = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
    [long] $writeMask = 0x00000002 -bor 0x00000004 -bor 0x00010000 -bor 0x00040000 -bor 0x00080000 -bor 0x02000000 -bor 0x10000000 -bor 0x40000000
    foreach ($path in @($registryPath, 'SYSTEM\CurrentControlSet\Services', 'SYSTEM\CurrentControlSet', 'SYSTEM')) {
      $key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey($path, $false)
      if ($null -eq $key) { throw 'unavailable' }
      try {
        $acl = $key.GetAccessControl()
        if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trustedOwners) { throw 'unavailable' }
        $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
        if ($null -eq $descriptor.DiscretionaryAcl) { throw 'unavailable' }
        foreach ($rule in $descriptor.DiscretionaryAcl) {
          if ($rule -isnot [Security.AccessControl.CommonAce] -or $rule.IsCallback -or
              $rule.AceQualifier -notin @([Security.AccessControl.AceQualifier]::AccessAllowed, [Security.AccessControl.AceQualifier]::AccessDenied)) { throw 'unavailable' }
          if ($rule.AceQualifier -eq [Security.AccessControl.AceQualifier]::AccessAllowed -and
              (([int]$rule.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -eq 0) -and
              $rule.SecurityIdentifier.Value -notin $trustedOwners -and (([long]$rule.AccessMask -band $writeMask) -ne 0)) { throw 'unavailable' }
        }
      } finally { $key.Dispose() }
    }
  }
  $success = $true
} catch { } finally {
  if (-not $success -and $sc) {
    foreach ($name in $created) { try { $null = Invoke-FixedSc ('delete ' + $name) } catch { } }
  }
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
