# The caller must obtain its signer pin from a separately authenticated source.
function Assert-DznDetachedSignature {
  param([Parameter(Mandatory = $true)] [byte[]] $Content,
        [Parameter(Mandatory = $true)] [byte[]] $Signature,
        [Parameter(Mandatory = $true)] [string] $ExpectedSignerSha256)
  Set-StrictMode -Version Latest
  $ErrorActionPreference = 'Stop'
  if ($Content.Length -lt 1 -or $Content.Length -gt 262144 -or $Signature.Length -lt 1 -or $Signature.Length -gt 32768 -or
      $ExpectedSignerSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'invalid release' }
  Add-Type -AssemblyName System.Security
  $cmsContent = [Security.Cryptography.Pkcs.ContentInfo]::new($Content)
  $signed = [Security.Cryptography.Pkcs.SignedCms]::new($cmsContent, $true)
  $signed.Decode($Signature)
  if (-not $signed.Detached -or $signed.SignerInfos.Count -ne 1) { throw 'invalid release' }
  $signer = $signed.SignerInfos[0]
  if ($null -eq $signer.Certificate -or $signer.CounterSignerInfos.Count -ne 0 -or
      $signer.DigestAlgorithm.Value -cne '2.16.840.1.101.3.4.2.1') { throw 'invalid release' }
  # CheckSignature(true) verifies the signature, not certificate trust. Trust
  # comes from the separately authenticated, fixed certificate pin.
  $signed.CheckSignature($true)
  $certificate = $signer.Certificate
  if ([DateTime]::UtcNow -lt $certificate.NotBefore.ToUniversalTime() -or
      [DateTime]::UtcNow -gt $certificate.NotAfter.ToUniversalTime()) { throw 'invalid release' }
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $actualSigner = ([BitConverter]::ToString($digest.ComputeHash($certificate.RawData))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose() }
  if ($actualSigner -cne $ExpectedSignerSha256) { throw 'invalid release' }
  return $true
}

# Signature validation only. The caller must obtain its signer pin and commit
# from an authenticated installer, not from the metadata being checked.
function Get-DznSignedRelease {
  param([Parameter(Mandatory = $true)] [byte[]] $Metadata,
        [Parameter(Mandatory = $true)] [byte[]] $Signature,
        [Parameter(Mandatory = $true)] [string] $ExpectedSignerSha256,
        [Parameter(Mandatory = $true)] [string] $ExpectedCommit)
  Set-StrictMode -Version Latest
  $ErrorActionPreference = 'Stop'
  if ($Metadata.Length -lt 2 -or $Metadata.Length -gt 16384 -or $ExpectedCommit -cnotmatch '^[a-f0-9]{40}$' -or
      -not (Assert-DznDetachedSignature -Content $Metadata -Signature $Signature -ExpectedSignerSha256 $ExpectedSignerSha256)) { throw 'invalid release' }
  $text = [Text.UTF8Encoding]::new($false, $true).GetString($Metadata)
  $release = ConvertFrom-Json -InputObject $text
  $fields = @($release.PSObject.Properties.Name)
  $required = @('version','repository','commit','bundleManifestSha256','stageScriptSha256','offlineManifestSha256')
  if ($fields.Count -ne $required.Count -or $required.Where({ $_ -cnotin $fields }).Count -ne 0 -or
      $release.version -isnot [int] -or $release.version -ne 1 -or
      $release.repository -cne 'rafaeldeak-lab/dzn-network' -or $release.commit -cne $ExpectedCommit -or
      $release.bundleManifestSha256 -isnot [string] -or $release.bundleManifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $release.stageScriptSha256 -isnot [string] -or $release.stageScriptSha256 -cnotmatch '^[a-f0-9]{64}$' -or
      $release.offlineManifestSha256 -isnot [string] -or $release.offlineManifestSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'invalid release' }
  return [pscustomobject]@{ Commit = $release.commit; BundleManifestSha256 = $release.bundleManifestSha256;
    StageScriptSha256 = $release.stageScriptSha256; OfflineManifestSha256 = $release.offlineManifestSha256 }
}

# Equality checks only: $Release must already have passed Get-DznSignedRelease.
function Test-DznSignedReleaseArtifacts {
  param([Parameter(Mandatory = $true)] $Release,
        [Parameter(Mandatory = $true)] [byte[]] $BundleManifest,
        [Parameter(Mandatory = $true)] [byte[]] $StageScript)
  Set-StrictMode -Version Latest
  $ErrorActionPreference = 'Stop'
  if ($BundleManifest.Length -lt 2 -or $BundleManifest.Length -gt 131072 -or
      $StageScript.Length -lt 1 -or $StageScript.Length -gt 131072) { throw 'invalid release' }
  $digest = [Security.Cryptography.SHA256]::Create()
  try {
    $bundleHash = ([BitConverter]::ToString($digest.ComputeHash($BundleManifest))).Replace('-', '').ToLowerInvariant()
    $stageHash = ([BitConverter]::ToString($digest.ComputeHash($StageScript))).Replace('-', '').ToLowerInvariant()
  } finally { $digest.Dispose() }
  if ($bundleHash -cne $Release.BundleManifestSha256 -or $stageHash -cne $Release.StageScriptSha256) { throw 'invalid release' }
  $bundle = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($BundleManifest))
  if ($bundle.version -ne 1 -or $bundle.readyToInstall -ne $true -or $bundle.kind -cne 'release-service-bundle' -or
      $bundle.files -isnot [array] -or $bundle.files.Count -lt 1 -or $bundle.files.Count -gt 256) { throw 'invalid release' }
  $entries = @($bundle.files | Where-Object { $_.name -ceq 'stage-windows-offline-package.ps1' })
  if ($entries.Count -ne 1 -or $entries[0].sha256 -cne $stageHash -or $entries[0].size -ne $StageScript.Length) { throw 'invalid release' }
  return $true
}
