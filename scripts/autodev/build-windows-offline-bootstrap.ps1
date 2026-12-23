[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PublicCertificatePath,
      [Parameter(Mandatory = $true)] [string] $InstallerPath,
      [Parameter(Mandatory = $true)] [string] $OutputPath)

# Produces an unsigned bootstrap pinned to exact installer bytes and a public
# certificate. Its own hash must be authenticated outside this program before
# execution. No private key or Windows trust-store modification is performed.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8) { throw 'Invalid release input.' }
foreach ($path in @($PublicCertificatePath, $InstallerPath, $OutputPath)) {
  if ($path -notmatch '^[A-Za-z]:\\' -or $path.Substring(2).Contains(':') -or $path -match '[\x00-\x1f]') { throw 'Invalid release input.' }
}
$destination = [IO.Path]::GetFullPath($OutputPath)
if ([IO.File]::Exists($destination) -or [IO.Directory]::Exists($destination)) { throw 'Invalid release input.' }
function Read-ReleaseInput([string] $Path, [int] $Maximum) {
  $item = Get-Item -LiteralPath ([IO.Path]::GetFullPath($Path)) -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
      $item.Length -lt 1 -or $item.Length -gt $Maximum) { throw 'Invalid release input.' }
  $stream = [IO.FileStream]::new($item.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try {
    if ($stream.Length -ne $item.Length) { throw 'Invalid release input.' }
    $bytes = [byte[]]::new([int] $stream.Length); $offset = 0
    while ($offset -lt $bytes.Length) {
      $count = $stream.Read($bytes, $offset, $bytes.Length - $offset)
      if ($count -le 0) { throw 'Invalid release input.' }; $offset += $count
    }
    return ,$bytes
  } finally { $stream.Dispose() }
}
function Hash-Bytes([byte[]] $Bytes) {
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hash.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose() }
}
$certificateBytes = Read-ReleaseInput $PublicCertificatePath 16384
if ([Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType($certificateBytes) -ne
    [Security.Cryptography.X509Certificates.X509ContentType]::Cert) { throw 'A public certificate is required.' }
$certificate = [Security.Cryptography.X509Certificates.X509Certificate2]::new($certificateBytes)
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
  $signerPin = Hash-Bytes $certificate.RawData
} finally { $certificate.Dispose() }
$installerPin = Hash-Bytes (Read-ReleaseInput $InstallerPath 262144)
$template = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'bootstrap-windows-offline-package.template.ps1')).Replace("`r`n", "`n")
if ((Hash-Bytes ([Text.Encoding]::UTF8.GetBytes($template))) -cne 'd12828d1d2e2f72c9564f75f639b013c037cdd28cdedea092d35f867945085f8') { throw 'Bootstrap template has changed.' }
$signerToken = '__DZN_BOOTSTRAP_SIGNER_SHA256__'; $installerToken = '__DZN_BOOTSTRAP_INSTALLER_SHA256__'
if ($template.Split(@($signerToken), [StringSplitOptions]::None).Count -ne 2 -or
    $template.Split(@($installerToken), [StringSplitOptions]::None).Count -ne 2) { throw 'Invalid bootstrap template.' }
$output = $template.Replace($signerToken, $signerPin).Replace($installerToken, $installerPin)
$file = [IO.FileStream]::new($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
  $data = [Text.UTF8Encoding]::new($false).GetBytes($output)
  try { $file.Write($data, 0, $data.Length); $file.Flush($true) } finally { [Array]::Clear($data, 0, $data.Length) }
} finally { $file.Dispose() }
Write-Output '{"ok":true,"authenticated":false}'
