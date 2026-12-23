Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
. (Join-Path $PSScriptRoot 'autodev\read-windows-signed-release.ps1')
function Assert-Denied([scriptblock] $Action) {
  $denied = $false
  try { $null = & $Action } catch { $denied = $true }
  if (-not $denied) { throw 'An invalid release was accepted.' }
}
function Sign-Metadata([byte[]] $Bytes, $Certificate) {
  $signed = [Security.Cryptography.Pkcs.SignedCms]::new([Security.Cryptography.Pkcs.ContentInfo]::new($Bytes), $true)
  $signer = [Security.Cryptography.Pkcs.CmsSigner]::new($Certificate)
  $signer.DigestAlgorithm = [Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
  $signed.ComputeSignature($signer, $true)
  return ,$signed.Encode()
}
function Certificate-Hash($Certificate) {
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hash.ComputeHash($Certificate.RawData))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose() }
}
function Bytes-Hash([byte[]] $Bytes) {
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hash.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose() }
}
$rsa = [Security.Cryptography.RSA]::Create(2048)
$otherRsa = [Security.Cryptography.RSA]::Create(2048)
try {
  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=DZN synthetic release', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $otherRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=DZN other synthetic release', $otherRsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1), [DateTimeOffset]::UtcNow.AddHours(1))
  $other = $otherRequest.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1), [DateTimeOffset]::UtcNow.AddHours(1))
  try {
    $commit = 'a' * 40
    $stage = [Text.Encoding]::UTF8.GetBytes('synthetic stage script')
    $stageHash = Bytes-Hash $stage
    $bundle = [ordered]@{ version = 1; readyToInstall = $true; kind = 'release-service-bundle'; files = @(
      [ordered]@{ name = 'stage-windows-offline-package.ps1'; sha256 = $stageHash; size = $stage.Length }) }
    $bundleBytes = [Text.Encoding]::UTF8.GetBytes(($bundle | ConvertTo-Json -Depth 5 -Compress))
    $data = [ordered]@{ version = 1; repository = 'rafaeldeak-lab/dzn-network'; commit = $commit;
      bundleManifestSha256 = (Bytes-Hash $bundleBytes); stageScriptSha256 = $stageHash; offlineManifestSha256 = ('d' * 64) }
    $bytes = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Compress))
    $signature = Sign-Metadata $bytes $certificate
    $pin = Certificate-Hash $certificate
    $release = Get-DznSignedRelease -Metadata $bytes -Signature $signature -ExpectedSignerSha256 $pin -ExpectedCommit $commit
    if ($release.Commit -cne $commit -or $release.OfflineManifestSha256 -cne ('d' * 64)) { throw 'Valid release rejected.' }
    if (-not (Test-DznSignedReleaseArtifacts -Release $release -BundleManifest $bundleBytes -StageScript $stage)) { throw 'Valid artifacts rejected.' }
    $changedStage = [byte[]] $stage.Clone(); $changedStage[0] = $changedStage[0] -bxor 1
    Assert-Denied { Test-DznSignedReleaseArtifacts -Release $release -BundleManifest $bundleBytes -StageScript $changedStage }
    $changedBundle = [byte[]] $bundleBytes.Clone(); $changedBundle[0] = $changedBundle[0] -bxor 1
    Assert-Denied { Test-DznSignedReleaseArtifacts -Release $release -BundleManifest $changedBundle -StageScript $stage }
    Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature ([byte[]]::new(0)) -ExpectedSignerSha256 $pin -ExpectedCommit $commit }
    $attached = [Security.Cryptography.Pkcs.SignedCms]::new([Security.Cryptography.Pkcs.ContentInfo]::new($bytes), $false)
    $attachedSigner = [Security.Cryptography.Pkcs.CmsSigner]::new($certificate)
    $attachedSigner.DigestAlgorithm = [Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
    $attached.ComputeSignature($attachedSigner, $true)
    Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature $attached.Encode() -ExpectedSignerSha256 $pin -ExpectedCommit $commit }
    $multiple = [Security.Cryptography.Pkcs.SignedCms]::new([Security.Cryptography.Pkcs.ContentInfo]::new($bytes), $true)
    foreach ($signingCertificate in @($certificate, $other)) {
      $multiSigner = [Security.Cryptography.Pkcs.CmsSigner]::new($signingCertificate)
      $multiSigner.DigestAlgorithm = [Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
      $multiple.ComputeSignature($multiSigner, $true)
    }
    Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature $multiple.Encode() -ExpectedSignerSha256 $pin -ExpectedCommit $commit }
    $expired = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddHours(-2), [DateTimeOffset]::UtcNow.AddHours(-1))
    try {
      $expiredSignature = Sign-Metadata $bytes $expired
      Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature $expiredSignature -ExpectedSignerSha256 (Certificate-Hash $expired) -ExpectedCommit $commit }
    } finally { $expired.Dispose() }
    Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature $signature -ExpectedSignerSha256 (Certificate-Hash $other) -ExpectedCommit $commit }
    Assert-Denied { Get-DznSignedRelease -Metadata $bytes -Signature $signature -ExpectedSignerSha256 $pin -ExpectedCommit ('e' * 40) }
    $altered = [byte[]] $bytes.Clone(); $altered[10] = $altered[10] -bxor 1
    Assert-Denied { Get-DznSignedRelease -Metadata $altered -Signature $signature -ExpectedSignerSha256 $pin -ExpectedCommit $commit }
    $bad = [ordered]@{}; foreach ($key in $data.Keys) { $bad[$key] = $data[$key] }; $bad.repository = 'other/project'
    $badBytes = [Text.Encoding]::UTF8.GetBytes(($bad | ConvertTo-Json -Compress)); $badSignature = Sign-Metadata $badBytes $certificate
    Assert-Denied { Get-DznSignedRelease -Metadata $badBytes -Signature $badSignature -ExpectedSignerSha256 $pin -ExpectedCommit $commit }
    $bundle.readyToInstall = $false
    $unreadyBytes = [Text.Encoding]::UTF8.GetBytes(($bundle | ConvertTo-Json -Depth 5 -Compress))
    $unreadyRelease = [pscustomobject]@{ BundleManifestSha256 = (Bytes-Hash $unreadyBytes); StageScriptSha256 = $stageHash }
    Assert-Denied { Test-DznSignedReleaseArtifacts -Release $unreadyRelease -BundleManifest $unreadyBytes -StageScript $stage }
    Write-Output 'Signed release metadata: signature, signer, commit and artifact checks passed.'
  } finally { $certificate.Dispose(); $other.Dispose() }
} finally { $rsa.Dispose(); $otherRsa.Dispose() }
