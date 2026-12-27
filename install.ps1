<#
.SYNOPSIS
  Installs the Engineering Cockpit into Herdr, or rolls an installation back.

.DESCRIPTION
  Install:  backs up every file it will touch, copies the layout, theme and cockpit mods into the
            Herdr config folder, merges the cockpit's key bindings into keys.json, installs the
            `cockpit` command shims and regenerates the native hc role templates.
  Rollback: restores a backup made by a previous install (files that did not exist then are removed).
  Never touches running terminals, the herdr-core process, Herdr's own shipped layouts/mods,
  credentials, task records or session state.

.EXAMPLE
  .\install.ps1                 # install from this repository
  .\install.ps1 -DryRun         # show what would change
  .\install.ps1 -ListBackups
  .\install.ps1 -Rollback latest
  .\install.ps1 -Rollback cockpit-20261120-120000
#>
[CmdletBinding()]
param(
  [string]$Target = (Join-Path $env:USERPROFILE ".config\herdr-app"),
  [string]$BackupRoot = (Join-Path $env:USERPROFILE ".config\herdr-app-backups"),
  [string]$BinDir = (Join-Path $env:USERPROFILE ".local\bin"),
  [string]$TemplateDir = (Join-Path $env:APPDATA "herdr-core\templates"),
  [string]$Rollback,
  [switch]$ListBackups,
  [switch]$DryRun,
  [switch]$SkipTemplates
)
$ErrorActionPreference = "Stop"
$Repo = Split-Path -Parent $MyInvocation.MyCommand.Path
$Src = Join-Path $Repo "herdr-app"
$Mods = @("cockpit", "cockpit-pane", "cockpit-toast", "cockpit-files", "cockpit-changes")
$Files = @("layouts\engineering-cockpit.json", "layouts\engineering-cockpit.svg", "themes\engineering-cockpit.json", "keys.json")
$Shims = @("cockpit.cmd", "cockpit")

function Say($m) { Write-Host "  $m" }
# Runs a native program without PowerShell 5.1 turning its stderr into a terminating error.
function Native([scriptblock]$b) { $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"; try { & $b 2>$null } finally { $ErrorActionPreference = $old } }

if ($ListBackups) {
  if (Test-Path $BackupRoot) { Get-ChildItem $BackupRoot -Directory | Sort-Object Name | ForEach-Object { $_.Name } }
  return
}

if ($Rollback) {
  if (-not (Test-Path $BackupRoot)) { throw "No backups in $BackupRoot" }
  $b = if ($Rollback -eq "latest") { Get-ChildItem $BackupRoot -Directory | Sort-Object Name | Select-Object -Last 1 } else { Get-Item (Join-Path $BackupRoot $Rollback) }
  if (-not $b) { throw "Backup not found: $Rollback" }
  $m = Get-Content (Join-Path $b.FullName "manifest.json") -Raw | ConvertFrom-Json
  Write-Host "Rolling back to $($b.Name) (made $($m.created) from $($m.commit))"
  foreach ($e in $m.entries) {
    $dest = $e.path
    $saved = Join-Path $b.FullName $e.saved
    if ($DryRun) { Say "$(if ($e.existed) {'restore'} else {'remove '}) $dest"; continue }
    if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
    if ($e.existed) {
      $parent = Split-Path -Parent $dest
      if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Force $parent | Out-Null }
      Copy-Item $saved $dest -Recurse -Force
    }
    Say "$(if ($e.existed) {'restored'} else {'removed '}) $dest"
  }
  Write-Host "Done. Herdr reloads changed files by itself."
  return
}

# ---- install ----
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is required (the cockpit command and installer use it)." }
if (-not (Test-Path $Target)) { throw "Herdr config folder not found: $Target. Install Herdr, open it once, then run this again." }
$commit = "uncommitted"
if (Test-Path (Join-Path $Repo ".git")) {
  $c = Native { git -C $Repo rev-parse --short HEAD }; if ($c) { $commit = "$c".Trim() }
  if (Native { git -C $Repo status --porcelain }) { $commit = "$commit+dirty" }
}

