// Right-click menus for the cockpit's own parts. openMenu(spec) opens a pointer popup with
// props { part: "ctxmenu", kind, ... }:
//   agent   { address }                 agents list, workers bar, focus header
//   console { address, tab, space }     console chips in the workers bar
//   space   { id }                      a space (checkout) in REPOSITORIES
//   repo    { key }                     a repository header (REPOSITORIES, agent groups)
//   task    { id, title, status, dir, lead, lock }   a row in TASKS
// Items are built from live data, both to size the popup and to draw it, and every action
// targets what was right-clicked, never what is focused. Ending things asks first.

import * as herdr from "herdr";
const { theme, props, run, hc, openOverlay, spaces, shared, setShared, focused, panes, pickFolder } = herdr;
import { agentModel, showAgent, consoles, parkConsole, restoreConsole, place, openPart, activeTab, currentWork, extraRepos, setExtraRepos } from "./lib.js";
import { renderMenu, menuHeight, copy, reveal, openCode, win, onWindows, fileManager } from "./popmenu.js";
import { cockpit } from "./launch.js";

export function openMenu(spec) {
  const list = itemsFor(spec);
  openOverlay({ mod: "cockpit", kind: "popup", width: 270, height: menuHeight(list), props: { part: "ctxmenu", ...spec } });
}

// The `cockpit.menu` command (Shift+F10): the menu of what is focused (an agent, else a console,
// else the space). `cockpit.menu:<json spec>` opens a given one, for scripts and checks.
export function menuCommand(arg) {
  if (arg) return openMenu(JSON.parse(arg));
  const f = focused();
  const addr = f?.agent ?? f?.terminal;
  if (addr && agentModel().order.some((n) => n.address === addr)) return openMenu({ kind: "agent", address: addr });
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane?.terminal && f.tab && f.space) return openMenu({ kind: "console", address: pane.terminal, tab: f.tab, space: f.space });
  const space = spaces().find((s) => s.active);
  if (space) openMenu({ kind: "space", id: space.id });
}

// Herdr's own confirmation dialog: Enter runs the command, Esc cancels.
const confirmThen = (title, detail, name, args) =>
  openOverlay({ mod: "confirm", kind: "dialog", width: 460, height: 200, props: { title, detail, command: { name, args } } });

const path = (p) => (onWindows() ? win(p) : p);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// The task list reloads when this changes (agentsPart.render).
const bumpTasks = () => setShared("cockpit.tasksBump", Date.now());

async function interrupt(address) {
  const r = await hc(["interrupt", address]);
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `hc interrupt: exit ${r.code}`);
}

// VS Code, file manager, terminal and path items for a folder (this computer only).
function folderItems(dir, local, { terminal = true, label = "" } = {}) {
  if (!dir) return [];
  const out = [];
  if (local) {
    out.push({ id: "code", icon: "vscode", label: `Open ${label || "folder"} in VS Code`, run: () => openCode(dir) });
    out.push({ id: "reveal", icon: "folder", label: `Open ${label || "folder"} in ${fileManager()}`, run: () => reveal(dir, true) });
  }
  if (terminal && local) out.push({ id: "term", icon: "terminal", label: "New terminal here", run: async () => run("terminal.open", { folder: dir, place: "tab" }) });
  if (local) out.push({ id: "copy-path", icon: "file-text", label: "Copy folder path", run: () => copy(path(dir)) });
  return out;
}

// Repositories of a tab: found from its agents' folders; others can be added by hand.
function repoOfTabItem(top, on) {
  const tab = activeTab(), same = (a, b) => a.replace(/\\/g, "/").toLowerCase() === b.replace(/\\/g, "/").toLowerCase();
  if (!tab || !top) return [];
  const extra = extraRepos(tab.id);
  if (extra.some((e) => same(e.cwd, top))) return [{ id: "tab-repo", icon: "x", label: "Remove from this tab's repositories", run: async () => setExtraRepos(tab.id, extra.filter((e) => !same(e.cwd, top))) }];
  if (currentWork()?.repos.some((r) => r.checkouts.some((c) => same(c.top, top)))) return [];
  return [{ id: "tab-repo", icon: "layers", label: "Add to this tab's repositories", run: async () => setExtraRepos(tab.id, [...extra, { cwd: top, on: on ?? null }]) }];
}

// ---------------------------------------------------------------- per kind

