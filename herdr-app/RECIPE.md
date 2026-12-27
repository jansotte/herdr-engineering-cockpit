# Engineering Cockpit

One window for leading coding agents: repositories, agents and tasks on the left, the lead's terminal in the
middle with its workers in a bar above it, files and Git changes on the right. When a lead's workers are in
several repositories, each repository gets its own color everywhere.

![Engineering Cockpit](preview.png)

## Installation

Use the installer in the root of this repository rather than copying by hand: it backs up what it replaces,
merges the keys without overriding the person's own, and installs the `cockpit` command the panels need.

- macOS: `node install.mjs --dry-run`, show the person the list, then `node install.mjs`.
- Windows: `.\install.ps1 -DryRun`, show the person the list, then `.\install.ps1`.

Do what its "missing:" lines say, with the person's agreement. Run `herdr-app check` on each `mods/cockpit*`
folder of `~/.config/herdr-app`, then `herdr-app do layout.switch --name engineering-cockpit`.

Tell the person before installing: the mods run `git`, `node`, `hc`, `sh` or PowerShell, and open VS Code and
the file manager; they read `~/.claude.json` and `~/.codex/sessions` for the usage limits; `cockpit run` starts
Claude Code or Codex agents and marks a Codex worker's folder as trusted in `~/.codex/config.toml`. Task
records go to `~/.cockpit`, worktrees to `~/.herdr/worktrees`.

## What you see

- **Sidebar**, 300px (240-520): title with start, workflow, run and guide buttons; REPOSITORIES (spaces and
  worktrees, branch, uncommitted count); AGENTS (workers under their lead) or TASKS (finished ones folded);
  USAGE LIMITS for Claude and Codex.
- **Tab bar**, 38px, with Split / Focus, Files, Changes, VS Code. On macOS 76px stay free for the window
  buttons. **Workers bar**, 34px: lead, workers grouped by repository, consoles.
- **Panes**, with a header: agent, role, repository, folder, state.
- **Right panel**: repository switcher (only with several repositories), repository info, Files or Changes
  (with Graph and Branches, commit box).
- **Status bar**: computer, repository or repository count, uncommitted changes, agent counts.

## How it behaves

Working is a blue spinner, blocked an amber `!` with a "needs you" bar (Ctrl+Shift+H jumps there), done a green
dot, idle a grey ring. Ctrl+Shift+S starts an agent from a role, Ctrl+Shift+Q a workflow, F1 opens the guide,
which has every shortcut. Right-click agents, repositories, tasks and files for their actions.

## Built from

`layouts/engineering-cockpit.json`, `themes/engineering-cockpit.json`, `keys.cockpit.json`, and the mods
`cockpit` (panels, dialogs, roles, workflows, the command in `bin/`), `cockpit-pane`, `cockpit-toast`,
`cockpit-files` and `cockpit-changes`. The Herdr functions and versions relied on are in `../COMPATIBILITY.md`,
the design in `mods/cockpit/README.md`.

## Watch out

- Node.js must be on the PATH, and `~/.local/bin` too, or lead agents can't run `cockpit`.
- macOS keeps Ctrl+F1 to Ctrl+F3 for itself: use Ctrl+Shift+L to change layouts.
- The panels have been used on Windows; on macOS only the installer and the command are tested.

## Done when

`herdr-app status` shows no errors, `cockpit roles` lists seven roles, the layout shows, and a lead started
with Ctrl+Shift+S appears in AGENTS.
