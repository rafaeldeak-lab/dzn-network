[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PackageDirectory)

# Release generation replaces both pins, then the installer is signed by that
# certificate. A trusted bootstrap must verify that signer before executing it:
# code cannot authenticate itself against replacement before it starts.
# This stage provisions files only; it does not create or activate services.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PinnedSignerSha256 = '__DZN_RELEASE_SIGNER_SHA256__'
$PinnedCommit = '__DZN_RELEASE_COMMIT__'
$VerifierSha256 = 'cfcd69eacc62a52eb6568920854c53989933356c2b286119a81c16574e2efd44'
$locks = [Collections.Generic.List[IDisposable]]::new()
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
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
  # Lock the installer while inspecting its Authenticode signer. A bootstrap
  # still has to authenticate the file before starting the PowerShell process.
  $null = Read-Locked $PSCommandPath 262144
  $self = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $PSCommandPath
  if ($self.Status -ne 'Valid' -or $null -eq $self.SignerCertificate -or
      (Hash-Bytes $self.SignerCertificate.RawData) -cne $PinnedSignerSha256) { throw 'unavailable' }

  $verifierPath = Join-Path $PSScriptRoot 'read-windows-signed-release.ps1'
  $verifierBytes = Read-Locked $verifierPath 131072
  $verifierText = [Text.UTF8Encoding]::new($false, $true).GetString($verifierBytes).Replace("`r`n", "`n")
  if ((Hash-Bytes ([Text.Encoding]::UTF8.GetBytes($verifierText))) -cne $VerifierSha256) { throw 'unavailable' }
  . ([ScriptBlock]::Create($verifierText))
  $metadata = Read-Locked (Join-Path $PSScriptRoot 'release.json') 16384
  $signature = Read-Locked (Join-Path $PSScriptRoot 'release.p7s') 32768
  $release = Get-DznSignedRelease -Metadata $metadata -Signature $signature -ExpectedSignerSha256 $PinnedSignerSha256 -ExpectedCommit $PinnedCommit

  # Signed metadata binds both the release bundle and the staging program.
  # No destination directory is created before all these checks pass.
  $bundleBytes = Read-Locked (Join-Path $PSScriptRoot 'manifest.json') 131072
  $stagePath = Join-Path $PSScriptRoot 'stage-windows-offline-package.ps1'
  $stageBytes = Read-Locked $stagePath 131072
  if (-not (Test-DznSignedReleaseArtifacts -Release $release -BundleManifest $bundleBytes -StageScript $stageBytes)) { throw 'unavailable' }
  $result = & $powershell -NoProfile -NonInteractive -File $stagePath -PackageDirectory $PackageDirectory -ExpectedManifestSha256 $release.OfflineManifestSha256
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $success = $true
} catch {
  # Do not disclose paths, release metadata or model contents.
} finally {
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