function agentItems(p) {
  const { order } = agentModel();
  const n = order.find((x) => x.address === p.address);
  if (!n) return { title: p.address, list: [{ note: "This agent has ended." }] };
  const byAddr = new Map(order.map((x) => [x.address, x]));
  const under = (x) => { for (let a = x.parent; a; a = byAddr.get(a)?.parent) if (a === n.address) return true; return false; };
  const workers = order.filter(under);
  const local = !n.machine;
  const cwd = n.term?.foreground?.cwd ?? n.term?.cwd ?? null;
  const list = [];

  list.push({ id: "show", icon: n.pane ? "eye" : "search", label: n.pane ? "Show" : "Peek", run: async () => showAgent(n) });
  if (!n.pane) {
    const lead = byAddr.get(n.root);
    if (lead?.pane) list.push({ id: "keep-right", icon: "split-right", label: "Open as a pane beside its lead", run: async () => { run("pane.focus", { pane: lead.pane }); run("terminal.keep", { terminal: n.address, place: "right" }); } });
    list.push({ id: "keep-tab", icon: "plus", label: "Open in its own tab", run: async () => run("terminal.keep", { terminal: n.address }) });
  } else if (n.parent) {
    list.push({ id: "park", icon: "collapse", label: `Send back to ${byAddr.get(n.parent)?.name ?? n.parent}`, run: async () => run("terminal.park", { terminal: n.address }) });
  }
  if (n.depth === 0 && n.pane) {
    list.push({ id: "worker", icon: "worker", label: "Start a worker under it…", run: async () => {
      run("agent.focus", { terminal: n.address });
      openPart("launch", 820, 600, { lead: n.address, cwd, on: n.machine ?? null, space: n.space });
    } });
  }
  if (n.depth === 0 && local && n.tab) list.push({ id: "add-repo", icon: "layers", label: "Add a repository to its tab…", wait: false, run: async () => {
    const dir = await pickFolder({ prompt: "A repository this agent also works in" });
    if (dir) setExtraRepos(n.tab, [...extraRepos(n.tab).filter((e) => e.cwd !== dir), { cwd: dir, on: null }]);
  } });
  list.push({ id: "pin", icon: "expand-up", label: n.pinned ? "Unpin" : "Pin to the top", run: async () => run("terminal.pin", { terminal: n.address, pinned: !n.pinned }) });
  if (n.status === "working" || n.status === "blocked") list.push({ id: "interrupt", icon: "square", label: "Interrupt (stop key)", wait: true, run: () => interrupt(n.address) });

  const folder = folderItems(cwd, local);
  if (folder.length) list.push({ sep: true }, ...folder);
  list.push({ id: "copy-addr", icon: "file-text", label: `Copy address (${n.address})`, run: () => copy(n.address) });

  list.push({ sep: true });
  const paneless = workers.filter((w) => !w.pane).length;
  const detail = [
    `${n.name} (${n.provider}, ${n.address})${n.where ? ` in ${n.where}` : ""} ${n.pane ? "and its pane close" : "ends"}.`,
    paneless ? `Its ${plural(paneless, "worker")} without a pane end too.` : "",
    n.status === "working" ? "It is working right now: the current turn is lost." : "",
    "Its task record and committed work stay; a write lock it held is released when the next agent starts there.",
  ].filter(Boolean).join(" ");
  list.push({
    id: "close", icon: "x", danger: true,
    label: `${n.pane ? "Close" : "End"} ${n.name}${paneless ? ` and ${plural(paneless, "worker")}` : ""}`,
    run: async () => confirmThen(`${n.pane ? "Close" : "End"} ${n.name}?`, detail, n.pane ? "pane.close" : "terminal.kill", n.pane ? { pane: n.pane } : { terminal: n.address }),
  });
  return { title: `${n.name} · ${n.provider}${n.role ? ` · ${n.role}` : ""}`, list };
}

function consoleItems(p) {
  const at = spaces().flatMap((s) => s.tabs.map((tab) => ({ tab, space: s }))).find((x) => x.tab.id === p.tab);
  const c = at && consoles(at.tab).find((x) => x.address === p.address);
  if (!c) return { title: "Console", list: [{ note: "This console has ended." }] };
  const name = c.title || c.program?.name || "Terminal";
  const local = !at.space.machine;
  const list = [];
  if (c.parked) list.push({ id: "restore", icon: "expand-up", label: "Show it again", wait: true, run: () => restoreConsole(c) });
  else {
    list.push({ id: "focus", icon: "eye", label: "Focus", run: async () => run("pane.focus", { pane: c.pane }) });
    list.push({ id: "collapse", icon: "collapse", label: "Collapse (keeps running)", wait: true, run: (cx) => parkConsole(c, at.tab, at.space, cx) });
  }
  if (!c.idle) list.push({ id: "interrupt", icon: "square", label: "Interrupt (Ctrl+C)", wait: true, run: () => interrupt(c.address) });
  const folder = folderItems(c.cwd, local, { terminal: false });
  if (folder.length) list.push({ sep: true }, ...folder);
  list.push({ sep: true });
  const cmd = c.pane ? ["pane.close", { pane: c.pane }] : ["terminal.kill", { terminal: c.address }];
  list.push({
    id: "close", icon: "x", danger: true, label: `Close ${name}`,
    // An idle shell closes at once; something running asks first.
    run: async () => (c.idle ? run(...cmd) : confirmThen(`Close ${name}?`, `${name} is running (${c.program?.name ?? "a program"}). Closing ends it.`, ...cmd)),
  });
  return { title: `${name} · console`, list };
}

function worktreeDialog(args) {
  openOverlay({ mod: "worktree", kind: "dialog", ...(args.action === "open" ? { width: 560, height: 480 } : { width: 460, height: 280 }), props: args });
}

