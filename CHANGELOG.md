# Changelog

## 0.6.1 — other computers, macOS
- macOS: `install.mjs`; room for the window buttons; templates in `~/.config/herdr-core`; Codex trust entries
  with the real path; Reveal in Finder selects the file; VS Code opens even without its `code` command.
  Tests on a Mac at every push. The panels themselves have not been seen on a Mac yet.
- `install.ps1` works on a computer that never had the cockpit (it stopped on missing folders), and lists
  what is still missing: git, claude, codex, the command folder on the PATH.

## 0.6.0 — several repositories, finished tasks
- A tab whose agents work in several repositories shows them side by side: repository tags on agents,
  workers grouped by repository, a repository (and worktree) switcher for Files and Changes, totals in
  the status bar. Add one by hand from an agent's or a repository's menu. One repository: unchanged.
- Tasks: finished ones (done, cancelled, or every agent ended) fold under **Finished**; a **Done** button
  on quiet tasks; leads are told to keep the state true. `cockpit task list --open`.
- `cockpit task list` asks herdr-core once instead of once per agent ever started (27 s → 4 s with 150).
- `cockpit run` refuses a model of the other provider and warns about exact Claude versions.
- Tested: `tests/tasklist.test.mjs`, and live in a separate Herdr window and core with fake agents.

## 0.5.0 — Changes panel: commit graph and branches
- The Changes panel has three views in its header: **Changes** (unchanged), **Graph**, **Branches**,
  and a chip with the checked-out branch and ↑↓ against its upstream.
