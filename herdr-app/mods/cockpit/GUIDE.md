# Engineering Cockpit guide

## Getting started

The Engineering Cockpit is a Herdr layout for working with several coding agents at once. Everything you see is live: agents, their workers, git state and usage limits.

**The window, left to right**

- **Sidebar**: your repositories (spaces and worktrees with branch and uncommitted changes), then **Agents / Tasks**, then **Usage limits** at the bottom.
- **Tab bar**: tabs with their agent status and working time, **Split / Focus** view, **Files / Changes** panels, VS Code.
- **Workers bar** (under the tabs): the lead agent of the tab, its workers, and the tab's consoles.
- **Main area**: the tab's panes (Split) or the selected agent full size (Focus).
- **Status bar**: the current repository and branch, agent counts, the layout.

**Your first five minutes**

1. [Start an agent](cockpit:open/launch) (Ctrl+Shift+S): pick a role, type a task, press Enter.
2. Or [start a workflow](cockpit:open/workflow) (Ctrl+Shift+Q) for a whole feature, bug or release.
3. Watch it in the sidebar; blocked agents turn amber and a banner offers **Jump** (Ctrl+Shift+H).
4. Follow the work in the **Tasks** tab of the sidebar.
5. Press **F1** any time to come back here.

Switch layouts with Ctrl+F1 (this cockpit), Ctrl+F2 (Herdr's default) or Ctrl+Shift+L (on a Mac, use this one).

## Agents and workers

A **lead** agent works in a tab. Agents it starts (or that you start "as a worker") have no pane of their own: they appear **under their lead** in the sidebar and in the workers bar.

- **Click** an agent to show it; a worker without a pane opens in a peek window.
- The **split** icon on a worker chip gives it a real pane next to the lead.
- Each row shows the provider, the **role** (lead, worker, reviewer…), the agent's own **current task** line, its **status** and how long it has been in that state.
- Statuses: **working** (spinner), **needs you** (amber, it is waiting for an answer or a permission), **done** (green: finished while you weren't looking), **idle** (ring).
- **Alt+Up / Alt+Down** (or Alt+PageUp / PageDown) move between agents; **Ctrl+Shift+H** jumps to the next one that needs you.
- **Focus view** (Ctrl+Shift+M) shows only the selected agent, full size; Split shows the whole tab.
- [Open the agent overview](cockpit:open/overview) (Ctrl+Shift+A) for every agent across repositories, with filters.
- **Right-click** an agent (in the sidebar, the workers bar or the focus view header) for: **Show** / **Peek**, **Open as a pane beside its lead** or **in its own tab**, **Send back** under its lead, **Start a worker under it**, **Pin to the top**, **Interrupt** (while it works), its folder in VS Code or File Explorer, **Copy address**, and **Close** (asks first; workers without a pane end with it). **Shift+F10** opens the same menu for the focused agent.
- **Right-click** elsewhere too: a **console** chip (focus, collapse, interrupt, close), a **space** in Repositories (start an agent or workflow there, new terminal tab, VS Code, rename, worktrees, close), a **repository** header (start an agent or workflow in the main checkout, new worktree, VS Code), and a **task** in Tasks (show its lead, set its state, recover a stale lock, open TASK.md).

## Starting agents

[Open the role launcher](cockpit:open/launch) (Ctrl+Shift+S). Type a number in the empty task field to pick a role, write the task, press **Enter**. The agent gets the role's instructions, the repository context and your task as its first message: no re-prompting.

| Role | Access | Where it works | Routing |
|---|---|---|---|
| Engineering lead | your normal settings | the shared folder | Preferred (Claude) |
| Developer | can edit | its own git worktree | Balanced |
| Independent reviewer | read-only | the shared folder | Independent |
| QA engineer | can edit | its own git worktree | Balanced |
| Security reviewer | read-only | the shared folder | Independent |
| UI/UX reviewer | read-only | the shared folder | Preferred |
| Custom agent | your choice | your choice | Manual |

**Place**: *Worker of …* (no pane, under the focused lead), *New tab*, or *New space*. A worker can only be added when a lead agent is focused.

**Worktree**: *Isolated* creates a new branch and checkout under `~/.herdr/worktrees/<repo>/<branch>`, so parallel agents never edit the same files.

The first time an agent works in a new folder, Claude Code asks **"trust this folder"**: the agent shows as *needs you*; open it and answer.

Lead agents use the same launcher from their terminal: `cockpit run <role> --task "..."`.

## Workflows

[Open the workflow launcher](cockpit:open/workflow) (Ctrl+Shift+Q) to hand a whole piece of work to an Engineering lead that follows a structured plan.

- **Feature development**, **Bug investigation**, **Release readiness**, **Architecture review**, **UI/UX improvement**.
- Profiles: **Quick** (minimal delegation), **Standard** (plan, implementation, tests, independent review), **Thorough** (QA, security, independent review and human sign-off), or **Auto**: the lead picks from the task's size and risk and must record it before starting any worker.
- Each profile lists its **approval gates**:
  - **Enforced** gates: the cockpit refuses to start the gated roles (for example developers) until you approve.
  - **Instruction** gates: the lead is told to stop and wait (for example before a merge); nothing technical prevents it.

When a gate is waiting, the **Tasks** tab shows an amber dot and the task offers **Approve / Reject**.

## Several repositories

When the agents of a tab work in more than one repository, the cockpit shows them side by side. With one repository nothing changes. Each repository gets a colored square, the same everywhere:

- **Workers bar**: workers grouped by repository, with uncommitted changes. Click a repository to see its changes.
- **Right panel**: a switcher above Files / Changes. **Auto** follows the focused pane; a repository stays shown (and Commit goes there) until you click Auto or another one. A repository with several checkouts gets a second row, one per worktree.
- **Agents, pane headers, overview**: each agent's repository. **Status bar**: how many repositories, and all uncommitted changes together.

A tab's repositories come from its agents' folders, the folders of the task's ended workers, and, for an agent started in a plain folder, the 2 to 6 repositories inside it. An agent that edits another repository by path can't be detected: right-click it, **Add a repository to its tab…** (or right-click a repository in the sidebar).

Leads start a worker in another repository with `cockpit run <role> --cwd <its folder> --task "..."`.

## Tasks and approvals

The **Tasks** tab in the sidebar lists task records: what was asked, kept separate from whether its agents are running. An idle agent is not a finished task.

- Click the **state chip** to move a task along: To do → In progress → In review → Done. Leads set it too (In review when they wait for you, Done when everything is delivered).
- **Finished tasks leave the list**: Done, Cancelled, or every agent of the task has ended. They stay under **Finished** at the bottom (right-click for their notes or to change their state). A task comes back while an agent works on it again. In review and waiting approvals always stay in the list.
- *Agents: 1 working · 2 idle · writer developer-1 (Claude)* shows execution; "all quiet" with a **Done** button appears when no agent is active.
- **Awaiting approval: …** with **Approve / Reject** buttons for workflow gates.
- Click the task to show its lead.

Each task has a folder in `~/.cockpit/tasks/<id>/`:

- **TASK.md**: requirements, plan, decisions, findings, changes, validation, remaining work, handover log. Agents keep it up to date; you can read and edit it too.
- **state.json**: status, agents, the current writer, workflow and gates (for the tooling).
- **events.jsonl**: a short log of what happened (no conversations, no terminal output).

## Handing over between Claude and Codex

When an agent runs out of usage, or you want the other provider to continue, use **Hand over to Codex / Claude** on the task (click twice to confirm). The cockpit:

1. asks the current agent to write its plan, decisions, findings, changes, validation and remaining work into TASK.md, and waits for it;
2. ends it and confirms it has stopped and that no files are still changing;
3. adds the branch, commits and uncommitted changes to the handover log;
4. moves the worktree's write lock and starts the other provider on the same task and worktree, telling it to continue from TASK.md.

From a terminal: `cockpit handover <task-id> --to codex`.

**One writer per worktree.** An agent that can edit takes a write lock on its folder; a second one is refused. If an agent ended without releasing it, the task shows **Stale write lock** with **Recover** (only possible once herdr-core confirms the holder has ended).

## Providers, routing and usage limits

**Usage limits** (sidebar, bottom) come from the providers' own local records: Claude Code's last `/usage` result and Codex's session logs. Nothing is fetched online.

- Each provider shows the 5-hour and weekly windows: % used, % left, reset time, and how old the reading is.
- A reading older than 30 minutes is faded, marked **stale**, and shown as a **range** (e.g. 36–79%) because usage may have grown since.
- Agents whose provider is near a limit get a % chip.

**Routing** chooses the provider for each new agent, in two stages:

1. **Eligibility** (hard rules): the provider is enabled, allowed for the role, and able to do what the role needs (only Claude can lead: Codex's sandbox blocks the tools a lead uses); a fresh reading showing an exhausted limit excludes it. More remaining usage never makes an ineligible provider eligible.
2. **Score** among the eligible ones: suitability for the role, short-term and weekly usage, limits that reset soon, and how uncertain the readings are.

Policies: **Preferred** (the role's provider unless it is near a limit), **Balanced** (best score), **Independent** (never the provider that wrote the code under review), **Manual** (you choose). The launcher shows every reason and lets you override. From a terminal: `cockpit route reviewer --explain`.

## Consoles and dev servers

Consoles are a tab's non-agent terminals: shells, dev servers, test runs. They appear on the right of the workers bar.

- [Run a script](cockpit:open/scripts) (Ctrl+Shift+R): your `package.json` scripts (npm, pnpm, yarn or bun) and commands from `commands.json`, as a visible or collapsed console.
- **Click a console chip** to collapse it (it keeps running, with crash recovery) or bring it back. **Ctrl+Shift+J** does all consoles of the tab.
- **AUTO** folds shells idle at their prompt after 45 s in tabs with an agent. A console you expand by hand stays open. Click AUTO to switch to MANUAL.

## Git, files and diffs

- The sidebar shows each space's branch, ahead/behind (↑↓) and uncommitted changes (±n). Worktrees appear under their repository; **+** on a repository header creates a new worktree.
- **Files** (Ctrl+Shift+I) and **Changes** (Ctrl+Shift+G) open the right panel. Its header shows repository, branch, upstream, worktree and the last commit.
- The right panel has three parts, all resizable: drag the gap under the repository info to make it taller (it then lists the recent commits), and in **Changes**, drag the line between the file list and the diff to give either more room (remembered). Double-click the line to go back to automatic sizing.
- **Right-click** a file or folder in Files or Changes: **Reveal in File Explorer**, **Open in VS Code**, **New terminal here**, **Copy path**, **Copy relative path**. In Files, right-click the empty space under the tree for the folder itself. A deleted file opens its folder instead.
- The **Changes** panel has three views, switched in its header: **Changes** (uncommitted files, their diff, commit), **Graph** and **Branches**. The branch chip on the right shows the checked-out branch and ↑↓ against its upstream; click it for Branches.
- **Graph**: every branch's commits in colored lanes, with branch, remote and tag labels (a branch and its remote at the same commit share one label). **All** shows every branch, **HEAD** only what the current branch contains. Click a commit (or ↑/↓, j/k) for its message, its files and each file's diff, and for **Switch to** a branch there, **Check out** a remote branch, **New branch here**, **Check out commit**, **Cherry-pick**, **Revert** and **Copy hash**. Esc closes it. The last 400 commits load first; the last row loads more.
- **Branches**: local branches (upstream, ↑ ahead, ↓ behind, *upstream gone*, *local only*), remote branches by remote, tags (folded). Type to filter. Click a branch for its actions: **Switch** (or double-click it), **Merge into** the current branch, **Rebase** the current branch onto it, **New branch from it**, **Show in graph**, **Delete**; a remote branch checks out as a local branch that tracks it.
- The toolbar above Graph and Branches: **Fetch** (every remote, pruning deleted branches), **Pull** (fast-forward only), **Push** (a branch without upstream is published to origin after you confirm), **Stash** (untracked files too) and **Pop**.
- Anything that is not easily undone (delete, merge, rebase, cherry-pick, revert, detaching HEAD, publishing) asks first at the bottom of the panel: Enter confirms, Esc cancels. When git refuses, its message shows there, with a fix when there is an obvious one: **Stash my changes and retry**, **Pull with rebase / merge**, **Delete anyway**, **Pull with rebase, then push**. Nothing is ever force-pushed.
- During a merge, rebase, cherry-pick or revert a banner offers **Continue** (refused while conflict markers remain; stages every file first) and **Abort**.
- Keys can reach the panel through keys.json: `cockpit-changes.graph`, `.branches`, `.changes`, `.fetch`, `.pull`, `.push`, `.new-branch`, `.next`, `.prev` (the panel must be open).
- **Expand** (Ctrl+Shift+D) gives the diff the whole work area; press again to return.
- **VS Code** (Ctrl+Shift+U) opens the focused repository or worktree.

## Keyboard shortcuts

| Key | Does |
|---|---|
| F1 | This guide |
| Ctrl+Shift+S | Start an agent |
| Ctrl+Shift+Q | Start a workflow |
| Ctrl+Shift+R | Run a script / dev server |
| Ctrl+Shift+A | Agent overview |
| Ctrl+Shift+H | Next agent that needs you |
| Ctrl+Shift+M | Split / Focus view |
| Alt+Up / Alt+Down | Previous / next agent |
| Ctrl+Shift+G / I | Changes / Files panel |
| Ctrl+Shift+D | Expand the diff |
| Ctrl+Shift+J | Collapse / restore consoles |
| Ctrl+Shift+U | Open in VS Code |
| Shift+F10 | Right-click menu of the focused agent (else console, else space) |
| Ctrl+F1 / F2 / F3 | Cockpit / Herdr / Terminals layout |

In this layout these Ctrl+Shift keys don't reach terminal programs. [Show the live list with conflict check](cockpit:open/keys).

## What is enforced, and what is only asked

The cockpit tells each agent which rules the tooling enforces and which are only instructions.

| Agent | Enforced by | It cannot |
|---|---|---|
| Codex, read-only | the operating system sandbox | write any file; use `hc` |
| Codex, can edit | the operating system sandbox | write outside its folder, the task record and %TEMP%; use `hc`; `git commit` |
| Claude, read-only | Claude Code's permission rules (not an OS sandbox) | edit files except its task record; run commands other than git inspection and `hc send/read` |
| Claude, can edit | your Claude Code permission settings | (your settings decide) |

Only asked, not enforced: staying within the role's scope, not pushing or merging without approval, waiting at instruction gates. Write locks and enforced gates only apply to agents started through the cockpit.

## Troubleshooting

- **An agent says "needs you" right after starting**: it is probably Claude's "trust this folder" question. Open it and answer.
- **"locked for writing"**: another agent edits that folder. Use an isolated worktree, a read-only role, or wait. A lock whose agent has ended (even when its shell is still open) is released when the next agent starts there; **Recover** on the task releases it at once.
- **"gate … not approved"**: approve the gate in the Tasks tab (only you can).
- **A panel says "Cockpit … unavailable"**: a Herdr update changed something it uses; the rest keeps working. Reinstall the cockpit or roll back.
- **Usage looks wrong**: readings are only as fresh as the providers' own records. Run `/usage` in Claude Code to refresh Claude's.
- **Undo an installation**: in your clone of `github.com/jansotte/herdr-engineering-cockpit`, run `.\install.ps1 -Rollback latest` (Mac: `node install.mjs --rollback latest`).
- **Emergency**: Ctrl+Alt+Shift+Escape always returns Herdr to its default layout.

## Customising

Everything lives in `~/.config/herdr-app/mods/cockpit/` (installed from the repository):

- `roles/*.md`: one file per role (provider preference, models, access, worktree, policy, instructions).
- `workflows/*.md`: workflows, profiles and gates.
- `providers.json`: how Claude and Codex are started for each access mode, and what is enforced.
- `routing.json`: thresholds and weights for routing.
- `commands.json`: extra commands for the Run dialog.
- `GUIDE.md`: this guide.

Edit them in the repository and run `.\install.ps1` (Mac: `node install.mjs`), so the change is versioned and can be rolled back. The cockpit reloads by itself.
