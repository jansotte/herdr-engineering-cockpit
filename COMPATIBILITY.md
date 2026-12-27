# Compatibility

Tested together (Windows 11 Enterprise 10.0.26100):

| Component | Version |
|---|---|
| Herdr app (herdr-app) | 0.1.21 |
| herdr-core (hc) | 0.1.23 |
| Claude Code | 2.1.358 |
| Codex CLI | 0.179.0 |
| Node.js | 22.13.0 |
| Git for Windows | 2.47.0 (user install, `%LOCALAPPDATA%\Programs\Git`) |

macOS: the installer and the `cockpit` command are tested on GitHub's Macs; the panels are not. The
permission guarantees below were verified on Windows only (Codex uses another sandbox on macOS).

## Herdr APIs relied on
`herdr` module: spaces, panes, terminals, agents, focused, layout, layouts, theme, shared/setShared,
run, exec, hc, readTextFile, notify, openOverlay/closeOverlay, props, keys, nextCommand, setAgentOrder,
window, home, appHome, checking. Commands: layout.select/show/hide/resize/switch, terminal.park/peek/keep,
agent.focus/next/prev, pane.*, tab.*, space.*, mod.open. Layout ids the mods expect: sidebar, repos,
view (stack: split/focus), panel, panel-body (stack: files/changes, showing the cockpit-files /
cockpit-changes clones of Herdr 0.1.17's files / changes mods). Mouse: on_mouse_down/move/up, on_hover,
on_size_change (the Changes divider), popup overlays at the pointer (the file menu). The file menu runs
explorer.exe (via Start-Process, so `/select,"path"` arrives intact), code.cmd and Set-Clipboard.

If an update renames or removes one of these, the affected part shows
"Cockpit <part> unavailable: <reason>" and the rest keeps working.

## Requirements added in 0.3
- **Git's `bin` on the user PATH** (`%LOCALAPPDATA%\Programs\Git\bin`, added with `tools/user-path.ps1`).
  herdr-core 0.1.21 starts template commands with `sh -c` (the `shell` setting doesn't change that)
  and builds each launch's environment from the registry PATH, re-read at every launch (no restart).
  Without it, `hc run <template>` fails with "sh: not found on PATH"; `cockpit run` still works.
- **Node.js** on PATH for the `cockpit` command and the installer.

## Permission guarantees (verified 2026-11-20)
| Check | Result |
|---|---|
| Codex `-s read-only`: write in workspace | denied (Windows restricted token) |
| Codex read-only + writable_roots | still denied (roots apply to workspace-write only) |
| Codex `-s workspace-write`: write outside workspace | denied; %TEMP% is writable by default |
| Codex workspace-write + `--add-dir` | allowed in that folder (task records) |
| Codex sandbox: `hc ls` | denied ("cannot access its pipe"): Codex can't orchestrate |
| Codex sandbox: `git commit` | fails (git's ownership check under the sandbox identity) |
| Claude `--permission-mode plan` | doesn't act; writes a plan to ~/.claude/plans and waits for approval |
| Claude `dontAsk` + allowlist: write in workspace / shell redirect | denied |
| Claude `dontAsk` + `Write(~/<task>/**)` | allowed in the task folder |

Re-run these after upgrading Claude Code or Codex (`codex sandbox -c sandbox_mode="..." -- <cmd>`
tests Codex without a model call).
