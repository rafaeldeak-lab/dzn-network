[CmdletBinding()]
param()

# The authenticated installer supplies five length-prefixed private stdin
# frames: runner, watchdog, broker, owner-authorization, and GitHub app key.
# Values never appear in arguments, environment variables, logs, or output.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$frames = [Collections.Generic.List[byte[]]]::new()
$locks = [Collections.Generic.List[IDisposable]]::new()
$success = $false
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or -not [Console]::IsInputRedirected) { throw 'unavailable' }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  try { if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'unavailable' } }
  finally { $identity.Dispose() }
  $windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
  $powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
  if (-not [string]::Equals([IO.Path]::GetFullPath([Diagnostics.Process]::GetCurrentProcess().MainModule.FileName),
      [IO.Path]::GetFullPath($powershell), [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  $root = Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot'
  $bin = Join-Path $root 'bin'
  $self = Join-Path $bin 'provision-windows-credential-bundle.ps1'
  if (-not [string]::Equals([IO.Path]::GetFullPath($PSCommandPath), $self, [StringComparison]::OrdinalIgnoreCase)) { throw 'unavailable' }
  function Read-Locked([string] $Path, [int] $Maximum) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or $item.Length -lt 1 -or $item.Length -gt $Maximum) { throw 'unavailable' }
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $locks.Add($stream)
    if ($stream.Length -ne $item.Length) { throw 'unavailable' }
    $bytes = [byte[]]::new([int] $stream.Length); $offset = 0
    while ($offset -lt $bytes.Length) { $n = $stream.Read($bytes, $offset, $bytes.Length - $offset); if ($n -le 0) { throw 'unavailable' }; $offset += $n }
    return ,$bytes
  }
  function Hash([byte[]] $Bytes) {
    $digest = [Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($digest.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() } finally { $digest.Dispose() }
  }
  $guardBytes = Read-Locked (Join-Path $bin 'check-windows-host-state.ps1') 131072
  $guardText = [Text.UTF8Encoding]::new($false, $true).GetString($guardBytes).Replace("`r`n", "`n")
  if ((Hash ([Text.Encoding]::UTF8.GetBytes($guardText))) -cne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'unavailable' }
  $check = [ScriptBlock]::Create($guardText)
  $helper = Join-Path $bin 'provision-windows-status-credential.ps1'
  $manifestPath = Join-Path $bin 'service-bundle-manifest.json'
  $pinPath = Join-Path $bin 'service-bundle-manifest.sha256'
  foreach ($target in @($powershell, $self, $helper, $manifestPath, $pinPath)) {
    $observed = (& $check -Path $target -NoExitOnFailure | ConvertFrom-Json)
    if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'unavailable' }
  }
  $manifestBytes = Read-Locked $manifestPath 131072
  $pin = [Text.UTF8Encoding]::new($false, $true).GetString((Read-Locked $pinPath 64))
  if ($pin -cnotmatch '^[a-f0-9]{64}$' -or (Hash $manifestBytes) -cne $pin) { throw 'unavailable' }
  $manifest = ConvertFrom-Json -InputObject ([Text.UTF8Encoding]::new($false, $true).GetString($manifestBytes))
  if ($manifest.version -ne 1 -or $manifest.kind -cne 'release-service-bundle' -or $manifest.readyToInstall -ne $true -or $manifest.files -isnot [array]) { throw 'unavailable' }
  foreach ($name in @('provision-windows-status-credential.ps1', 'provision-windows-credential-bundle.ps1')) {
    $entries = @($manifest.files | Where-Object { $_.name -ieq $name })
    $bytes = Read-Locked (Join-Path $bin $name) 131072
    if ($entries.Count -ne 1 -or $entries[0].name -cne $name -or $entries[0].size -ne $bytes.Length -or
        $entries[0].sha256 -cne (Hash $bytes)) { throw 'unavailable' }
  }
  function Read-Frame([IO.Stream] $Stream, [int] $Maximum) {
    $header = [byte[]]::new(4); $offset = 0
    while ($offset -lt 4) { $n = $Stream.Read($header, $offset, 4 - $offset); if ($n -le 0) { throw 'unavailable' }; $offset += $n }
    [long] $length = ([long]$header[0] -shl 24) -bor ([long]$header[1] -shl 16) -bor ([long]$header[2] -shl 8) -bor [long]$header[3]
    if ($length -lt 1 -or $length -gt $Maximum) { throw 'unavailable' }
    $value = [byte[]]::new([int]$length); $offset = 0
    while ($offset -lt $value.Length) { $n = $Stream.Read($value, $offset, $value.Length - $offset); if ($n -le 0) { throw 'unavailable' }; $offset += $n }
    return ,$value
  }
  $inputStream = [Console]::OpenStandardInput()
  for ($index = 0; $index -lt 5; $index++) { $frames.Add((Read-Frame $inputStream $(if ($index -eq 4) { 32768 } else { 256 }))) }
  if ($inputStream.ReadByte() -ne -1) { throw 'unavailable' }
  for ($index = 0; $index -lt 4; $index++) {
    $value = $frames[$index]
    if ($value.Length -lt 32) { throw 'unavailable' }
    foreach ($character in $value) {
      if (-not (($character -ge 48 -and $character -le 57) -or ($character -ge 65 -and $character -le 90) -or
          ($character -ge 97 -and $character -le 122) -or $character -eq 45 -or $character -eq 95)) { throw 'unavailable' }
    }
    for ($other = 0; $other -lt $index; $other++) {
      if ($value.Length -eq $frames[$other].Length) {
        $different = 0; for ($j = 0; $j -lt $value.Length; $j++) { $different = $different -bor ($value[$j] -bxor $frames[$other][$j]) }
        if ($different -eq 0) { throw 'unavailable' }
      }
    }
  }
  $steps = @(@('runner','status'), @('watchdog','status'), @('runner','broker-status'), @('runner','owner-authorization'), @('runner','github-app'))
  for ($index = 0; $index -lt $steps.Count; $index++) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $powershell
    $start.Arguments = '-NoProfile -NonInteractive -File "' + $helper + '" -Component ' + $steps[$index][0] + ' -CredentialKind ' + $steps[$index][1]
    $start.WorkingDirectory = $root; $start.UseShellExecute = $false; $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
    $start.EnvironmentVariables.Clear(); $start.EnvironmentVariables['SystemRoot'] = $windows; $start.EnvironmentVariables['WINDIR'] = $windows
    $start.EnvironmentVariables['PATH'] = (Join-Path $windows 'System32') + ';' + $windows
    $process = [Diagnostics.Process]::Start($start)
    try {
      $process.StandardInput.BaseStream.Write($frames[$index], 0, $frames[$index].Length)
      if ($index -lt 4) { $process.StandardInput.BaseStream.WriteByte(10) }
      $process.StandardInput.Close()
      if (-not $process.WaitForExit(30000)) { try { $process.Kill() } catch { }; throw 'unavailable' }
      $output = $process.StandardOutput.ReadToEnd()
      if ($process.ExitCode -ne 0 -or $output.Length -gt 1024 -or -not ($output | ConvertFrom-Json).ok) { throw 'unavailable' }
    } finally { $process.Dispose() }
  }
  $success = $true
} catch { } finally {
  foreach ($frame in $frames) { [Array]::Clear($frame, 0, $frame.Length) }
  foreach ($lock in $locks) { $lock.Dispose() }
}
if ($success) { Write-Output '{"ok":true}'; exit 0 }
Write-Output '{"ok":false}'; exit 1
