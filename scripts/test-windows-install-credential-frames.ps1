Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# Test the exact functions from the installer template without staging files,
# requiring elevation or using real credentials.
$path = Join-Path $PSScriptRoot 'autodev\install-windows-offline-package.template.ps1'
$tokens = $null; $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
if ($errors.Count -ne 0) { throw 'Installer template is invalid.' }
foreach ($name in @('Read-DznInstallFrames', 'Send-DznInstallFrames')) {
  $functions = @($ast.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name }, $true))
  if ($functions.Count -ne 1) { throw 'Installer function unavailable.' }
  . ([ScriptBlock]::Create($functions[0].Extent.Text))
}
function New-TestFrames {
  $result = [Collections.Generic.List[byte[]]]::new()
  foreach ($text in @(('a' * 48), ('b' * 48), ('c' * 48), ('d' * 48), "-----BEGIN PRIVATE KEY-----`nAQID`n-----END PRIVATE KEY-----`n")) {
    $result.Add([Text.Encoding]::ASCII.GetBytes($text))
  }
  return ,$result
}
function Roundtrip([Collections.Generic.List[byte[]]] $Frames) {
  $stream = [IO.MemoryStream]::new()
  try {
    Send-DznInstallFrames $stream $Frames
    $stream.Position = 0
    return ,(Read-DznInstallFrames $stream)
  } finally { $stream.Dispose() }
}
function Expect-Denied([Collections.Generic.List[byte[]]] $Frames) {
  $denied = $false
  try { $null = Roundtrip $Frames } catch { $denied = $true }
  if (-not $denied) { throw 'Invalid private frames were accepted.' }
}
$valid = New-TestFrames
$received = Roundtrip $valid
if ($received.Count -ne 5) { throw 'Credential frames were not preserved.' }
for ($index = 0; $index -lt 5; $index++) {
  if ([Convert]::ToBase64String($received[$index]) -cne [Convert]::ToBase64String($valid[$index])) { throw 'Credential bytes changed.' }
  [Array]::Clear($received[$index], 0, $received[$index].Length)
}
# Confirm that the installed provisioner's actual frame reader understands
# exactly what the outer installer writes, including the four-byte lengths.
$provisionerPath = Join-Path $PSScriptRoot 'autodev\provision-windows-credential-bundle.ps1'
$provisioner = [Management.Automation.Language.Parser]::ParseFile($provisionerPath, [ref]$tokens, [ref]$errors)
$readers = @($provisioner.FindAll({ param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq 'Read-Frame' }, $true))
if ($errors.Count -ne 0 -or $readers.Count -ne 1) { throw 'Provisioner frame reader unavailable.' }
. ([ScriptBlock]::Create($readers[0].Extent.Text))
$stream = [IO.MemoryStream]::new()
try {
  Send-DznInstallFrames $stream $valid; $stream.Position = 0
  for ($index = 0; $index -lt 5; $index++) {
    $value = Read-Frame $stream $(if ($index -eq 4) { 32768 } else { 256 })
    try { if ([Convert]::ToBase64String($value) -cne [Convert]::ToBase64String($valid[$index])) { throw 'Provisioner received different bytes.' } }
    finally { [Array]::Clear($value, 0, $value.Length) }
  }
  if ($stream.ReadByte() -ne -1) { throw 'Unexpected bytes follow credential frames.' }
} finally { $stream.Dispose() }
$duplicate = New-TestFrames; $duplicate[1] = $duplicate[0]; Expect-Denied $duplicate
$invalid = New-TestFrames; $invalid[0][0] = 10; Expect-Denied $invalid
$short = New-TestFrames; $short[0] = [Text.Encoding]::ASCII.GetBytes('short'); Expect-Denied $short
$badKey = New-TestFrames; $badKey[4] = [Text.Encoding]::ASCII.GetBytes('not a private key'); Expect-Denied $badKey
$mismatchedKey = New-TestFrames; $mismatchedKey[4] = [Text.Encoding]::ASCII.GetBytes("-----BEGIN RSA PRIVATE KEY-----`nAQID`n-----END PRIVATE KEY-----`n"); Expect-Denied $mismatchedKey
$tooLarge = New-TestFrames; $tooLarge[0] = [byte[]]::new(257); Expect-Denied $tooLarge
$stream = [IO.MemoryStream]::new()
try {
  Send-DznInstallFrames $stream $valid; $stream.WriteByte(0); $stream.Position = 0
  $denied = $false
  try { $null = Read-DznInstallFrames $stream } catch { $denied = $true }
  if (-not $denied) { throw 'Trailing credential bytes were accepted.' }
} finally { $stream.Dispose() }
$truncated = [IO.MemoryStream]::new([byte[]]@(0, 0, 0, 32, 65))
try {
  $denied = $false
  try { $null = Read-DznInstallFrames $truncated } catch { $denied = $true }
  if (-not $denied) { throw 'Truncated credential bytes were accepted.' }
} finally { $truncated.Dispose() }
# Exercise the same framed bytes over a genuine Windows PowerShell private
# stdin pipe. The child returns only a boolean, never credential data.
$escapedPath = $path.Replace("'", "''")
$childCode = @"
`$ErrorActionPreference='Stop'; `$t=`$null; `$e=`$null
`$a=[Management.Automation.Language.Parser]::ParseFile('$escapedPath',[ref]`$t,[ref]`$e)
`$f=@(`$a.FindAll({param(`$n) `$n -is [Management.Automation.Language.FunctionDefinitionAst] -and `$n.Name -ceq 'Read-DznInstallFrames'},`$true))
if (`$e.Count -ne 0 -or `$f.Count -ne 1 -or -not [Console]::IsInputRedirected) { exit 1 }
. ([ScriptBlock]::Create(`$f[0].Extent.Text))
`$v=Read-DznInstallFrames ([Console]::OpenStandardInput())
try { if (`$v.Count -ne 5 -or `$v[0].Length -ne 48 -or `$v[0][0] -ne 97 -or `$v[4].Length -lt 40) { exit 1 }; Write-Output '{"ok":true}' }
finally { foreach (`$item in `$v) { [Array]::Clear(`$item,0,`$item.Length) } }
"@
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$start.Arguments = '-NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($childCode))
$start.UseShellExecute = $false; $start.CreateNoWindow = $true
$start.RedirectStandardInput = $true; $start.RedirectStandardOutput = $true; $start.RedirectStandardError = $true
$child = [Diagnostics.Process]::Start($start)
try {
  Send-DznInstallFrames $child.StandardInput.BaseStream $valid
  $child.StandardInput.Close()
  if (-not $child.WaitForExit(10000)) { $child.Kill(); throw 'Private child pipe timed out.' }
  if ($child.ExitCode -ne 0 -or $child.StandardOutput.ReadToEnd().Trim() -cne '{"ok":true}') { throw 'Private child pipe failed.' }
} finally { $child.Dispose() }
foreach ($frame in $valid) { [Array]::Clear($frame, 0, $frame.Length) }
Write-Output 'Installer private-frame preflight: bounded, distinct credentials and exact binary forwarding passed; no installation performed.'
