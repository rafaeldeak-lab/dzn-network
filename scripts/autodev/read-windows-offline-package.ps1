# Read-only package validation. The calling installer must authenticate this
# script and supply a manifest digest from its own trusted release metadata.
function Get-DznOfflineStagePlan {
  param([Parameter(Mandatory = $true)] [string] $PackageDirectory,
        [Parameter(Mandatory = $true)] [string] $ExpectedManifestSha256)
  Set-StrictMode -Version Latest
  $ErrorActionPreference = 'Stop'
  if ($PackageDirectory -notmatch '^[A-Za-z]:\\' -or $PackageDirectory.Substring(2).Contains(':') -or
      $PackageDirectory -match '[\x00-\x1f]' -or $ExpectedManifestSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'invalid package' }
  $root = [IO.Path]::GetFullPath($PackageDirectory)
  $rootItem = Get-Item -LiteralPath $root -Force
  if (-not $rootItem.PSIsContainer -or ($rootItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'invalid package' }
  $manifestPath = Join-Path $root 'offline-runtime-manifest.json'
  function Read-VerifiedFile([string] $Path, [long] $Minimum, [long] $Maximum, [string] $Expected) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
        $item.Length -lt $Minimum -or $item.Length -gt $Maximum) { throw 'invalid package' }
    $stream = [IO.FileStream]::new($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $digest = [Security.Cryptography.SHA256]::Create()
    try {
      if ($stream.Length -ne $item.Length) { throw 'invalid package' }
      $actual = ([BitConverter]::ToString($digest.ComputeHash($stream))).Replace('-', '').ToLowerInvariant()
      if ($actual -cne $Expected) { throw 'invalid package' }
      return [long] $stream.Length
    } finally { $digest.Dispose(); $stream.Dispose() }
  }
  $manifestSize = Read-VerifiedFile $manifestPath 2 65536 $ExpectedManifestSha256
  # Read a second time and recheck the digest, so a changed source is denied.
  $bytes = [IO.File]::ReadAllBytes($manifestPath)
  $digest = [Security.Cryptography.SHA256]::Create()
  try { $actual = ([BitConverter]::ToString($digest.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant() }
  finally { $digest.Dispose() }
  if ($bytes.Length -ne $manifestSize -or $actual -cne $ExpectedManifestSha256) { throw 'invalid package' }
  $text = [Text.UTF8Encoding]::new($false, $true).GetString($bytes)
  $manifest = ConvertFrom-Json -InputObject $text
  $names = @($manifest.PSObject.Properties.Name)
  if ($names.Count -ne 3 -or @('version','model','runtime').Where({ $_ -cnotin $names }).Count -ne 0 -or
      $manifest.version -isnot [int] -or $manifest.version -ne 1 -or $manifest.runtime -isnot [array] -or
      $manifest.runtime.Count -lt 1 -or $manifest.runtime.Count -gt 128) { throw 'invalid package' }
  $entries = @($manifest.model) + @($manifest.runtime)
  $modelRoot = Get-Item -LiteralPath (Join-Path $root 'model') -Force
  if (-not $modelRoot.PSIsContainer -or ($modelRoot.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'invalid package' }
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $plan = [Collections.Generic.List[object]]::new()
  $foundExecutable = $false
  for ($index = 0; $index -lt $entries.Count; $index++) {
    $entry = $entries[$index]
    if ($null -eq $entry) { throw 'invalid package' }
    $fields = @($entry.PSObject.Properties.Name)
    if ($fields.Count -ne 3 -or @('name','size','sha256').Where({ $_ -cnotin $fields }).Count -ne 0 -or
        $entry.name -isnot [string] -or $entry.sha256 -isnot [string] -or
        $entry.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $entry.size -isnot [int] -and $entry.size -isnot [long]) { throw 'invalid package' }
    $name = $entry.name
    if ($index -eq 0) {
      if ($name -cne 'model.gguf' -or $entry.size -lt 1 -or $entry.size -gt 68719476736) { throw 'invalid package' }
      $directory = 'model'
    } else {
      if (($name -cne 'llama-cli.exe' -and $name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.dll$') -or
          $name -match '^(?i:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)' -or $entry.size -lt 1 -or $entry.size -gt 536870912) { throw 'invalid package' }
      if ($name -ceq 'llama-cli.exe') { $foundExecutable = $true }
      $directory = 'runtime'
    }
    if (-not $seen.Add($directory + '\' + $name)) { throw 'invalid package' }
    $source = Join-Path (Join-Path $root $directory) $name
    $actualSize = Read-VerifiedFile $source 1 ([long] $entry.size) $entry.sha256
    if ($actualSize -ne $entry.size) { throw 'invalid package' }
    $plan.Add([pscustomobject]@{ Source = $source; Target = ($directory + '\' + $name); Size = [long] $entry.size; Sha256 = $entry.sha256 })
  }
  if (-not $foundExecutable) { throw 'invalid package' }
  # A runtime directory is a read grant: do not silently install extra files.
  $runtimeRoot = Get-Item -LiteralPath (Join-Path $root 'runtime') -Force
  if (-not $runtimeRoot.PSIsContainer -or ($runtimeRoot.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'invalid package' }
  $runtimeItems = @(Get-ChildItem -LiteralPath $runtimeRoot.FullName -Force | Select-Object -First 129)
  if ($runtimeItems.Count -ne $manifest.runtime.Count) { throw 'invalid package' }
  foreach ($item in $runtimeItems) {
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or
        -not $seen.Contains('runtime\' + $item.Name)) { throw 'invalid package' }
  }
  $plan.Add([pscustomobject]@{ Source = $manifestPath; Target = 'bin\offline-runtime-manifest.json'; Size = $manifestSize; Sha256 = $ExpectedManifestSha256 })
  # Emit individual entries: the installer wraps the output in @() and must
  # count and stage each file, rather than receiving one nested array.
  return $plan.ToArray()
}
