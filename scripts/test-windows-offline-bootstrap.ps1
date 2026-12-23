Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$env:PSModulePath = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\Modules'
$root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$directory = Join-Path $root ('dzn-bootstrap-test-' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($directory)
$public = Join-Path $directory 'synthetic-public.cer'
$installer = Join-Path $directory 'install-windows-offline-package.ps1'
$signaturePath = Join-Path $directory 'installer.p7s'
$bootstrap = Join-Path $directory 'bootstrap.ps1'
$verifier = Join-Path $directory 'read-windows-signed-release.ps1'
$marker = Join-Path $directory 'marker.txt'
$rsa = [Security.Cryptography.RSA]::Create(2048); $otherRsa = [Security.Cryptography.RSA]::Create(2048)
function Create-TestCertificate($Key, [string] $Name) {
  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new($Name, $Key,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $oids = [Security.Cryptography.OidCollection]::new()
  $null = $oids.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids, $false))
  return $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1), [DateTimeOffset]::UtcNow.AddHours(1))
}
function Sign-TestInstaller([byte[]] $Bytes, $Certificate) {
  $signed = [Security.Cryptography.Pkcs.SignedCms]::new([Security.Cryptography.Pkcs.ContentInfo]::new($Bytes), $true)
  $signer = [Security.Cryptography.Pkcs.CmsSigner]::new($Certificate)
  $signer.DigestAlgorithm = [Security.Cryptography.Oid]::new('2.16.840.1.101.3.4.2.1')
  $signed.ComputeSignature($signer, $true)
  return ,$signed.Encode()
}
try {
  $certificate = Create-TestCertificate $rsa 'CN=DZN synthetic bootstrap'
  $other = Create-TestCertificate $otherRsa 'CN=DZN other bootstrap'
  try {
    [IO.File]::WriteAllBytes($public, $certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
    $dummy = @'
param([string] $PackageDirectory)
try { [IO.File]::WriteAllText($PSCommandPath, 'tampered'); exit 3 } catch { }
[IO.File]::WriteAllText((Join-Path $PackageDirectory 'marker.txt'), 'synthetic')
Write-Output '{"ok":true}'
'@
    [IO.File]::WriteAllText($installer, $dummy, [Text.UTF8Encoding]::new($false))
    [IO.File]::Copy((Join-Path $PSScriptRoot 'autodev\read-windows-signed-release.ps1'), $verifier)
    $installerBytes = [IO.File]::ReadAllBytes($installer)
    [IO.File]::WriteAllBytes($signaturePath, (Sign-TestInstaller $installerBytes $certificate))
    $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
    $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $builder = Join-Path $PSScriptRoot 'autodev\build-windows-offline-bootstrap.ps1'
    $result = & $powershell -NoProfile -NonInteractive -File $builder -PublicCertificatePath $public -InstallerPath $installer -OutputPath $bootstrap
    if ($LASTEXITCODE -ne 0 -or ($result | ConvertFrom-Json).authenticated -ne $false) { throw 'Bootstrap generation failed.' }
    # The fixture uses a self-signed certificate without adding it to any store.
    $result = & $powershell -NoProfile -NonInteractive -File $bootstrap -PackageDirectory $directory
    if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok -or
        [IO.File]::ReadAllText($marker) -cne 'synthetic' -or [IO.File]::ReadAllText($installer) -cne $dummy) { throw 'Signed bootstrap execution failed.' }
    [IO.File]::Delete($marker)
    [IO.File]::WriteAllText($installer, $dummy + ' ', [Text.UTF8Encoding]::new($false))
    $result = & $powershell -NoProfile -NonInteractive -File $bootstrap -PackageDirectory $directory
    if ($LASTEXITCODE -ne 1 -or ($result | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Changed installer was accepted.' }
    [IO.File]::WriteAllBytes($installer, $installerBytes)
    [IO.File]::WriteAllBytes($signaturePath, (Sign-TestInstaller $installerBytes $other))
    $result = & $powershell -NoProfile -NonInteractive -File $bootstrap -PackageDirectory $directory
    if ($LASTEXITCODE -ne 1 -or ($result | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Wrong signer was accepted.' }
    [IO.File]::Delete($signaturePath)
    $result = & $powershell -NoProfile -NonInteractive -File $bootstrap -PackageDirectory $directory
    if ($LASTEXITCODE -ne 1 -or ($result | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Unsigned installer was accepted.' }
    [IO.File]::WriteAllBytes($signaturePath, (Sign-TestInstaller $installerBytes $certificate))
    [IO.File]::AppendAllText($verifier, "`n# tampered")
    $result = & $powershell -NoProfile -NonInteractive -File $bootstrap -PackageDirectory $directory
    if ($LASTEXITCODE -ne 1 -or ($result | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Changed verifier was accepted.' }
    Write-Output 'Offline bootstrap: pinned self-signed installer, locked bytes and tampering rejection passed; no installation performed.'
  } finally { $certificate.Dispose(); $other.Dispose() }
} finally {
  $rsa.Dispose(); $otherRsa.Dispose()
  if ([IO.Path]::GetFullPath([IO.Directory]::GetParent($directory).FullName).TrimEnd('\') -cne $root -or
      -not [IO.Path]::GetFileName($directory).StartsWith('dzn-bootstrap-test-')) { throw 'Unexpected fixture directory.' }
  foreach ($path in @($public, $installer, $signaturePath, $bootstrap, $verifier, $marker)) { if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) } }
  [IO.Directory]::Delete($directory)
}
