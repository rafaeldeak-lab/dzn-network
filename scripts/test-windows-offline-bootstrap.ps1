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
$inputBuffer = [IO.MemoryStream]::new()
foreach ($text in @(('a' * 48), ('b' * 48), ('c' * 48), ('d' * 48), "-----BEGIN PRIVATE KEY-----`nAQID`n-----END PRIVATE KEY-----`n")) {
  $bytes = [Text.Encoding]::ASCII.GetBytes($text); $length = $bytes.Length
  $header = [byte[]]@((($length -shr 24) -band 255), (($length -shr 16) -band 255), (($length -shr 8) -band 255), ($length -band 255))
  $inputBuffer.Write($header, 0, $header.Length); $inputBuffer.Write($bytes, 0, $bytes.Length)
}
$fixtureInput = $inputBuffer.ToArray(); $inputBuffer.Dispose()
$hash = [Security.Cryptography.SHA256]::Create()
try { $fixtureHash = ([BitConverter]::ToString($hash.ComputeHash($fixtureInput))).Replace('-', '').ToLowerInvariant() } finally { $hash.Dispose() }
function Invoke-TestBootstrap([string] $PowerShell, [string] $Bootstrap, [string] $Package, [byte[]] $InputBytes) {
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $PowerShell
  $quotedPackage = $Package -replace '(\\+)$', '$1$1'
  $start.Arguments = '-NoProfile -NonInteractive -File "' + $Bootstrap + '" -PackageDirectory "' + $quotedPackage + '"'
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
  $child = [Diagnostics.Process]::Start($start)
  try {
    $output = $child.StandardOutput.ReadToEndAsync(); $errors = $child.StandardError.ReadToEndAsync()
    try { $child.StandardInput.BaseStream.Write($InputBytes, 0, $InputBytes.Length); $child.StandardInput.Close() } catch { }
    if (-not $child.WaitForExit(20000)) { $child.Kill(); throw 'Bootstrap test timed out.' }
    if ($errors.GetAwaiter().GetResult().Length -ne 0) { throw 'Bootstrap emitted an error.' }
    return [pscustomobject]@{ code = $child.ExitCode; output = $output.GetAwaiter().GetResult() }
  } finally { $child.Dispose() }
}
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
if (-not [Console]::IsInputRedirected) { exit 4 }
$stream = [Console]::OpenStandardInput(); $bytes = [IO.MemoryStream]::new()
try { $stream.CopyTo($bytes); $sha = [Security.Cryptography.SHA256]::Create()
  try { $observed = ([BitConverter]::ToString($sha.ComputeHash($bytes.ToArray()))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
  if ($observed -cne '__FIXTURE_HASH__') { exit 5 }
} finally { $bytes.Dispose() }
try { [IO.File]::WriteAllText($PSCommandPath, 'tampered'); exit 3 } catch { }
[IO.File]::WriteAllText((Join-Path $PackageDirectory 'marker.txt'), 'synthetic')
Write-Output '{"ok":true}'
'@
    $dummy = $dummy.Replace('__FIXTURE_HASH__', $fixtureHash)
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
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory $fixtureInput
    if ($result.code -ne 0 -or -not ($result.output | ConvertFrom-Json).ok -or
        [IO.File]::ReadAllText($marker) -cne 'synthetic' -or [IO.File]::ReadAllText($installer) -cne $dummy) { throw 'Signed bootstrap execution failed.' }
    [IO.File]::Delete($marker)
    $result = Invoke-TestBootstrap $powershell $bootstrap ($directory + '\') $fixtureInput
    if ($result.code -ne 0 -or -not ($result.output | ConvertFrom-Json).ok -or -not [IO.File]::Exists($marker)) { throw 'Trailing directory separator was not preserved.' }
    [IO.File]::Delete($marker)
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory ([byte[]]::new(33813))
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Oversized private input was accepted.' }
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory ([byte[]]::new(0))
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Empty private input was accepted.' }
    [IO.File]::WriteAllText($installer, $dummy + ' ', [Text.UTF8Encoding]::new($false))
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory $fixtureInput
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Changed installer was accepted.' }
    [IO.File]::WriteAllBytes($installer, $installerBytes)
    [IO.File]::WriteAllBytes($signaturePath, (Sign-TestInstaller $installerBytes $other))
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory $fixtureInput
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Wrong signer was accepted.' }
    [IO.File]::Delete($signaturePath)
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory $fixtureInput
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Unsigned installer was accepted.' }
    [IO.File]::WriteAllBytes($signaturePath, (Sign-TestInstaller $installerBytes $certificate))
    [IO.File]::AppendAllText($verifier, "`n# tampered")
    $result = Invoke-TestBootstrap $powershell $bootstrap $directory $fixtureInput
    if ($result.code -ne 1 -or ($result.output | ConvertFrom-Json).ok -ne $false -or [IO.File]::Exists($marker)) { throw 'Changed verifier was accepted.' }
    Write-Output 'Offline bootstrap: pinned installer, private credential pipe and tampering rejection passed; no installation performed.'
  } finally { $certificate.Dispose(); $other.Dispose() }
} finally {
  $rsa.Dispose(); $otherRsa.Dispose()
  if ([IO.Path]::GetFullPath([IO.Directory]::GetParent($directory).FullName).TrimEnd('\') -cne $root -or
      -not [IO.Path]::GetFileName($directory).StartsWith('dzn-bootstrap-test-')) { throw 'Unexpected fixture directory.' }
  foreach ($path in @($public, $installer, $signaturePath, $bootstrap, $verifier, $marker)) { if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) } }
  [IO.Directory]::Delete($directory)
}
