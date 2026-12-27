# Engineering Cockpit

The `engineering-cockpit` layout (`layouts/engineering-cockpit.json`) and its mods:
`cockpit` (every panel part and dialog, plus the `cockpit` command), `cockpit-pane` (pane headers)
and `cockpit-toast` (notifications). Theme: `themes/engineering-cockpit.json`. Switch layouts with
Ctrl+F1 (this one), Ctrl+F2 (Herdr), Ctrl+F3 (Terminals) or Ctrl+Shift+L (next).
Source, installer and history: https://github.com/jansotte/herdr-engineering-cockpit.

## Shortcuts

The in-app **guide**: **F1** or `?` in the brand bar (source: `GUIDE.md`; `cockpit guide` in a terminal).
The live shortcut list with conflict check is linked from the guide's Keyboard shortcuts section.

| Key | Where | Does |
|---|---|---|
| Ctrl+Shift+S | cockpit | Start an agent from a role |
| Ctrl+Shift+Q | cockpit | Start a workflow |
| Ctrl+Shift+R | cockpit | Run a package.json script or a command (dev server, tests) |
| Ctrl+Shift+A | cockpit | Agent overview across repositories |
| Ctrl+Shift+H | cockpit | Jump to the next agent that needs you (blocked/failed, then done) |
| Ctrl+Shift+M | cockpit | Split view ⇄ Focus view (the selected agent, full size) |
| Ctrl+Shift+G | cockpit | Git changes panel |
| Ctrl+Shift+I | cockpit | File explorer panel |
| Ctrl+Shift+D | cockpit | Expand the diff over the terminals (again: back) |
| Ctrl+Shift+J | cockpit | Collapse / restore this tab's consoles |
| Ctrl+Shift+U | cockpit | Open the repository (or worktree) in VS Code |
| F1 | cockpit | The guide (`cockpit.guide:<section>` opens a section) |
| Alt+PageUp / Alt+PageDown | cockpit | Previous / next agent |
| Alt+Up / Alt+Down | everywhere (Herdr default) | Previous / next agent |
| Ctrl+F1 / F2 / F3 | everywhere | Cockpit / Herdr / Terminals layout |