function spaceItems(p) {
  const s = spaces().find((x) => x.id === p.id);
  if (!s) return { title: "Space", list: [{ note: "This space is closed." }] };
  const g = (shared("cockpit.git") ?? {})[s.id];
  const cwd = place(s);
  const local = !s.machine;
  const at = { cwd, on: s.machine ?? null, space: s.id };
  const list = [
    { id: "launch", icon: "plus", label: "Start an agent here…", run: async () => openPart("launch", 820, 600, at) },
    { id: "workflow", icon: "layers", label: "Start a workflow here…", run: async () => openPart("workflow", 780, 600, at) },
    { id: "tab", icon: "terminal", label: "New terminal tab here", run: async () => run("tab.new", { space: s.id, ...(cwd ? { folder: cwd } : {}) }) },
  ];
  const folder = folderItems(g?.top ?? cwd, local, { terminal: false });
  if (folder.length) list.push({ sep: true }, ...folder);
  list.push({ sep: true }, { id: "rename", icon: "file-text", label: "Rename", run: async () => run("space.rename", { id: s.id }) });
  if (g) {
    list.push({ id: "wt-new", icon: "git-branch", label: "New worktree…", run: async () => worktreeDialog({ space: s.id, folder: g.top, action: "new" }) });
    list.push({ id: "wt-open", icon: "git-branch", label: "Open worktree…", run: async () => worktreeDialog({ space: s.id, action: "open" }) });
    if (g.linked) list.push({ id: "wt-remove", icon: "git-branch", label: "Remove worktree…", run: async () => worktreeDialog({ space: s.id, action: "remove" }) });
  }
  // space.close asks first itself.
  list.push({ sep: true }, { id: "close", icon: "x", danger: true, label: "Close space", run: async () => run("space.close", { id: s.id }) });
  return { title: `${s.name}${g ? ` · ${g.branch ?? "detached"}` : ""}`, list };
}

function repoItems(p) {
  const git = shared("cockpit.git") ?? {};
  const members = spaces().filter((s) => git[s.id]?.key === p.key);
  if (!members.length) return { title: "Repository", list: [{ note: "No open space shows this repository." }] };
  const main = members.find((s) => !git[s.id].linked) ?? members[0];
  const g = git[main.id];
  const top = g.mainTop ?? g.top;
  const local = !main.machine;
  const at = { cwd: top, on: main.machine ?? null, space: main.id };
  const list = [
    { id: "launch", icon: "plus", label: "Start an agent here…", run: async () => openPart("launch", 820, 600, at) },
    { id: "workflow", icon: "layers", label: "Start a workflow here…", run: async () => openPart("workflow", 780, 600, at) },
    { id: "wt-new", icon: "git-branch", label: "New worktree…", run: async () => worktreeDialog({ space: main.id, folder: top, action: "new" }) },
  ];
  list.push(...repoOfTabItem(top, main.machine));
  const folder = folderItems(top, local, { label: "repository" });
  if (folder.length) list.push({ sep: true }, ...folder);
  return { title: `${g.repo} · ${plural(members.length, "space")}`, list };
}

const STATES = [["todo", "To do"], ["in-progress", "In progress"], ["review", "In review"], ["done", "Done"], ["cancelled", "Cancelled"]];

function taskItems(p) {
  const list = [];
  if (p.lead) {
    const n = agentModel().order.find((x) => x.address === p.lead);
    if (n) list.push({ id: "lead", icon: "eye", label: `Show its lead (${n.name})`, run: async () => showAgent(n) });
  }
  for (const [st, label] of STATES) if (st !== p.status) {
    list.push({ id: `st-${st}`, icon: st === "done" ? "circle-check" : st === "cancelled" ? "x" : "check", label: `Mark as ${label}`, wait: true, run: async () => { await cockpit(["task", "status", p.id, st]); bumpTasks(); } });
  }
  if (p.lock) list.push({ id: "recover", icon: "alert", label: "Recover the stale write lock", wait: true, run: async () => { await cockpit(["lock", "recover", p.lock]); bumpTasks(); } });
  list.push({ sep: true });
  if (p.dir) {
    list.push({ id: "md", icon: "file-text", label: "Open TASK.md in VS Code", run: () => openCode(`${p.dir}/TASK.md`) });
    list.push({ id: "dir", icon: "folder", label: `Open the task folder in ${fileManager()}`, run: () => reveal(p.dir, true) });
  }
  list.push({ id: "copy-id", icon: "file-text", label: `Copy task id (${p.id})`, run: () => copy(p.id) });
  return { title: p.title || p.id, list };
}

const KINDS = { agent: agentItems, console: consoleItems, space: spaceItems, repo: repoItems, task: taskItems };

function build(spec) {
  const f = KINDS[spec?.kind];
  return f ? f(spec) : { title: "", list: [{ note: "Nothing to do here." }] };
}
const itemsFor = (spec) => build(spec).list;

export const ctxMenu = {
  init() {},

  render() {
    const { title, list } = build(props() ?? {});
    return renderMenu(theme(), "ctxmenu", title, list);
  },
};
