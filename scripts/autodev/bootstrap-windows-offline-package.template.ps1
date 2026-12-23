[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $PackageDirectory)

# A trusted external command must check this generated bootstrap's exact hash
# before executing it. This program cannot authenticate itself before startup.
# It needs no Windows-wide certificate trust and creates no service or key.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$PinnedSignerSha256 = '__DZN_BOOTSTRAP_SIGNER_SHA256__'
$PinnedInstallerSha256 = '__DZN_BOOTSTRAP_INSTALLER_SHA256__'
$VerifierSha256 = 'e364fb40dd706dbc98ab9c71fd72bef409f8335eb3d47e36cf5f995cda7ef213'
$locks = [Collections.Generic.List[IDisposable]]::new()
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
      $PinnedSignerSha256 -cnotmatch '^[a-f0-9]{64}$' -or $PinnedInstallerSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'unavailable' }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($powershell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $env:PSModulePath = Join-Path $windows 'System32\WindowsPowerShell\v1.0\Modules'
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
  $verifierBytes = Read-Locked (Join-Path $PSScriptRoot 'read-windows-signed-release.ps1') 131072
  $verifierText = [Text.UTF8Encoding]::new($false, $true).GetString($verifierBytes).Replace("`r`n", "`n")
  if ((Hash-Bytes ([Text.Encoding]::UTF8.GetBytes($verifierText))) -cne $VerifierSha256) { throw 'unavailable' }
  . ([ScriptBlock]::Create($verifierText))
  $installerPath = Join-Path $PSScriptRoot 'install-windows-offline-package.ps1'
  $installerBytes = Read-Locked $installerPath 262144
  $signature = Read-Locked (Join-Path $PSScriptRoot 'installer.p7s') 32768
  if ((Hash-Bytes $installerBytes) -cne $PinnedInstallerSha256 -or
      -not (Assert-DznDetachedSignature -Content $installerBytes -Signature $signature -ExpectedSignerSha256 $PinnedSignerSha256)) { throw 'unavailable' }
  $result = & $powershell -NoProfile -NonInteractive -File $installerPath -PackageDirectory $PackageDirectory
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $success = $true
} catch {
  # Do not disclose paths, signature data or package contents.
} finally {
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
