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
$gitRoot = Join-Path $programFiles 'Git'
$git = Join-Path $gitRoot 'cmd\git.exe'
$gitSignature = Get-AuthenticodeSignature -LiteralPath $git
if ($gitSignature.Status -ne 'Valid') { throw 'The Git runtime signature is unavailable or invalid.' }
# A valid signature on one executable does not authenticate its helpers. Do
# not sign a tree whose files or ancestor paths are writable by ordinary users.
$guardText = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'check-windows-host-state.ps1')).Replace("`r`n", "`n")
$guardHash = [Security.Cryptography.SHA256]::Create()
try { $observedGuardHash = ([BitConverter]::ToString($guardHash.ComputeHash([Text.Encoding]::UTF8.GetBytes($guardText)))).Replace('-', '').ToLowerInvariant() }
finally { $guardHash.Dispose() }
if ($observedGuardHash -cne '8a0777c1c23cf9345195dd1053c0b84a5244085c21c1d749e04c88a8c661dc7f') { throw 'The host verifier is unavailable.' }
$guard = [ScriptBlock]::Create($guardText)
$gitItems = @(Get-Item -LiteralPath $gitRoot -Force) + @(Get-ChildItem -LiteralPath $gitRoot -Force -Recurse -ErrorAction Stop)
if ($gitItems.Count -lt 4 -or $gitItems.Count -gt 30001) { throw 'The Git runtime is unavailable.' }
foreach ($item in $gitItems) {
  $observed = (& $guard -Path $item.FullName -NoExitOnFailure | ConvertFrom-Json)
  if (-not $observed.ok -or $observed.reason -ne 'protected_acl_observed') { throw 'The Git runtime source is not protected.' }
}
# Fingerprint the complete distribution, including every helper and DLL. The
# release installer must authenticate this metadata and verify the installed
# tree and its ACLs before the host can use Git.
$gitFingerprint = & $node -e "const p=require(process.argv[1]); process.stdout.write(JSON.stringify(p.fingerprintGitRuntime(process.argv[2])))" (Join-Path $PSScriptRoot 'git-runtime-fingerprint.ts') $gitRoot
if ($LASTEXITCODE -ne 0) { throw 'The Git runtime fingerprint is unavailable.' }
$gitPin = $gitFingerprint | ConvertFrom-Json
if ($gitPin.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $gitPin.files -lt 3 -or $gitPin.directories -lt 1 -or $gitPin.bytes -lt 1) { throw 'The Git runtime fingerprint is invalid.' }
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
    sandbox = [ordered]@{ path = $codex; sha256 = (Get-FileHash -LiteralPath $codex -Algorithm SHA256).Hash.ToLowerInvariant() };
    git = [ordered]@{ root = (Join-Path $programFiles 'DZN-Autopilot\git'); sha256 = $gitPin.sha256; files = $gitPin.files; directories = $gitPin.directories; bytes = $gitPin.bytes } };
  files = @($entries) }
$manifestPath = Join-Path $output 'manifest.json'
[IO.File]::WriteAllText($manifestPath, (($manifest | ConvertTo-Json -Depth 5) + "`n"), [Text.UTF8Encoding]::new($false))
Write-Output ($manifest | ConvertTo-Json -Depth 5 -Compress)
