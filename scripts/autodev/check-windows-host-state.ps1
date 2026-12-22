[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string] $Path
)

# Read-only preflight for a host-owned file or directory and every parent.
# This is deliberately stricter than an effective-access check: any allow ACE
# granting a write-like right to an untrusted principal fails, even when some
# other ACE might deny it. It is not a replacement for an exclusive file handle,
# secure installation, worker isolation, or checks immediately before use.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$result = [ordered]@{ ok = $false; reason = 'unavailable'; path = $null; unsafePath = $null }
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or
      $Path -notmatch '^[A-Za-z]:\\' -or $Path.Substring(2).Contains(':') -or
      $Path -match '[\x00-\x1f]' -or $Path.StartsWith('\\')) {
    throw 'invalid_path'
  }
  $full = [IO.Path]::GetFullPath($Path)
  $root = [IO.Path]::GetPathRoot($full)
  if (-not $root -or $full.TrimEnd('\') -eq $root.TrimEnd('\')) { throw 'invalid_path' }
  $drive = [IO.DriveInfo]::new($root)
  if ($drive.DriveType -ne [IO.DriveType]::Fixed) { throw 'unsafe_drive' }
  $result.path = $full
  $trusted = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
  # FILE_WRITE_DATA, FILE_APPEND_DATA, FILE_WRITE_EA, FILE_DELETE_CHILD,
  # FILE_WRITE_ATTRIBUTES, DELETE, WRITE_DAC, WRITE_OWNER, GENERIC_ALL,
  # GENERIC_WRITE and MAXIMUM_ALLOWED. Inherited generic ACEs count too.
  [long] $writeMask = 0x10000000 -bor 0x40000000 -bor 0x02000000 -bor 0x00010000 -bor 0x00040000 -bor 0x00080000 -bor 0x00000100 -bor 0x00000040 -bor 0x00000010 -bor 0x00000004 -bor 0x00000002
  # Parents may allow creation of unrelated siblings, but must not allow an
  # untrusted principal to remove children, alter attributes or change ACLs.
  [long] $parentMask = 0x10000000 -bor 0x40000000 -bor 0x02000000 -bor 0x00010000 -bor 0x00040000 -bor 0x00080000 -bor 0x00000100 -bor 0x00000040
  $current = $full
  while ($true) {
    $result.unsafePath = $current
    $item = Get-Item -LiteralPath $current -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'reparse_point' }
    $acl = Get-Acl -LiteralPath $current
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if (($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclPresent) -eq 0 -or
        $null -eq $descriptor.DiscretionaryAcl) { throw 'acl_unavailable' }
    $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($owner -notin $trusted) { throw 'untrusted_owner' }
    $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if ($null -eq $rules) { throw 'acl_unavailable' }
    foreach ($rule in $rules) {
      if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
          ($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0) { continue }
      $principal = $rule.IdentityReference.Value
      $mask = if ($current -eq $full) { $writeMask } else { $parentMask }
      if ($principal -notin $trusted -and (([long] $rule.FileSystemRights -band $mask) -ne 0)) {
        throw 'untrusted_write_access'
      }
    }
    if ($current.TrimEnd('\') -eq $root.TrimEnd('\')) { break }
    $parent = [IO.Directory]::GetParent($current)
    if ($null -eq $parent -or $parent.FullName -eq $current) { throw 'invalid_parent' }
    $current = $parent.FullName
  }
  $result.ok = $true; $result.reason = 'protected_acl_observed'; $result.unsafePath = $null
} catch {
  $allowed = @('invalid_path', 'unsafe_drive', 'reparse_point', 'untrusted_owner', 'acl_unavailable', 'untrusted_write_access', 'invalid_parent')
  $message = $_.Exception.Message
  $result.reason = if ($message -in $allowed) { $message } else { 'unavailable' }
}
$result | ConvertTo-Json -Compress
if (-not $result.ok) { exit 1 }