# Everything the install may change, as absolute paths.
$targets = @()
foreach ($f in $Files) { $targets += (Join-Path $Target $f) }
foreach ($mo in $Mods) { $targets += (Join-Path $Target "mods\$mo") }
foreach ($s in $Shims) { $targets += (Join-Path $BinDir $s) }
if (-not $SkipTemplates -and (Test-Path $TemplateDir)) { Get-ChildItem $TemplateDir -Filter "*.md" | Where-Object { (Get-Content $_.FullName -TotalCount 12) -match "^generated-by: cockpit" } | ForEach-Object { $targets += $_.FullName } }
foreach ($r in (Get-ChildItem (Join-Path $Src "mods\cockpit\roles") -Filter "*.md" -ErrorAction SilentlyContinue)) { $targets += (Join-Path $TemplateDir $r.Name) }
$targets = $targets | Select-Object -Unique

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$bdir = Join-Path $BackupRoot "cockpit-$stamp"
Write-Host "Installing Engineering Cockpit ($commit) into $Target"
if ($DryRun) { $targets | ForEach-Object { Say "would back up and replace $_" }; return }

New-Item -ItemType Directory -Force $bdir | Out-Null
$entries = @(); $i = 0
foreach ($t in $targets) {
  $i++; $saved = "item$i"
  $existed = Test-Path $t
  if ($existed) { Copy-Item $t (Join-Path $bdir $saved) -Recurse -Force }
  $entries += [pscustomobject]@{ path = $t; saved = $saved; existed = $existed }
}
[pscustomobject]@{ created = (Get-Date).ToString("s"); commit = $commit; target = $Target; entries = $entries } | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $bdir "manifest.json") -Encoding UTF8
Say "backup: $bdir"

# Files and mods. Herdr writes gpui-kit.d.ts / jsconfig.json into mod folders itself: left alone.
foreach ($f in $Files | Where-Object { $_ -ne "keys.json" }) {
  $from = Join-Path $Src $f
  if (Test-Path $from) {
    New-Item -ItemType Directory -Force (Split-Path -Parent (Join-Path $Target $f)) | Out-Null
    Copy-Item $from (Join-Path $Target $f) -Force; Say "copied $f"
  }
}
foreach ($mo in $Mods) {
  $from = Join-Path $Src "mods\$mo"; $to = Join-Path $Target "mods\$mo"
  Native { robocopy $from $to /MIR /XF gpui-kit.d.ts jsconfig.json /XD node_modules /NFL /NDL /NJH /NJS /NP } | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $mo ($LASTEXITCODE)" }
  Say "synced mods\$mo"
}

# Keys: the cockpit's section replaced, global keys added without overriding the person's own.
$merge = Native { node (Join-Path $Repo "tools\merge-keys.mjs") (Join-Path $Target "keys.json") (Join-Path $Src "keys.cockpit.json") }
if ($LASTEXITCODE -ne 0) { throw "keys.json merge failed; restore with -Rollback cockpit-$stamp" }
Say "keys: $merge"

# The `cockpit` command for terminals: cmd/PowerShell (cockpit.cmd) and Git Bash, which agents use (cockpit).
$cli = Join-Path $Target "mods\cockpit\bin\cockpit.mjs"
if (Test-Path $cli) {
  if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Force $BinDir | Out-Null }
  Set-Content (Join-Path $BinDir "cockpit.cmd") "@echo off`r`nnode `"$cli`" %*" -Encoding ASCII
  $posix = ($cli -replace '\\', '/')
  [IO.File]::WriteAllText((Join-Path $BinDir "cockpit"), "#!/bin/sh`nexec node `"$posix`" `"`$@`"`n")
  Say "shims: $BinDir\cockpit(.cmd)"
  if (-not $SkipTemplates) { $sync = Native { node $cli sync-templates --dir $TemplateDir }; Say "templates: $sync" }
}
# What this computer still needs; nothing here is changed for you.
foreach ($p in @(@("git", "Git for Windows"), @("claude", "Claude Code, for the Claude roles"), @("codex", "Codex CLI, for the Codex roles"))) {
  if (-not (Get-Command $p[0] -ErrorAction SilentlyContinue)) { Say "missing: $($p[0]) ($($p[1]))" }
}
$onPath = @("$([Environment]::GetEnvironmentVariable('Path', 'User'));$([Environment]::GetEnvironmentVariable('Path', 'Machine'))" -split ';' | Where-Object { $_ } | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).Trim().TrimEnd('\') })
if ($onPath -notcontains $BinDir.TrimEnd('\')) { Say "missing: $BinDir is not on your PATH, so agents can't run 'cockpit'. Add it: .\tools\user-path.ps1 -Add -Entry `"$BinDir`"" }
Write-Host "Installed. In Herdr, press Ctrl+F1 to show the layout. Roll back with: .\install.ps1 -Rollback cockpit-$stamp"
