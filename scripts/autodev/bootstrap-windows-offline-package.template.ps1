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
$privateInput = $null
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
      -not [Console]::IsInputRedirected -or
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
  # Preserve the binary credential frames over a private pipe. PowerShell's
  # native command invocation does not forward redirected stdin as binary.
  # The signed installer validates each frame before it creates any files.
  $privateInput = [byte[]]::new(33813)
  $inputStream = [Console]::OpenStandardInput()
  $used = 0
  while ($used -lt $privateInput.Length) {
    $read = $inputStream.ReadAsync($privateInput, $used, $privateInput.Length - $used)
    if (-not $read.Wait(15000)) { throw 'unavailable' }
    $count = $read.Result
    if ($count -eq 0) { break }
    $used += $count
  }
  if ($used -lt 1 -or $used -gt 33812) { throw 'unavailable' }
  $package = [IO.Path]::GetFullPath($PackageDirectory)
  if ($package.IndexOfAny([char[]]@('"', "`r", "`n")) -ge 0) { throw 'unavailable' }
  # Windows command-line parsing requires backslashes immediately before a
  # closing quote to be doubled, including for a drive-root directory.
  $quotedPackage = $package -replace '(\\+)$', '$1$1'
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = $powershell
  $start.Arguments = '-NoProfile -NonInteractive -File "' + $installerPath + '" -PackageDirectory "' + $quotedPackage + '"'
  $start.WorkingDirectory = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
  $start.EnvironmentVariables.Clear(); $start.EnvironmentVariables['SystemRoot'] = $windows; $start.EnvironmentVariables['WINDIR'] = $windows
  $start.EnvironmentVariables['PATH'] = (Join-Path $windows 'System32') + ';' + $windows
  $process = [Diagnostics.Process]::Start($start)
  try {
    $outputTask = $process.StandardOutput.ReadToEndAsync()
    $errorTask = $process.StandardError.ReadToEndAsync()
    $write = $process.StandardInput.BaseStream.WriteAsync($privateInput, 0, $used)
    if (-not $write.Wait(15000)) { throw 'unavailable' }
    $process.StandardInput.Close()
    if (-not $process.WaitForExit(3600000)) { try { $process.Kill() } catch { }; throw 'unavailable' }
    $output = $outputTask.GetAwaiter().GetResult(); $errors = $errorTask.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0 -or $errors.Length -ne 0 -or $output.Length -gt 1024 -or -not ($output | ConvertFrom-Json).ok) { throw 'unavailable' }
  } finally {
    try { if (-not $process.HasExited) { $process.Kill() } } catch { }
    $process.Dispose()
  }
  $success = $true
} catch {
  # Do not disclose paths, signature data or package contents.
} finally {
  if ($null -ne $privateInput) { [Array]::Clear($privateInput, 0, $privateInput.Length) }
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
