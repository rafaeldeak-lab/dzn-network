[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PackageDirectory)

# Release generation replaces both pins, then the installer receives a
# detached signature by that certificate. A separately authenticated bootstrap
# must verify its exact bytes before executing it; self-checks cannot do that.
# The authenticated path stages files, provisions credentials through private
# stdin, and registers demand-start services. It never starts either service.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PinnedSignerSha256 = '__DZN_RELEASE_SIGNER_SHA256__'
$PinnedCommit = '__DZN_RELEASE_COMMIT__'
$VerifierSha256 = 'e364fb40dd706dbc98ab9c71fd72bef409f8335eb3d47e36cf5f995cda7ef213'
$locks = [Collections.Generic.List[IDisposable]]::new()
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or -not [Console]::IsInputRedirected -or
      $PinnedSignerSha256 -cnotmatch '^[a-f0-9]{64}$' -or $PinnedCommit -cnotmatch '^[a-f0-9]{40}$') { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try {
    if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' }
  } finally { $identity.Dispose() }
  $powershell = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($powershell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  # Do not let the caller's module path select a replacement security cmdlet.
  $env:PSModulePath = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\Modules'
  function Read-Locked([string] $Path, [int] $Maximum) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
        $item.Length -lt 1 -or $item.Length -gt $Maximum) { throw 'unavailable' }
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $locks.Add($stream)
    if ($stream.Length -ne $item.Length) { throw 'unavailable' }
    $bytes = [byte[]]::new([int] $stream.Length); $offset = 0
    while ($offset -lt $bytes.Length) {
      $count = $stream.Read($bytes, $offset, $bytes.Length - $offset)
      if ($count -le 0) { throw 'unavailable' }; $offset += $count
    }
    return ,$bytes
  }
  function Hash-Bytes([byte[]] $Bytes) {
    $digest = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($digest.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
    finally { $digest.Dispose() }
  }
  $installerBytes = Read-Locked $PSCommandPath 262144
  $verifierPath = Join-Path $PSScriptRoot 'read-windows-signed-release.ps1'
  $verifierBytes = Read-Locked $verifierPath 131072
  $verifierText = [Text.UTF8Encoding]::new($false, $true).GetString($verifierBytes).Replace("`r`n", "`n")
  if ((Hash-Bytes ([Text.Encoding]::UTF8.GetBytes($verifierText))) -cne $VerifierSha256) { throw 'unavailable' }
  . ([ScriptBlock]::Create($verifierText))
  $installerSignature = Read-Locked (Join-Path $PSScriptRoot 'installer.p7s') 32768
  if (-not (Assert-DznDetachedSignature -Content $installerBytes -Signature $installerSignature -ExpectedSignerSha256 $PinnedSignerSha256)) { throw 'unavailable' }
  $metadata = Read-Locked (Join-Path $PSScriptRoot 'release.json') 16384
  $signature = Read-Locked (Join-Path $PSScriptRoot 'release.p7s') 32768
  $release = Get-DznSignedRelease -Metadata $metadata -Signature $signature -ExpectedSignerSha256 $PinnedSignerSha256 -ExpectedCommit $PinnedCommit

  # Signed metadata binds both the release bundle and the staging program.
  # No destination directory is created before all these checks pass.
  $bundleBytes = Read-Locked (Join-Path $PSScriptRoot 'manifest.json') 131072
  $stagePath = Join-Path $PSScriptRoot 'stage-windows-offline-package.ps1'
  $stageBytes = Read-Locked $stagePath 131072
  if (-not (Test-DznSignedReleaseArtifacts -Release $release -BundleManifest $bundleBytes -StageScript $stageBytes)) { throw 'unavailable' }
  $result = & $powershell -NoProfile -NonInteractive -File $stagePath -PackageDirectory $PackageDirectory -ExpectedManifestSha256 $release.OfflineManifestSha256 -ExpectedBundleManifestSha256 $release.BundleManifestSha256
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  # Keep both signed, installed helpers locked while they run. The first
  # consumes private stdin; neither helper starts the services or enables work.
  $installedBin = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot\bin'
  $bundle = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($bundleBytes))
  foreach ($name in @('provision-windows-credential-bundle.ps1', 'register-windows-services.ps1')) {
    $entries = @($bundle.files | Where-Object { $_.name -ieq $name })
    $helperBytes = Read-Locked (Join-Path $installedBin $name) 131072
    if ($entries.Count -ne 1 -or $entries[0].name -cne $name -or $entries[0].size -ne $helperBytes.Length -or
        $entries[0].sha256 -cne (Hash-Bytes $helperBytes)) { throw 'unavailable' }
  }
  $result = & $powershell -NoProfile -NonInteractive -File (Join-Path $installedBin 'provision-windows-credential-bundle.ps1')
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $result = & $powershell -NoProfile -NonInteractive -File (Join-Path $installedBin 'register-windows-services.ps1')
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $success = $true
} catch {
  # Do not disclose paths, release metadata or model contents.
} finally {
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
