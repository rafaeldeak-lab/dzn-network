[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $OutputDirectory)

# Builds the real Windows service entry points and their fixed helper scripts.
# This is a development artifact, not an installer or an authenticated release
# bundle. Its manifest detects accidental changes, not a hostile replacement.
# The bundle deliberately contains no model, credentials or write provider.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or [IntPtr]::Size -ne 8 -or
    -not [IO.Path]::IsPathRooted($OutputDirectory)) { throw 'A 64-bit Windows host and absolute output path are required.' }
$output = [IO.Path]::GetFullPath($OutputDirectory)
if ([IO.Directory]::Exists($output) -or [IO.File]::Exists($output)) { throw 'Output directory already exists.' }
$parent = [IO.Path]::GetDirectoryName($output)
if (-not [IO.Directory]::Exists($parent)) { throw 'Output parent does not exist.' }
$windows = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
$compiler = Join-Path $windows 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $compiler
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') {
  throw 'The Windows compiler signature is unavailable or invalid.'
}

# Never replace an existing bundle or remove files when a build fails.
$null = New-Item -ItemType Directory -Path $output -ErrorAction Stop
$programs = @(
  @{ source = 'windows-runner-service.cs'; target = 'dzn-autopilot-runner.exe'; reference = 'System.ServiceProcess.dll' },
  @{ source = 'windows-watchdog-service.cs'; target = 'dzn-autopilot-watchdog.exe'; reference = 'System.ServiceProcess.dll' },
  @{ source = 'job-watchdog.cs'; target = 'job-watchdog.exe'; reference = $null }
)
foreach ($program in $programs) {
  $source = Join-Path $PSScriptRoot $program.source
  $target = Join-Path $output $program.target
  $arguments = @('/nologo', '/target:exe', '/platform:x64', ('/out:' + $target))
  if ($program.reference) { $arguments += ('/reference:' + $program.reference) }
  $arguments += $source
  if ($program.source -in @('windows-runner-service.cs', 'windows-watchdog-service.cs')) {
    $arguments += (Join-Path $PSScriptRoot 'windows-local-status-broker.cs')
  }
  & $compiler @arguments
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($target)) { throw 'Windows service compilation failed.' }
}
$helpers = @('check-windows-host-state.ps1', 'send-windows-service-status.ps1',
  'provision-windows-status-credential.ps1', 'get-windows-github-app-key.ps1', 'create-windows-host-layout.ps1',
  'stage-windows-host-file.ps1', 'offline-proposal-worker.mjs')
foreach ($helper in $helpers) {
  [IO.File]::Copy((Join-Path $PSScriptRoot $helper), (Join-Path $output $helper), $false)
}
$files = @($programs | ForEach-Object { $_.target }) + $helpers
$entries = foreach ($name in $files) {
  $file = Get-Item -LiteralPath (Join-Path $output $name)
  [ordered]@{ name = $name; size = $file.Length; sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
}
$manifest = [ordered]@{ version = 1; readyToInstall = $false; kind = 'development-service-bundle'; files = @($entries) }
$manifestPath = Join-Path $output 'manifest.json'
[IO.File]::WriteAllText($manifestPath, (($manifest | ConvertTo-Json -Depth 5) + "`n"), [Text.UTF8Encoding]::new($false))
Write-Output ($manifest | ConvertTo-Json -Depth 5 -Compress)
