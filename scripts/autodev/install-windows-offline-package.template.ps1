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
$credentialFrames = $null
$success = $false

# Validate bounded private input before creating the protected host layout.
# The five frames never go into arguments, environment variables or files.
function Read-DznInstallFrames([IO.Stream] $InputStream) {
  $frames = [Collections.Generic.List[byte[]]]::new()
  try {
    for ($index = 0; $index -lt 5; $index++) {
      $header = [byte[]]::new(4); $offset = 0
      while ($offset -lt 4) {
        $read = $InputStream.ReadAsync($header, $offset, 4 - $offset)
        if (-not $read.Wait(15000)) { throw 'unavailable' }
        $count = $read.Result
        if ($count -le 0) { throw 'unavailable' }; $offset += $count
      }
      [long] $length = ([long]$header[0] -shl 24) -bor ([long]$header[1] -shl 16) -bor ([long]$header[2] -shl 8) -bor [long]$header[3]
      $maximum = if ($index -eq 4) { 32768 } else { 256 }
      $minimum = if ($index -eq 4) { 1 } else { 32 }
      if ($length -lt $minimum -or $length -gt $maximum) { throw 'unavailable' }
      $value = [byte[]]::new([int]$length); $frames.Add($value); $offset = 0
      while ($offset -lt $value.Length) {
        $read = $InputStream.ReadAsync($value, $offset, $value.Length - $offset)
        if (-not $read.Wait(15000)) { throw 'unavailable' }
        $count = $read.Result
        if ($count -le 0) { throw 'unavailable' }; $offset += $count
      }
      if ($index -lt 4) {
        foreach ($character in $value) {
          if (-not (($character -ge 48 -and $character -le 57) -or ($character -ge 65 -and $character -le 90) -or
              ($character -ge 97 -and $character -le 122) -or $character -eq 45 -or $character -eq 95)) { throw 'unavailable' }
        }
        for ($other = 0; $other -lt $index; $other++) {
          if ($value.Length -eq $frames[$other].Length) {
            $different = 0
            for ($j = 0; $j -lt $value.Length; $j++) { $different = $different -bor ($value[$j] -bxor $frames[$other][$j]) }
            if ($different -eq 0) { throw 'unavailable' }
          }
        }
      } else {
        foreach ($character in $value) { if ($character -gt 127) { throw 'unavailable' } }
        $text = [Text.Encoding]::ASCII.GetString($value)
        try {
          if ($text -cnotmatch '\A-----BEGIN (?<rsa>RSA )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END (?(rsa)RSA )PRIVATE KEY-----\r?\n?\z') { throw 'unavailable' }
        } finally { $text = $null }
      }
    }
    $trailing = [byte[]]::new(1)
    $read = $InputStream.ReadAsync($trailing, 0, 1)
    if (-not $read.Wait(15000) -or $read.Result -ne 0) { throw 'unavailable' }
    return ,$frames
  } catch {
    foreach ($value in $frames) { [Array]::Clear($value, 0, $value.Length) }
    throw 'unavailable'
  }
}

function Send-DznInstallFrames([IO.Stream] $OutputStream, [Collections.Generic.List[byte[]]] $Frames) {
  if ($Frames.Count -ne 5) { throw 'unavailable' }
  foreach ($value in $Frames) {
    $length = $value.Length
    $header = [byte[]]@((($length -shr 24) -band 255), (($length -shr 16) -band 255), (($length -shr 8) -band 255), ($length -band 255))
    $write = $OutputStream.WriteAsync($header, 0, $header.Length)
    if (-not $write.Wait(15000)) { throw 'unavailable' }
    $write = $OutputStream.WriteAsync($value, 0, $value.Length)
    if (-not $write.Wait(15000)) { throw 'unavailable' }
  }
  $flush = $OutputStream.FlushAsync()
  if (-not $flush.Wait(15000)) { throw 'unavailable' }
}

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
  $credentialFrames = Read-DznInstallFrames ([Console]::OpenStandardInput())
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
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $powershell
  $start.Arguments = '-NoProfile -NonInteractive -File "' + (Join-Path $installedBin 'provision-windows-credential-bundle.ps1') + '"'
  $start.WorkingDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $start.EnvironmentVariables.Clear(); $start.EnvironmentVariables['SystemRoot'] = $windows; $start.EnvironmentVariables['WINDIR'] = $windows
  $start.EnvironmentVariables['PATH'] = (Join-Path $windows 'System32') + ';' + $windows
  $process = [Diagnostics.Process]::Start($start)
  try {
    $outputTask = $process.StandardOutput.ReadToEndAsync()
    $errorTask = $process.StandardError.ReadToEndAsync()
    Send-DznInstallFrames $process.StandardInput.BaseStream $credentialFrames
    $process.StandardInput.Close()
    if (-not $process.WaitForExit(240000)) { try { $process.Kill() } catch { }; throw 'unavailable' }
    $output = $outputTask.GetAwaiter().GetResult(); $errors = $errorTask.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0 -or $errors.Length -ne 0 -or $output.Length -gt 1024 -or -not ($output | ConvertFrom-Json).ok) { throw 'unavailable' }
  } finally {
    try { if (-not $process.HasExited) { $process.Kill() } } catch { }
    $process.Dispose()
  }
  $result = & $powershell -NoProfile -NonInteractive -File (Join-Path $installedBin 'register-windows-services.ps1')
  if ($LASTEXITCODE -ne 0 -or -not ($result | ConvertFrom-Json).ok) { throw 'unavailable' }
  $success = $true
} catch {
  # Do not disclose paths, release metadata or model contents.
} finally {
  if ($null -ne $credentialFrames) { foreach ($value in $credentialFrames) { [Array]::Clear($value, 0, $value.Length) } }
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
