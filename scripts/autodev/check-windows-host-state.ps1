[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string] $Path,
  [switch] $Confidential,
  [ValidateSet('runner', 'watchdog')]
  [string] $ServiceReader,
  [switch] $RunnerState,
  [switch] $RunnerWorkspace,
  [switch] $NoExitOnFailure
)

# Read-only preflight for a host-owned file or directory and every parent.
# This is deliberately stricter than an effective-access check: any allow ACE
# granting a write-like right to an untrusted principal fails, even when some
# other ACE might deny it. It is not a replacement for an exclusive file handle,
# secure installation, worker isolation, or checks immediately before use.
# Confidential applies to the exact target only. Windows can allow traversal
# without listing a parent, so every credential file must be checked itself;
# checking its containing directory does not prove its descendants are private.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$result = [ordered]@{ ok = $false; reason = 'unavailable'; path = $null; unsafePath = $null; confidential = [bool] $Confidential }
try {
  if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or
      $Path -notmatch '^[A-Za-z]:\\' -or $Path.Substring(2).Contains(':') -or
      $Path -match '[\x00-\x1f]' -or $Path.StartsWith('\\')) {
    throw 'invalid_path'
  }
  $full = [IO.Path]::GetFullPath($Path)
  $root = [IO.Path]::GetPathRoot($full)
  if (-not $root -or $full.TrimEnd('\') -eq $root.TrimEnd('\')) { throw 'invalid_path' }
  $stateRoot = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot\state')).TrimEnd('\')
  $workspaceRoot = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::ProgramFiles)) 'DZN-Autopilot\workspaces')).TrimEnd('\')
  if ($RunnerState -and $RunnerWorkspace) { throw 'invalid_path' }
  $writableRoot = if ($RunnerState) { $stateRoot } elseif ($RunnerWorkspace) { $workspaceRoot } else { $null }
  if ($writableRoot -and (-not $Confidential -or $ServiceReader -ne 'runner' -or
      (-not [string]::Equals($full.TrimEnd('\'), $writableRoot, [StringComparison]::OrdinalIgnoreCase) -and
       -not $full.StartsWith($writableRoot + '\', [StringComparison]::OrdinalIgnoreCase)))) { throw 'invalid_path' }
  $drive = [IO.DriveInfo]::new($root)
  if ($drive.DriveType -ne [IO.DriveType]::Fixed) { throw 'unsafe_drive' }
  $result.path = $full
  $trusted = @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
  # A credential may additionally be readable by exactly its own virtual
  # service account. These are fixed Windows service SIDs, never caller input.
  $readerSid = switch ($ServiceReader) {
    'runner' { 'S-1-5-80-214255616-708693524-2234334954-3570823928-2567963350' }
    'watchdog' { 'S-1-5-80-4264948623-3904248776-1230429841-1964764225-1604068292' }
    default { $null }
  }
  # FILE_WRITE_DATA, FILE_APPEND_DATA, FILE_WRITE_EA, FILE_DELETE_CHILD,
  # FILE_WRITE_ATTRIBUTES, DELETE, WRITE_DAC, WRITE_OWNER, GENERIC_ALL,
  # GENERIC_WRITE and MAXIMUM_ALLOWED. Inherited generic ACEs count too.
  [long] $writeMask = 0x10000000 -bor 0x40000000 -bor 0x02000000 -bor 0x00010000 -bor 0x00040000 -bor 0x00080000 -bor 0x00000100 -bor 0x00000040 -bor 0x00000010 -bor 0x00000004 -bor 0x00000002
  # Parents may allow creation of unrelated siblings, but must not allow an
  # untrusted principal to remove children, alter attributes or change ACLs.
  [long] $parentMask = 0x10000000 -bor 0x40000000 -bor 0x02000000 -bor 0x00010000 -bor 0x00040000 -bor 0x00080000 -bor 0x00000100 -bor 0x00000040
  # For a credential file or its private directory, untrusted users must not
  # be able to read data, inspect extended attributes, or execute its contents.
  [long] $privateMask = [long] 2147483648 -bor 0x20000000 -bor 0x00000001 -bor 0x00000008 -bor 0x00000020 -bor 0x00000080
  $current = $full
  while ($true) {
    $result.unsafePath = $current
    $item = Get-Item -LiteralPath $current -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'reparse_point' }
    # Read descriptors through the runtime rather than loading a PowerShell
    # module selected by the process environment. Both Windows PowerShell 5.1
    # and PowerShell 7 support one of these native .NET entry points.
    if ($item.PSObject.Methods['GetAccessControl']) {
      $acl = $item.GetAccessControl()
    } else {
      $acl = [IO.FileSystemAclExtensions]::GetAccessControl($item)
    }
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if (($descriptor.ControlFlags -band [Security.AccessControl.ControlFlags]::DiscretionaryAclPresent) -eq 0 -or
        $null -eq $descriptor.DiscretionaryAcl) { throw 'acl_unavailable' }
    $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    $insideState = $writableRoot -and ([string]::Equals($current.TrimEnd('\'), $writableRoot, [StringComparison]::OrdinalIgnoreCase) -or
      $current.StartsWith($writableRoot + '\', [StringComparison]::OrdinalIgnoreCase))
    # Runner-created SQLite files may be owned by its virtual account; the
    # state directory itself and every ancestor remain administrator-owned.
    $stateChild = $insideState -and -not [string]::Equals($current.TrimEnd('\'), $writableRoot, [StringComparison]::OrdinalIgnoreCase)
    if ($owner -notin $trusted -and -not ($stateChild -and $owner -eq $readerSid)) { throw 'untrusted_owner' }
    # Work from the raw DACL. The higher-level access-rule projection can omit
    # ACEs it cannot express; an unknown or conditional ACE must fail closed.
    foreach ($rule in $descriptor.DiscretionaryAcl) {
      if ($rule -isnot [Security.AccessControl.CommonAce] -or $rule.IsCallback -or
          $rule.AceQualifier -notin @([Security.AccessControl.AceQualifier]::AccessAllowed,
                                      [Security.AccessControl.AceQualifier]::AccessDenied)) { throw 'unsupported_ace' }
      if ($rule.AceQualifier -ne [Security.AccessControl.AceQualifier]::AccessAllowed -or
          (([int] $rule.AceFlags -band [int] [Security.AccessControl.AceFlags]::InheritOnly) -ne 0)) { continue }
      $principal = $rule.SecurityIdentifier.Value
      $mask = if ($current -eq $full) { $writeMask } else { $parentMask }
      if ($principal -notin $trusted -and (([long] $rule.AccessMask -band $mask) -ne 0)) {
        # Runner state is writable only by the trusted runner account. Do not
        # accept ACL/owner control or broad generic rights in its explicit ACE.
        # Isolation from the worker must also be enforced by the OS sandbox;
        # this ACL observation alone cannot establish that boundary.
        [long] $controlMask = 0x10000000 -bor 0x40000000 -bor 0x02000000 -bor 0x00040000 -bor 0x00080000
        if (-not ($insideState -and $principal -eq $readerSid -and
            (([long] $rule.AccessMask -band $controlMask) -eq 0))) { throw 'untrusted_write_access' }
      }
      if ($Confidential -and $current -eq $full -and $principal -notin $trusted -and $principal -ne $readerSid -and
          (([long] $rule.AccessMask -band $privateMask) -ne 0)) { throw 'untrusted_read_access' }
    }
    if ($current.TrimEnd('\') -eq $root.TrimEnd('\')) { break }
    $parent = [IO.Directory]::GetParent($current)
    if ($null -eq $parent -or $parent.FullName -eq $current) { throw 'invalid_parent' }
    $current = $parent.FullName
  }
  $result.ok = $true; $result.reason = 'protected_acl_observed'; $result.unsafePath = $null
} catch {
  $allowed = @('invalid_path', 'unsafe_drive', 'reparse_point', 'untrusted_owner', 'acl_unavailable', 'unsupported_ace', 'untrusted_write_access', 'untrusted_read_access', 'invalid_parent')
  $message = $_.Exception.Message
  $result.reason = if ($message -in $allowed) { $message } else { 'unavailable' }
}
$result | ConvertTo-Json -Compress
if (-not $result.ok -and -not $NoExitOnFailure) { exit 1 }
