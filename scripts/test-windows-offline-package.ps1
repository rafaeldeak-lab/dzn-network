param([string] $PackageDirectory, [string] $ExpectedManifestSha256)
$ErrorActionPreference = 'Stop'
try {
  . (Join-Path $PSScriptRoot 'autodev\read-windows-offline-package.ps1')
  $plan = @(Get-DznOfflineStagePlan -PackageDirectory $PackageDirectory -ExpectedManifestSha256 $ExpectedManifestSha256)
  [pscustomobject]@{ targets = @($plan | ForEach-Object { $_.Target }) } | ConvertTo-Json -Compress
  exit 0
} catch { Write-Output '{"ok":false}'; exit 1 }
