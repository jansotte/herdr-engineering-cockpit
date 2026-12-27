<#
.SYNOPSIS
  Adds, removes or checks one entry of the *user* PATH (HKCU\Environment), the way herdr-core's
  own installer does: the raw value is read unexpanded, its registry type (REG_EXPAND_SZ / REG_SZ)
  is kept, every other entry is preserved in order, and duplicates are refused.
  The previous value is saved to -BackupDir before any change.
  herdr-core reads this value at every launch, so no restart is needed.

.EXAMPLE
  .\tools\user-path.ps1 -Check  -Entry "%LOCALAPPDATA%\Programs\Git\bin"
  .\tools\user-path.ps1 -Add    -Entry "%LOCALAPPDATA%\Programs\Git\bin"
  .\tools\user-path.ps1 -Remove -Entry "%LOCALAPPDATA%\Programs\Git\bin"
#>
param(
  [Parameter(Mandatory)] [string]$Entry,
  [switch]$Add, [switch]$Remove, [switch]$Check,
  [string]$BackupDir = (Join-Path $env:USERPROFILE ".config\herdr-app-backups")
)
$ErrorActionPreference = "Stop"
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
$raw = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$kind = if ($key.GetValueNames() -contains "Path") { $key.GetValueKind("Path") } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
$norm = { param($p) ([Environment]::ExpandEnvironmentVariables($p)).Trim().TrimEnd('\').ToLowerInvariant() }
$parts = @($raw -split ';' | Where-Object { $_ -ne '' })
$target = & $norm $Entry
$present = @($parts | Where-Object { (& $norm $_) -eq $target })

if ($Check -or (-not $Add -and -not $Remove)) {
  [pscustomobject]@{ entry = $Entry; present = ($present.Count -gt 0); count = $present.Count; kind = "$kind"; entries = $parts.Count } | ConvertTo-Json -Compress
  return
}

New-Item -ItemType Directory -Force $BackupDir | Out-Null
$backup = Join-Path $BackupDir ("user-path-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".txt")
[IO.File]::WriteAllText($backup, "kind=$kind`r`n$raw")

if ($Add) {
  if ($present.Count -gt 0) { Write-Output "already present; nothing changed (backup $backup)"; return }
  $new = if ($raw) { "$($raw.TrimEnd(';'));$Entry" } else { $Entry }
  $key.SetValue("Path", $new, $kind)
  Write-Output "added $Entry (kind $kind, $($parts.Count) entries kept; backup $backup)"
}
if ($Remove) {
  if ($present.Count -eq 0) { Write-Output "not present; nothing changed"; return }
  $new = ($parts | Where-Object { (& $norm $_) -ne $target }) -join ';'
  $key.SetValue("Path", $new, $kind)
  Write-Output "removed $Entry ($($parts.Count - $present.Count) entries kept; backup $backup)"
}
# Tell running programs the environment changed (new terminals in Explorer etc.).
Add-Type -Namespace W -Name N -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Auto)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);'
$r = [UIntPtr]::Zero; [W.N]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, "Environment", 2, 2000, [ref]$r) | Out-Null
