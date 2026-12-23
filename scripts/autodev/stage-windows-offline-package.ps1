[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PackageDirectory,
      [Parameter(Mandatory = $true)] [ValidatePattern('^[a-f0-9]{64}$')] [string] $ExpectedManifestSha256)

# Called only by an authenticated elevated installer. The expected manifest
# digest must come from trusted release metadata, not from the package itself.
# Staging never replaces existing files, starts services, or enables jobs.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$success = $false
$locks = [Collections.Generic.List[IDisposable]]::new()
$pinSource = $null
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
    @{ Name = 'read-windows-offline-package.ps1'; Hash = 'ef97010278d7332d0d89befa450407633bd47b9dbac95828d1134e9df0445ebb' },
    @{ Name = 'stage-windows-host-file.ps1'; Hash = 'cfbe28c989cc6cb59c4bac4245f277b6946a44f8c198d517b14693295d5d66d8' },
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
  $layout = Join-Path $PSScriptRoot 'create-windows-host-layout.ps1'
  $created = & $powershell -NoProfile -NonInteractive -File $layout
  if ($LASTEXITCODE -ne 0 -or -not ($created | ConvertFrom-Json).ok) { throw 'unavailable' }
  $stager = Join-Path $PSScriptRoot 'stage-windows-host-file.ps1'
  foreach ($entry in $plan) {
    $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $entry.Source -Target $entry.Target -Sha256 $entry.Sha256 -Size $entry.Size
    if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  }
  # Persist the digest supplied by authenticated release metadata separately
  # from the manifest. The same protected, non-overwriting staging primitive
  # installs the pin last, so interruption leaves an unusable partial package.
  $bin = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot\bin'
  $pinCandidate = Join-Path $bin ('manifest-pin.' + [Guid]::NewGuid().ToString('N') + '.tmp')
  $pinBytes = [Text.Encoding]::ASCII.GetBytes($ExpectedManifestSha256)
  $pinStream = [IO.FileStream]::new($pinCandidate, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $pinSource = $pinCandidate
  try { $pinStream.Write($pinBytes, 0, $pinBytes.Length); $pinStream.Flush($true) } finally { $pinStream.Dispose() }
  $pinDigest = [Security.Cryptography.SHA256]::Create()
  try { $pinHash = ([BitConverter]::ToString($pinDigest.ComputeHash($pinBytes))).Replace('-', '').ToLowerInvariant() }
  finally { $pinDigest.Dispose() }
  $result = & $powershell -NoProfile -NonInteractive -File $stager -Source $pinSource -Target 'bin\offline-runtime-manifest.sha256' -Sha256 $pinHash -Size $pinBytes.Length
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $success = $true
} catch {
  # Never disclose package paths, model contents, or host details.
} finally {
  if ($pinSource -and [IO.File]::Exists($pinSource)) { try { [IO.File]::Delete($pinSource) } catch { } }
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