Inside dialogs, type a number into the empty field to pick a role or workflow (on AZERTY keyboards
the unshifted number row & é " ' ( § è ! ç works too); Enter starts. In Run: 1–9 start a script.

### Conflicts
- None between keys.json sections. Herdr's own help stays on Ctrl+Shift+/.
- In this layout Ctrl+Shift+A D G H I J M Q R S U and F1 no longer reach terminal programs.
  Claude Code and Codex don't use them.
- keys.json is a personal file: Herdr no longer adds new default shortcuts to it on upgrade.

## The `cockpit` command

One code path for the UI and lead agents (installed as `cockpit` / `cockpit.cmd` in `~/.local/bin`).

```
cockpit roles | route <role> --explain | run <role> --task "..." [--provider P] [--policy P] ...
cockpit workflows | workflow start <id> --profile auto|quick|standard|thorough --task "..."
cockpit task list [--open] | show <id> | status <id> <s> | profile <id> <p> | gate <id> <gate> request|approve|reject
cockpit lock status [<worktree>] | lock recover <worktree>
cockpit handover <task-id> --to claude|codex
cockpit usage | sync-templates
```

`cockpit run` is the canonical launcher: routing, worktrees, locks, task records and gate checks.
Native templates (`hc run <role> "task"`, generated into `%APPDATA%\herdr-core\templates`, on a Mac `~/.config/herdr-core/templates`, by
`cockpit sync-templates`) start a role with its default provider and nothing else: no routing,
worktree, lock or task record. Use them for quick one-offs only.

## Roles, providers, permissions

- `roles/<id>.md`: one file per role (front matter: provider preference and models, access, worktree
  strategy, placement, routing policy, required capabilities; body: instructions).
- `providers.json`: the only place permission flags live, with what each access mode enforces.
- What is enforced vs. only asked (verified on this machine, see COMPATIBILITY.md in the repository):

| Provider / access | Enforcement | Writes | Can run hc / cockpit |
|---|---|---|---|
| Codex read-only | OS sandbox | none (verified) | no (pipe access denied) |
| Codex edit | OS sandbox | working folder, task record, %TEMP% | no; git commit also fails |
| Claude read-only | Claude Code permission rules (`dontAsk` + allowlist), not an OS sandbox | task record only (verified) | hc send/read, cockpit task |
| Claude edit / default | Claude Code permission settings | working folder and task record | yes |

Claude's plan mode is not used: it waits for plan approval and is not a filesystem restriction.
A lead must be able to orchestrate, so only Claude is eligible for the lead role.

## Routing

`routing.json` and `core/routing.js`. First eligibility (hard constraints: enabled, allowed for the
role, capabilities for the access mode, a fresh reading showing a limit exhausted, independence):
an ineligible provider never becomes eligible by having more usage left. Then eligible providers are
scored on suitability, short-term (5h) and weekly usage (stale readings at their pessimistic bound),
resets that are close, and uncertainty. Policies: **Preferred** (lead, UI/UX reviewer), **Balanced**
(developer, QA), **Independent** (reviewer, security: not the implementer's provider), **Manual**
(custom). Existing agents keep their provider and model (continuity) unless they must move. Every
decision lists its reasons; overrides are allowed for eligible providers only.

## Several repositories

`core/multirepo.js` (pure) turns folders and git facts into a tab's repositories; the `repos` part
publishes them as shared `cockpit.work` (only tabs with more than one). `cockpit.pick` is the
repository picked per tab, `cockpit.workExtra` the ones added by hand, `cockpit.taskDirs` where ended
workers of open tasks worked. The `panel-repos` layout block (part `workrepos`) is shown and hidden by
the status part. `cockpit-changes`, `cockpit-files` and `cockpit-pane` read the same shared values.

## Tasks, locks, handover

- Open or finished: `core/tasklist.js`, shared by the command and the Tasks view.

- `~/.cockpit/tasks/<id>/`: `TASK.md` (people: requirements, plan, decisions, findings, changes,
  validation, remaining work, handover log), `state.json` (status, agents, writer, workflow, gates),
  `events.jsonl` (append-only lifecycle events). No conversations, terminal text or credentials.
- One writer per worktree: `~/.cockpit/locks/`, acquired atomically, bound to the agent's terminal
  identity, stale only when herdr-core confirms the holder ended. `cockpit lock recover` refuses
  otherwise. Agents not started through the cockpit don't take or respect locks.
- Handover (Tasks view, or `cockpit handover`): the writer is asked to update TASK.md, ended,
  confirmed ended, the worktree confirmed quiet, git facts appended, the lock moved, and the other
  provider started on the same task and worktree.

## Workflows

`workflows/<id>.md`: feature, bug, release, architecture, ui-ux. Profiles Quick / Standard / Thorough,
or Auto (the lead chooses and must record it before any worker starts). Gates are labelled:
**enforced** (cockpit run refuses the gated roles until approved) or **instruction** (the lead is
asked to wait; e.g. merges, which the cockpit can't block). Approve or reject in the Tasks view.
Agents can't approve gates through the cockpit command (it refuses inside an agent terminal); this
prevents accidental self-approval and is not a security boundary.

## Files and Changes panels

`cockpit-files` and `cockpit-changes` are the cockpit's copies of Herdr's `files` and `changes` mods
(`mod.clone` of 0.1.17: Herdr no longer updates them). Added: a draggable divider between the
changed-file list and the diff (double-click: automatic again), and a right-click menu on files and
folders (`filemenu.js`: reveal in File Explorer, VS Code, new terminal here, copy path / relative path).
After a Herdr update, compare with the shipped `mods/changes` / `mods/files` to pick up its fixes.

`cockpit-changes` has grown three views (header switcher, remembered): **Changes** (as before),
**Graph** and **Branches**. Files: `main.js` (state, loading, git operations, header/toolbar/bottom
bar), `gitdata.js` (pure: log/ref formats and parsers, the lane layout; `tests/gitdata.test.mjs`),
`graph.js`, `branches.js`, `ui.js` (diff viewer, buttons). Notes:
- Graph rows are a virtual list: rows can't hold handlers, clicks come through the list's
  `on_item_click` / `on_item_secondary_click` (keyed by commit hash). Lines are `window.paint_path`
  strokes in percent of the row's box; nodes are divs.
- Reads use `--no-optional-locks` and no fsmonitor/index refresh (the folder watch would see writes).
  Refs load with every refresh (cheap: `for-each-ref`, stash count, remotes, MERGE_HEAD/rebase files);
  `git log` only runs when the refs, HEAD, All/HEAD or the limit change, and only in the Graph view.
- Writes go through one runner (`git(label, steps)`): one operation at a time, git's message on
  failure, suggested fixes matched on that message. No force push, no `reset --hard`.
- Mod commands: `cockpit-changes.changes|graph|branches|fetch|pull|push|new-branch|next|prev`.

## Consoles and usage

Consoles collapse by parking the terminal and re-enabling crash recovery; auto-compact (AUTO in the
workers bar) folds shells idle at their prompt. Usage limits come from local records only (Claude
Code's `/usage` cache, Codex session logs); stale readings are faded and shown as ranges.

## Not available / limits
- Claude Code's internal diff viewer can't be detected; the Changes panel can't hide itself for it.
- New worktree folders trigger Claude Code's "trust this folder" prompt once each.
- A Codex agent can't report through hc; its lead reads its terminal.
- If a Herdr update changes an API, the affected part shows "Cockpit <part> unavailable: <reason>".
