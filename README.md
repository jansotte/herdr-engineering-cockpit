# Herdr Engineering Cockpit — configuration

Version-controlled source of the Engineering Cockpit for the Herdr app on Windows and macOS: a layout,
theme and five mods, plus agent roles, workflows, routing policy and the `cockpit` command.
User guide: `herdr-app/mods/cockpit/README.md`. History: `CHANGELOG.md`. Tested versions and
relied-on APIs: `COMPATIBILITY.md`.

![Engineering Cockpit](herdr-app/preview.png)

## Layout of this repository

```
install.ps1, install.mjs    install / dry run / list backups / rollback (Windows, macOS)
tools/merge-keys.mjs        merges the cockpit's key bindings into keys.json
tests/                      node --test suites for the shared logic and CLI
herdr-app/                  mirrors %USERPROFILE%\.config\herdr-app (only the cockpit's own files)
  layouts/engineering-cockpit.json|.svg
  themes/engineering-cockpit.json
  RECIPE.md, preview.png    what an agent needs to install the layout
  keys.cockpit.json         the cockpit's key fragment (not the whole keys.json)
  mods/cockpit/             panels, dialogs, core/ (shared logic), bin/cockpit.mjs (CLI),
                            roles/, workflows/, providers.json, routing.json, commands.json
  mods/cockpit-pane/        pane header
  mods/cockpit-toast/       notifications
  mods/cockpit-files/       Files panel (adapted from Herdr's)
  mods/cockpit-changes/     Changes, Graph and Branches panel (adapted from Herdr's)
```

Not versioned (machine state, written by Herdr or agents): `shared.json`, `view.json`, `window*.json`,
`seen.json`, `installed.json`, `data/`, `telemetry/`, `layouts/.state/`, Herdr's shipped layouts and
mods, `*.d.ts`, task records and locks (`%USERPROFILE%\.cockpit\`), usage caches, credentials.

## Install

Requirements: the Herdr app (opened once), Node.js and Git. For the agents: Claude Code and/or Codex,
signed in on that computer.

Easiest: paste this to an agent in Herdr on the other computer.

```text
Read ~/.config/herdr-app/AGENTS.md, clone https://github.com/jansotte/herdr-engineering-cockpit and follow herdr-app/RECIPE.md to install the layout. Show me the dry run first, and check the panels work on this computer.
```

### Mac

```sh
git clone https://github.com/jansotte/herdr-engineering-cockpit.git
cd herdr-engineering-cockpit
node install.mjs --dry-run     # lists every file it would back up and replace
node install.mjs
```

Then press Ctrl+Shift+L in Herdr until the cockpit shows. Shortcuts use Control, as on Windows. macOS
uses Ctrl+F1, Ctrl+F2 and Ctrl+F3 itself, so switch layouts with Ctrl+Shift+L; other F-keys may need Fn.
Undo with `node install.mjs --rollback latest`.

### Windows

```powershell
git clone https://github.com/jansotte/herdr-engineering-cockpit.git
cd herdr-engineering-cockpit
.\install.ps1 -DryRun     # lists every file it would back up and replace
.\install.ps1             # backs up, installs, merges keys, installs `cockpit` shims, regenerates hc templates
```

The installer never restarts herdr-core, never touches running terminals, and only replaces the
files listed by `-DryRun`. Herdr picks the changes up live. Then `Ctrl+F1` shows the layout.

Both installers end with a list of what the computer still misses (a program, or `~/.local/bin` on the
PATH). If Windows refuses to run the script: `powershell -ExecutionPolicy Bypass -File .\install.ps1`.

To update later: `git pull`, then run the installer again. It replaces the cockpit's files, so make changes
in this repository, not in `.config/herdr-app`. Tasks, sign-ins and Claude/Codex settings stay on each
computer and are not in this repository.

## Roll back (Windows)

```powershell
.\install.ps1 -ListBackups
.\install.ps1 -Rollback latest                    # or a named backup, e.g. cockpit-20261120-120000
```

Each install writes `%USERPROFILE%\.config\herdr-app-backups\cockpit-<time>\` with a manifest; a
rollback restores those files and removes ones that didn't exist before. To roll back the source
itself, check out an earlier commit (each step of the work is its own commit) and install again.

## Tests

```powershell
node --test tests\*.test.mjs                  # shared logic: roles, routing, store/locks, workflows (no side effects)
node tests\integration\handover.live.mjs     # live: run, lock, refusal, handover, recovery (fake agents)
node tests\integration\workflow.live.mjs     # live: workflow gates against the running herdr-core
```

`.github/workflows/check.yml` runs the first line on a Mac and on Windows at every push.

The live tests are for Windows. They need a running herdr-core; they use fake agents (`tests/fixtures/fakeagent.ps1`, no
model calls), a scratch repository and a temporary `COCKPIT_HOME` / `COCKPIT_WORKTREES`, start no
visible panes, and clean up after themselves.

## PATH change (native templates)

```powershell
.\tools\user-path.ps1 -Check  -Entry "$env:LOCALAPPDATA\Programs\Git\bin"
.\tools\user-path.ps1 -Remove -Entry "$env:LOCALAPPDATA\Programs\Git\bin"   # undo; the previous value is in herdr-app-backups\user-path-*.txt
```