- Graph: the commits of every branch (or only HEAD's) in colored lanes with merge curves, branch,
  remote and tag labels, the HEAD commit ringed. Select a commit (click, ↑/↓, j/k) for its message,
  files (+/−) and each file's diff, and to switch to a branch there, check out a remote branch, create
  a branch, check out the commit, cherry-pick, revert or copy its hash. 400 commits, then more on demand.
- Branches: local (upstream, ahead/behind, gone, local only), remote by remote, tags; filter; switch
  (double-click), merge into current, rebase current onto, new branch (validated name, optional
  switch), show in graph, delete (refuses unmerged; "Delete anyway" asks again).
- Toolbar: Fetch (all, prune), Pull (fast-forward only), Push (publishes a new branch to origin after
  confirming), Stash (with untracked), Pop. A banner during a merge/rebase/cherry-pick/revert offers
  Continue (refused while conflict markers remain) and Abort.
- Confirmations and git's errors show at the bottom of the panel, with fixes where they're obvious
  (stash and retry, pull with rebase or merge, pull then push). Never a force push.
- Tested: parsers and lane layout (`tests/gitdata.test.mjs`, including a real repository), every git
  command the buttons run against a scratch repository with a bare remote, and the views live in
  Herdr 0.1.20 (graph, commit details, branches).

## 0.4.0 — right panel: resizable diff, file menu
- Changes: drag the divider between the file list and the diff; the height is remembered, and a
  double-click on the divider goes back to automatic sizing.
  Fixed after first try: the list could not grow past its files, so dragging down did nothing;
  the divider now has a visible grip and a 9px grab area. Tested live: up, down, double-click.
- The repository info block above the panel is resizable too (it was fixed at 92px, which cut off
  the last commit; now 112px). Given room, it lists the last 30 commits (scrollable, tooltips).
- Files and Changes: right-click a file or folder for Reveal in File Explorer (`explorer /select`),
  Open in VS Code, New terminal here, Copy path, Copy relative path. Right-click the empty tree area
  for the folder shown. Remote spaces offer only what works there.
- The panels are now the cockpit's own clones (`cockpit-files`, `cockpit-changes`, from Herdr 0.1.17),
  installed and rolled back with the rest; the layout's `files` / `changes` blocks point to them.

## 0.3.2 — Claude agents with a task got no prompt
- Fixed: Claude agents in edit or default access (leads, developers) started without their prompt.
  `--add-dir <task folder>` was followed by the prompt, and Claude Code's `--add-dir` takes several
  values, so it read the whole brief as a folder ("was read as a value of --add-dir, not as a prompt").
- Claude now reaches its task record through allow rules scoped to that folder
  (`--allowedTools=Read/Write/Edit(~/.cockpit/tasks/<id>/**)`) instead of `--add-dir`, which also asked
  to trust every new task folder. Verified live on Claude Code 2.1.329: the prompt arrives as the first
  message, no trust dialog, TASK.md read and written. Codex keeps `--add-dir` (single value, verified).
- Test: no Claude list option can precede the prompt in its split form.

## 0.3.1 — in-app guide
- `GUIDE.md` (in the cockpit mod) is the single source of the user guide. F1 and the ? in the brand bar
  open it in a dialog: contents, search, Markdown sections, previous/next.
- Links in the guide act: `cockpit:open/<dialog>` opens the launcher, workflow, scripts, shortcuts or
  overview; `cockpit:section/<id>` jumps to a section.
- Contextual help: "? Guide" in the role and workflow launchers, ? in the Agents/Tasks header and the
  usage block open the matching section. `cockpit.guide:<section>` binds a key to a section.
- `cockpit guide [section]` prints the same guide in a terminal (the lead's role mentions it).
- Tests check that every guide link and contextual target resolves.

## 0.3.0 — iteration 3
### Step 5: workflows
- Five workflows (`mods/cockpit/workflows/*.md`): feature development, bug investigation, release
  readiness, architecture review, UI/UX improvement. Structured instructions for the lead, not an engine.
- Profiles Quick, Standard, Thorough, or Auto (the lead chooses and must record it with
  `cockpit task profile` before any worker can start). The lead is told to delegate only when it helps.
- Gates are explicit and labelled: enforced gates make `cockpit run` refuse the gated roles until the
  person approves; instruction gates only ask the lead to wait (e.g. merges, which the cockpit can't block).
  Gates are approved in the Tasks view or from a terminal outside agents; agents can't approve them.
- `cockpit workflows`, `cockpit workflow start`, workflow launcher on Ctrl+Shift+Q.
- Live test with fake agents: `tests/integration/workflow.live.mjs`.

### Step 4: task records, worktree locks, handover
- Task records in `~/.cockpit/tasks/<id>/`: `TASK.md` (requirements, plan, decisions, findings, changes,
  validation, remaining work, handover log), `state.json` (status, agents, writer, workflow, gates) and
  an append-only `events.jsonl` (lifecycle events only). No conversations, terminal text or credentials.
- `cockpit run` records every agent in a task: the lead's task for its workers, else a new task.
- Worktree write locks (`~/.cockpit/locks`): atomic exclusive create, bound to the agent's identity
  (terminal address, creation time, core id), stale only when herdr-core confirms the holder ended;
  `cockpit lock recover` refuses while the holder lives. Read-only agents take no lock.
- `cockpit handover <task> --to claude|codex`: asks the writer for notes in TASK.md, ends it, confirms it
  ended and the worktree is quiet, appends git facts, moves the lock, starts the other provider.
- Tasks view reads the records via `cockpit task list`: status, gates (approve/reject), writer, stale-lock
  recovery, handover with confirmation. The old shared-state task list is gone.
- Tests: store unit tests (12 concurrent lock attempts → 1 winner; concurrent updates) and a live
  integration test with fake agents (`tests/integration/handover.live.mjs`).

### Step 3: provider routing
- `core/routing.js`: eligibility (hard constraints: enabled, allowed for the role, capabilities for the
  access mode, a fresh reading at the exhausted threshold, independence) is separate from scoring
  (suitability, short-term and weekly usage at the pessimistic bound, resets that are close, uncertainty).
- Policies Preferred, Balanced, Independent, Manual; defaults per role in `roles/*.md`; weights and
  thresholds in `routing.json`. Overrides only for eligible providers. Every decision lists its reasons.
- Independent infers the implementer from the lead's live write-capable workers (else the lead).
- Continuity: `--current/--current-model` keep an agent's provider and model unless it must move.
- Stale readings are shown as ranges (sidebar, launcher, `cockpit usage`, `cockpit route --explain`).
- Launcher: routing policy selector, per-provider eligibility, score and notes.

### Step 2: shared roles, `cockpit` CLI, native templates
- Roles are Markdown files (`mods/cockpit/roles/*.md`); permission flags live only in `providers.json`;
  `templates.json` is gone (`commands.json` keeps the Run dialog's extra commands).
- `core/` holds the shared logic (roles, eligibility, command lines, prompts, usage); the Herdr mod and
  the new `cockpit` CLI (`bin/cockpit.mjs`) both import it. `cockpit run` is the canonical launcher:
  the role launcher calls it, lead agents call it.
- Eligibility is a hard constraint, separate from routing: Codex can't be a lead (hc is blocked in its sandbox).
- Read-only Claude agents now run with `--permission-mode dontAsk` and an allowlist (enforced by Claude
  Code; plan mode was not suitable: it waits for plan approval). Prompts state what is enforced and what is only asked.
- `cockpit sync-templates` generates native hc templates (`%APPDATA%\herdr-core	emplates`), one per role;
  your own templates are never overwritten.
- Windows fix for native templates: herdr-core starts them with `sh -c` and builds PATH from the registry;
  `%LOCALAPPDATA%\Programs\Gitin` added to the user PATH (`tools/user-path.ps1`), no core restart.
- Installer installs `cockpit` shims (`~/.local/bin/cockpit`, `cockpit.cmd`) and regenerates templates.

## 0.2.0 — iteration 2 (baseline import)
- Role launcher (Ctrl+Shift+S) with 7 roles from `templates.json`; Run dialog (Ctrl+Shift+R) for package.json scripts.
- Usage limits with freshness, staleness and reset handling; % chips on agents near a limit.
- Tasks view (agents vs. task state), console auto-compact with crash recovery kept, notification de-duplication.
- Per-part error isolation; namespace imports so Herdr API changes degrade one part only.

## 0.1.0 — iteration 1
- Engineering Cockpit layout, theme, sidebar (repositories, agent hierarchy, usage), workers bar, focus view,
  context header, expandable diff, overview, VS Code command, discreet notifications.
