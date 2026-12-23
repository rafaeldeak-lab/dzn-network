Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$env:PSModulePath = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\Modules'
$root = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$directory = Join-Path $root ('dzn-installer-test-' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($directory)
$certificatePath = Join-Path $directory 'synthetic-public.cer'
$output = Join-Path $directory 'installer.ps1'
$rsa = [Security.Cryptography.RSA]::Create(2048)
try {
  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=DZN synthetic installer', $rsa,
    [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $oids = [Security.Cryptography.OidCollection]::new()
  $null = $oids.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3'))
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids, $false))
  $certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-1), [DateTimeOffset]::UtcNow.AddHours(1))
  try {
    [IO.File]::WriteAllBytes($certificatePath, $certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $pin = ([BitConverter]::ToString($hash.ComputeHash($certificate.RawData))).Replace('-', '').ToLowerInvariant() }
    finally { $hash.Dispose() }
    $powershell = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)) 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $builder = Join-Path $PSScriptRoot 'autodev\build-windows-outer-installer.ps1'
    $template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'autodev\install-windows-offline-package.template.ps1')).Replace("`r`n", "`n")
    $templateHasher = [Security.Cryptography.SHA256]::Create()
    try { $templatePin = ([BitConverter]::ToString($templateHasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($template)))).Replace('-', '').ToLowerInvariant() }
    finally { $templateHasher.Dispose() }
    if (-not [IO.File]::ReadAllText($builder).Contains($templatePin)) { throw 'Installer template is not pinned.' }
    $commit = 'a' * 40
    $result = & $powershell -NoProfile -NonInteractive -File $builder -PublicCertificatePath $certificatePath -ExpectedCommit $commit -OutputPath $output
    if ($LASTEXITCODE -ne 0 -or ($result | ConvertFrom-Json).signed -ne $false) { throw 'Synthetic installer generation failed.' }
    $text = [IO.File]::ReadAllText($output)
    if (-not $text.Contains($pin) -or -not $text.Contains($commit) -or $text.Contains('__DZN_RELEASE_SIGNER_SHA256__') -or
        $text.Contains('__DZN_RELEASE_COMMIT__')) { throw 'Installer pins are missing.' }
    $verifier = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'autodev\read-windows-signed-release.ps1')).Replace("`r`n", "`n")
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { $verifierPin = ([BitConverter]::ToString($hasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($verifier)))).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose() }
    if (-not $text.Contains($verifierPin)) { throw 'Release verifier is not pinned.' }
    if ((Get-AuthenticodeSignature -LiteralPath $output).Status -ne 'NotSigned') { throw 'Generated output should be unsigned.' }
    $original = [IO.File]::ReadAllBytes($output)
    $ErrorActionPreference = 'Continue'
    try { $null = & $powershell -NoProfile -NonInteractive -File $builder -PublicCertificatePath $certificatePath -ExpectedCommit $commit -OutputPath $output 2>$null }
    finally { $ErrorActionPreference = 'Stop' }
    if ($LASTEXITCODE -eq 0 -or [Convert]::ToBase64String($original) -cne [Convert]::ToBase64String([IO.File]::ReadAllBytes($output))) { throw 'Existing installer was replaced.' }
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try { $admin = ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
    finally { $identity.Dispose() }
    if (-not $admin) {
      $denied = & $powershell -NoProfile -NonInteractive -File $output -PackageDirectory $directory
      if ($LASTEXITCODE -ne 1 -or ($denied | ConvertFrom-Json).ok -ne $false) { throw 'A non-administrator was not denied.' }
    }
    Write-Output 'Outer installer: fixed pins, unsigned output, non-admin denial and no-overwrite checks passed; no installation performed.'
  } finally { $certificate.Dispose() }
} finally {
  $rsa.Dispose()
  if ([IO.Path]::GetFullPath([IO.Directory]::GetParent($directory).FullName).TrimEnd('\') -cne $root -or
      -not [IO.Path]::GetFileName($directory).StartsWith('dzn-installer-test-')) { throw 'Unexpected fixture directory.' }
  if ([IO.File]::Exists($output)) { [IO.File]::Delete($output) }
  if ([IO.File]::Exists($certificatePath)) { [IO.File]::Delete($certificatePath) }
  [IO.Directory]::Delete($directory)
}
