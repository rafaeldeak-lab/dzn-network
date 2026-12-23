[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PublicCertificatePath,
      [Parameter(Mandatory = $true)] [ValidatePattern('^[a-f0-9]{40}$')] [string] $ExpectedCommit,
      [Parameter(Mandatory = $true)] [string] $OutputPath)

# Creates an unsigned installer with fixed pins. A release authority must
# authenticate and sign the output separately, and a trusted bootstrap must
# verify that signer before execution. This script never handles private keys.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
    $PublicCertificatePath -notmatch '^[A-Za-z]:\\' -or $PublicCertificatePath.Substring(2).Contains(':') -or
    $OutputPath -notmatch '^[A-Za-z]:\\' -or $OutputPath.Substring(2).Contains(':') -or
    $ExpectedCommit -cnotmatch '^[a-f0-9]{40}$') { throw 'Invalid release input.' }
$source = [IO.Path]::GetFullPath($PublicCertificatePath)
$destination = [IO.Path]::GetFullPath($OutputPath)
$item = Get-Item -LiteralPath $source -Force
if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
    $item.Length -lt 1 -or $item.Length -gt 16384 -or [IO.File]::Exists($destination) -or [IO.Directory]::Exists($destination)) { throw 'Invalid release input.' }
$bytes = [IO.File]::ReadAllBytes($source)
if ($bytes.Length -ne $item.Length -or [Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType($bytes) -ne
    [Security.Cryptography.X509Certificates.X509ContentType]::Cert) { throw 'A public certificate is required.' }
$certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new($bytes)
try {
  if ($certificate.HasPrivateKey -or [DateTime]::UtcNow -lt $certificate.NotBefore.ToUniversalTime() -or
      [DateTime]::UtcNow -gt $certificate.NotAfter.ToUniversalTime()) { throw 'Invalid signing certificate.' }
  $key = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($certificate)
  try { if ($null -eq $key -or $key.KeySize -lt 2048) { throw 'Invalid signing certificate.' } }
  finally { if ($null -ne $key) { $key.Dispose() } }
  $hasCodeSigning = $false
  foreach ($extension in $certificate.Extensions) {
    if ($extension -is [Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]) {
      foreach ($usage in $extension.EnhancedKeyUsages) { if ($usage.Value -ceq '1.3.6.1.5.5.7.3.3') { $hasCodeSigning = $true } }
    }
  }
  if (-not $hasCodeSigning) { throw 'A code-signing certificate is required.' }
  $hash = [Security.Cryptography.SHA256]::Create()
  try { $signerPin = ([BitConverter]::ToString($hash.ComputeHash($certificate.RawData))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose() }
} finally { $certificate.Dispose() }
$template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'install-windows-offline-package.template.ps1')).Replace("`r`n", "`n")
$templateHash = [Security.Cryptography.SHA256]::Create()
try { $actualTemplate = ([BitConverter]::ToString($templateHash.ComputeHash([Text.Encoding]::UTF8.GetBytes($template)))).Replace('-', '').ToLowerInvariant() }
finally { $templateHash.Dispose() }
if ($actualTemplate -cne '144c490a404532d306cadede110f6ab885815a8523fc21128a1e329edf11a2b7') { throw 'Installer template has changed.' }
$signerToken = '__DZN_RELEASE_SIGNER_SHA256__'; $commitToken = '__DZN_RELEASE_COMMIT__'
if ($template.Split(@($signerToken), [StringSplitOptions]::None).Count -ne 2 -or
    $template.Split(@($commitToken), [StringSplitOptions]::None).Count -ne 2) { throw 'Invalid installer template.' }
$output = $template.Replace($signerToken, $signerPin).Replace($commitToken, $ExpectedCommit)
$file = [IO.FileStream]::new($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  $data = [Text.UTF8Encoding]::new($false).GetBytes($output)
  try { $file.Write($data, 0, $data.Length); $file.Flush($true) } finally { [Array]::Clear($data, 0, $data.Length) }
} finally { $file.Dispose() }
Write-Output '{"ok":true,"signed":false}'
