[CmdletBinding()]
param([Parameter(Mandatory = $true)] [string] $OutputDirectory)

# Builds the real Windows service entry points and their fixed helper scripts.
# This is a development artifact, not an installer or an authenticated release
# bundle. Its manifest detects accidental changes, not a hostile replacement.
# It contains the gated publisher code but no model or credentials.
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
$env:PSModulePath = Join-Path $windows 'System32\WindowsPowerShell\v1.0\Modules'
$compiler = Join-Path $windows 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$powershell = Join-Path $windows 'System32\WindowsPowerShell\v1.0\powershell.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $compiler
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') {
  throw 'The Windows compiler signature is unavailable or invalid.'
}
$powershellSignature = Get-AuthenticodeSignature -LiteralPath $powershell
if ($powershellSignature.Status -ne 'Valid' -or $powershellSignature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') {
  throw 'The Windows PowerShell signature is unavailable or invalid.'
}

# Never replace an existing bundle or remove files when a build fails.
$null = New-Item -ItemType Directory -Path $output -ErrorAction Stop
$programFiles = [Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)
$node = Join-Path $programFiles 'nodejs\node.exe'
$nodeSignature = Get-AuthenticodeSignature -LiteralPath $node
if ($nodeSignature.Status -ne 'Valid' -or $nodeSignature.SignerCertificate.Subject -notmatch '(^|,\s*)O=OpenJS Foundation(,|$)') {
  throw 'The installed Node runtime signature is unavailable or invalid.'
}
$nodeVersion = & $node -p 'process.versions.node'
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^24\.\d+\.\d+$') { throw 'The host requires Node 24.' }
$codex = (Get-Command -Name 'codex.exe' -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if (-not [IO.Path]::IsPathRooted($codex) -or [IO.Path]::GetFileName($codex) -ine 'codex.exe') { throw 'The sandbox executable is unavailable.' }
$codexSignature = Get-AuthenticodeSignature -LiteralPath $codex
if ($codexSignature.Status -ne 'Valid' -or $codexSignature.SignerCertificate.Subject -notmatch '(^|,\s*)O="?OpenAI OpCo, LLC"?(,|$)') {
  throw 'The sandbox executable signature is unavailable or invalid.'
}
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$bridge = Join-Path $output 'runner-snapshot.cjs'
$entry = Join-Path $PSScriptRoot 'windows-snapshot-bridge.ts'
$dispatchBridge = Join-Path $output 'runner-dispatch.cjs'
$dispatchEntry = Join-Path $PSScriptRoot 'windows-dispatch-bridge.ts'
$publishBridge = Join-Path $output 'runner-publish.cjs'
$publishEntry = Join-Path $PSScriptRoot 'windows-publish-bridge.ts'
$recoveryBridge = Join-Path $output 'watchdog-recovery.cjs'
$recoveryEntry = Join-Path $PSScriptRoot 'windows-recovery-bridge.ts'
Push-Location -LiteralPath $repo
try {
  & $node -e "require('esbuild').buildSync({entryPoints:[process.argv[1]],outfile:process.argv[2],bundle:true,platform:'node',format:'cjs',target:'node24',logLevel:'silent'})" $entry $bridge
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($bridge)) { throw 'Snapshot bridge compilation failed.' }
  & $node -e "require('esbuild').buildSync({entryPoints:[process.argv[1]],outfile:process.argv[2],bundle:true,platform:'node',format:'cjs',target:'node24',logLevel:'silent'})" $dispatchEntry $dispatchBridge
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($dispatchBridge)) { throw 'Dispatch bridge compilation failed.' }
  & $node -e "require('esbuild').buildSync({entryPoints:[process.argv[1]],outfile:process.argv[2],bundle:true,platform:'node',format:'cjs',target:'node24',logLevel:'silent'})" $publishEntry $publishBridge
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($publishBridge)) { throw 'Publish bridge compilation failed.' }
  & $node -e "require('esbuild').buildSync({entryPoints:[process.argv[1]],outfile:process.argv[2],bundle:true,platform:'node',format:'cjs',target:'node24',logLevel:'silent'})" $recoveryEntry $recoveryBridge
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($recoveryBridge)) { throw 'Recovery bridge compilation failed.' }
} finally { Pop-Location }
$nodeHash = (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant()
$bridgeHash = (Get-FileHash -LiteralPath $bridge -Algorithm SHA256).Hash.ToLowerInvariant()
$dispatchHash = (Get-FileHash -LiteralPath $dispatchBridge -Algorithm SHA256).Hash.ToLowerInvariant()
$publishHash = (Get-FileHash -LiteralPath $publishBridge -Algorithm SHA256).Hash.ToLowerInvariant()
$recoveryHash = (Get-FileHash -LiteralPath $recoveryBridge -Algorithm SHA256).Hash.ToLowerInvariant()
$powershellHash = (Get-FileHash -LiteralPath $powershell -Algorithm SHA256).Hash.ToLowerInvariant()
$pinsPath = Join-Path $output 'runner-bundle-pins.cs'
$pins = 'internal static class DznSnapshotPins { public const string NodeSha256 = "' + $nodeHash + '"; public const string BridgeSha256 = "' + $bridgeHash + '"; public const string DispatchBridgeSha256 = "' + $dispatchHash + '"; public const string PublishBridgeSha256 = "' + $publishHash + '"; public const string RecoveryBridgeSha256 = "' + $recoveryHash + '"; public const string PowerShellSha256 = "' + $powershellHash + '"; }'
[IO.File]::WriteAllText($pinsPath, $pins, [Text.UTF8Encoding]::new($false))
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
    $arguments += (Join-Path $PSScriptRoot 'windows-contained-process.cs')
  }
  if ($program.source -in @('windows-runner-service.cs', 'windows-watchdog-service.cs')) { $arguments += $pinsPath }
  & $compiler @arguments
  if ($LASTEXITCODE -ne 0 -or -not [IO.File]::Exists($target)) { throw 'Windows service compilation failed.' }
}
$helpers = @('check-windows-host-state.ps1', 'send-windows-service-status.ps1', 'get-windows-broker-credential.ps1',
  'provision-windows-status-credential.ps1', 'provision-windows-credential-bundle.ps1', 'provision-windows-status-permit.ps1', 'provision-windows-recovery-permit.ps1', 'register-windows-services.ps1', 'get-windows-github-app-key.ps1', 'get-windows-owner-credential.ps1', 'create-windows-host-layout.ps1',
  'stage-windows-host-file.ps1', 'read-windows-offline-package.ps1', 'stage-windows-offline-package.ps1',
  'read-windows-signed-release.ps1', 'install-windows-offline-package.template.ps1', 'build-windows-outer-installer.ps1',
  'bootstrap-windows-offline-package.template.ps1', 'build-windows-offline-bootstrap.ps1', 'offline-proposal-worker.mjs')
foreach ($helper in $helpers) {
  [IO.File]::Copy((Join-Path $PSScriptRoot $helper), (Join-Path $output $helper), $false)
}
$files = @($programs | ForEach-Object { $_.target }) + $helpers + @('runner-snapshot.cjs', 'runner-dispatch.cjs', 'runner-publish.cjs', 'watchdog-recovery.cjs')
$entries = foreach ($name in $files) {
  $file = Get-Item -LiteralPath (Join-Path $output $name)
  [ordered]@{ name = $name; size = $file.Length; sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
}
$manifest = [ordered]@{ version = 1; readyToInstall = $false; kind = 'development-service-bundle';
  hostExecutables = [ordered]@{ node = [ordered]@{ path = $node; sha256 = $nodeHash };
    sandbox = [ordered]@{ path = $codex; sha256 = (Get-FileHash -LiteralPath $codex -Algorithm SHA256).Hash.ToLowerInvariant() } };
  files = @($entries) }
$manifestPath = Join-Path $output 'manifest.json'
[IO.File]::WriteAllText($manifestPath, (($manifest | ConvertTo-Json -Depth 5) + "`n"), [Text.UTF8Encoding]::new($false))
Write-Output ($manifest | ConvertTo-Json -Depth 5 -Compress)
