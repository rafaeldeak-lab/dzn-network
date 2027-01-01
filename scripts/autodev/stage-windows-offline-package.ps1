[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PackageDirectory,
      [Parameter(Mandatory = $true)] [ValidatePattern('^[a-f0-9]{64}$')] [string] $ExpectedManifestSha256,
      [Parameter(Mandatory = $true)] [ValidatePattern('^[a-f0-9]{64}$')] [string] $ExpectedBundleManifestSha256)

# Called only by an authenticated elevated installer. The expected manifest
# digest must come from trusted release metadata, not from the package itself.
# Staging never replaces existing files, starts services, or enables jobs.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$success = $false
$locks = [Collections.Generic.List[IDisposable]]::new()
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' }
  } finally { $identity.Dispose() }
  $powershell = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($powershell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }

  # Keep both authenticated source scripts locked against replacement until
  # staging completes; the outer installer must authenticate this script too.
  $scripts = @(
    @{ Name = 'read-windows-offline-package.ps1'; Hash = '755cf0497d2a65fd5eeee7ab8e5b4842a024c3eedf2a2d94aea4fd8d2a88997c' },
    @{ Name = 'stage-windows-host-file.ps1'; Hash = '204424eb76f56d8ec58ea145907010aa89f1237f813a3eb5a44dfb696a3f7652' },
    @{ Name = 'create-windows-host-layout.ps1'; Hash = '152cf71b75cb316016058a5ff35a00d8e7a1546732142d1659809ba1ce4edf94' }
  )
  $validatorText = $null
  foreach ($entry in $scripts) {
    $path = Join-Path $PSScriptRoot $entry.Name
    $stream = [IO.FileStream]::new($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $locks.Add($stream)
    if ($stream.Length -lt 1 -or $stream.Length -gt 131072) { throw 'unavailable' }
    $reader = [IO.StreamReader]::new($stream, [Text.UTF8Encoding]::new($false, $true), $true, 4096, $true)
    try { $text = $reader.ReadToEnd().Replace("`r`n", "`n") } finally { $reader.Dispose() }
    $bytes = [Text.Encoding]::UTF8.GetBytes($text); $digest = [Security.Cryptography.SHA256]::Create()
    try { $hash = ([BitConverter]::ToString($digest.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $digest.Dispose(); [Array]::Clear($bytes, 0, $bytes.Length) }
    if ($hash -cne $entry.Hash) { throw 'unavailable' }
    if ($entry.Name -ceq 'read-windows-offline-package.ps1') { $validatorText = $text }
  }
  . ([ScriptBlock]::Create($validatorText))
  $plan = @(Get-DznOfflineStagePlan -PackageDirectory $PackageDirectory -ExpectedManifestSha256 $ExpectedManifestSha256)
  if ($plan.Count -lt 3 -or $plan.Count -gt 130 -or $plan[-1].Target -cne 'bin\offline-runtime-manifest.json') { throw 'unavailable' }
  # Authenticate the actual service-bundle manifest again before making any
  # host changes. The digest is supplied by the signed release metadata.
  $bundlePath = Join-Path $PSScriptRoot 'manifest.json'
  $bundleStream = [IO.FileStream]::new($bundlePath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  $locks.Add($bundleStream)
  if ($bundleStream.Length -lt 2 -or $bundleStream.Length -gt 131072) { throw 'unavailable' }
  $bundleBytes = [byte[]]::new([int] $bundleStream.Length); $offset = 0
  while ($offset -lt $bundleBytes.Length) {
    $count = $bundleStream.Read($bundleBytes, $offset, $bundleBytes.Length - $offset)
    if ($count -le 0) { throw 'unavailable' }; $offset += $count
  }
  $bundleDigest = [Security.Cryptography.SHA256]::Create()
  try { $bundleHash = ([BitConverter]::ToString($bundleDigest.ComputeHash($bundleBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $bundleDigest.Dispose() }
  if ($bundleHash -cne $ExpectedBundleManifestSha256) { throw 'unavailable' }
  $bundle = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($bundleBytes))
  if ($bundle.version -ne 1 -or $bundle.readyToInstall -ne $true -or $bundle.kind -cne 'release-service-bundle' -or
      $bundle.files -isnot [array] -or $bundle.files.Count -lt 1 -or $bundle.files.Count -gt 256) { throw 'unavailable' }
  $required = @('check-windows-host-state.ps1', 'send-windows-service-status.ps1', 'provision-windows-status-credential.ps1', 'provision-windows-credential-bundle.ps1', 'provision-windows-status-permit.ps1', 'provision-windows-recovery-permit.ps1', 'register-windows-services.ps1',
    'get-windows-github-app-key.ps1', 'get-windows-broker-credential.ps1', 'get-windows-owner-credential.ps1', 'offline-proposal-worker.mjs', 'job-watchdog.exe',
    'dzn-autopilot-runner.exe', 'dzn-autopilot-watchdog.exe', 'runner-snapshot.cjs', 'runner-dispatch.cjs', 'runner-publish.cjs', 'watchdog-recovery.cjs')
  $servicePlan = [Collections.Generic.List[object]]::new()
  foreach ($name in $required) {
    $matchedEntries = @($bundle.files | Where-Object { $_.name -ieq $name })
    if ($matchedEntries.Count -ne 1 -or $matchedEntries[0].name -cne $name -or $matchedEntries[0].sha256 -isnot [string] -or
        $matchedEntries[0].sha256 -cnotmatch '^[a-f0-9]{64}$' -or
        ($matchedEntries[0].size -isnot [int] -and $matchedEntries[0].size -isnot [long]) -or
        $matchedEntries[0].size -lt 1 -or $matchedEntries[0].size -gt 536870912) { throw 'unavailable' }
    $servicePlan.Add([pscustomobject]@{ Source = (Join-Path $PSScriptRoot $name); Target = ('bin\' + $name);
      Sha256 = $matchedEntries[0].sha256; Size = [long] $matchedEntries[0].size })
  }
  $layout = Join-Path $PSScriptRoot 'create-windows-host-layout.ps1'
  $created = & $powershell -NoProfile -NonInteractive -File $layout
  if ($LASTEXITCODE -ne 0 -or -not ($created | ConvertFrom-Json).ok) { throw 'unavailable' }
  $stager = Join-Path $PSScriptRoot 'stage-windows-host-file.ps1'
  foreach ($entry in $plan) {
    $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $entry.Source -Target $entry.Target -Sha256 $entry.Sha256 -Size $entry.Size
    if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  }
  foreach ($entry in $servicePlan) {
    $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $entry.Source -Target $entry.Target -Sha256 $entry.Sha256 -Size $entry.Size
    if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  }
  $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $bundlePath -Target 'bin\service-bundle-manifest.json' -Sha256 $bundleHash -Size $bundleBytes.Length
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  # Install both authenticated pins last. Missing pins leave a partial install
  # unusable; an existing different pin is never silently overwritten.
  $bin = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot\bin'
  function Install-ManifestPin([string] $Value, [string] $Target) {
    $source = $null
    try {
      $candidate = Join-Path $bin ('manifest-pin.' + [Guid]::NewGuid().ToString('N') + '.tmp')
      $bytes = [Text.Encoding]::ASCII.GetBytes($Value)
      $stream = [IO.FileStream]::new($candidate, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
      $source = $candidate
      try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
      $digest = [Security.Cryptography.SHA256]::Create()
      try { $hash = ([BitConverter]::ToString($digest.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() }
      finally { $digest.Dispose() }
      $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $source -Target $Target -Sha256 $hash -Size $bytes.Length
      if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
    } finally { if ($source -and [IO.File]::Exists($source)) { try { [IO.File]::Delete($source) } catch { } } }
  }
  Install-ManifestPin $ExpectedManifestSha256 'bin\offline-runtime-manifest.sha256'
  Install-ManifestPin $ExpectedBundleManifestSha256 'bin\service-bundle-manifest.sha256'
  $success = $true
} catch {
  # Never disclose package paths, model contents, or host details.
} finally {
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
