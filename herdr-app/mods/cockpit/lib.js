// Engineering Cockpit: helpers shared by every part of the mod.
// Everything here reads Herdr's live data or runs real commands; nothing is invented.

import { div, svg, image } from "gpui-kit";
import * as base from "gpui-base";
const { h_flex } = base;
import * as herdr from "herdr";
import { checkoutAt, isMulti, bestCheckout, dirtyOf } from "./core/multirepo.js";
const { terminals, agents, spaces, panes, focused, layout, shared, setShared, run, exec, hc, notify, window, openOverlay } = herdr;

export const I = (name) => `mods/cockpit/icons/${name}.svg`;

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Remote ids carry a "<machine>/" prefix; labels on that machine use the bare id.
export const localId = (id) => (id && id.includes("/") ? id.split("/").pop() : id);
export const machineOf = (addr) => (addr && addr.includes("/") ? addr.split("/")[0] : null);
const base = (p) => (p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop();

// Drops what an agent puts before its title (a status glyph or spinner), as the shipped lists do.
export const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

export function duration(ms) {
  if (!(ms >= 0)) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function folder(cwd, home) {
  if (!cwd) return "";
  const n = cwd.replace(/\\/g, "/"), h = (home ?? "").replace(/\\/g, "/");
  return h && n.toLowerCase() === h.toLowerCase() ? "~" : h && n.toLowerCase().startsWith(h.toLowerCase() + "/") ? "~" + n.slice(h.length) : n;
}

// ---- Status --------------------------------------------------------------

export const RANK = { failed: 6, blocked: 5, done: 4, working: 3, idle: 2, live: 1 };
export const LABEL = { failed: "Failed", blocked: "Needs you", done: "Done", working: "Working", idle: "Idle", live: "Running" };

// A pane agent's word is Herdr's. A sub-agent without a pane never reports "done" as news
// (its parent's done is), so it reads idle, as in Herdr's own agents list. "error" is a failure.
export function norm(word, paneless) {
  if (word === "error" || word === "failed") return "failed";
  if (paneless && word === "done") return "idle";
  return word || null;
}

export const tone = (t, st) => (st === "failed" ? t.ansi1 : st === "live" ? t.dim : t[st] ?? t.dim);

export function badge(t, st, compact = false) {
  if (st === "working") return svg(I("spinner")).size(12).mx(1).flex_none().text_color(t.working).spin(900);
  if (st === "blocked" || st === "failed") {
    const c = tone(t, st);
    return compact
      ? div().size(15).flex_none().rounded(4).bg(c + "26").text_size(10.5).font_bold().text_color(c).flex().items_center().justify_center().child(st === "failed" ? "×" : "!")
      : div().flex_none().px(6).h(17).rounded(4).bg(c + "24").text_size(10.5).font_semibold().text_color(c).flex().items_center().child(LABEL[st]);
  }
  if (st === "done") return div().size(7).mx(3).flex_none().rounded(4).bg(t.done);
  if (st === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  return div().size(5).mx(4).flex_none().rounded(3).bg(t.dim);
}

export function icon(p, size, color) {
  if (!p?.icon) return div().size(size).flex_none().rounded(4).bg(color + "33");
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export const chip = (t, text, color) => div().flex_none().px(5).h(16).rounded(4).border_1().border_color(t.border)
  .text_size(10).text_color(color ?? t.muted).flex().items_center().child(text);

// ---- Agents: the lead/worker tree ----------------------------------------

// Every agent Herdr shows (agents()) plus the live sub-agents under them (terminals() `parent`),
// with provider, role, task and the place they belong to. Depth-first order.
export function agentModel() {
  const all = terminals();
  const live = all.filter((t) => t.state === "live");
  const byAddr = new Map(live.map((t) => [t.address, t]));
  const listed = agents();
  const tabs = new Map(spaces().flatMap((s) => s.tabs.map((tab) => [tab.id, { tab, space: s }])));
  const nodes = new Map();
  for (const a of listed) nodes.set(a.address, { address: a.address, agent: a, term: byAddr.get(a.address) ?? null });
  for (let grew = true; grew;) {
    grew = false;
    for (const t of live) if (!nodes.has(t.address) && t.parent && nodes.has(t.parent)) {
      nodes.set(t.address, { address: t.address, agent: null, term: t });
      grew = true;
    }
  }
  const kids = new Map();
  for (const n of nodes.values()) {
    n.parent = n.term?.parent && nodes.has(n.term.parent) ? n.term.parent : null;
    if (n.parent) (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent)).push(n.address);
  }
  const rootOf = (n) => { let r = n; for (let i = 0; r.parent && i < 50; i++) r = nodes.get(r.parent); return r; };
  for (const n of nodes.values()) {
    const a = n.agent, t = n.term, root = rootOf(n);
    const home = a ?? root.agent;
    n.children = kids.get(n.address) ?? [];
    n.root = root.address;
    n.space = home?.space ?? null;
    n.tab = home?.tab ?? null;
    n.pane = a?.pane ?? null;
    n.focused = Boolean(a?.focused);
    n.pinned = Boolean(a?.pinned);
    n.program = a?.program ?? t?.program ?? null;
    n.provider = n.program?.name ?? a?.app ?? t?.report?.app ?? "Program";
    n.status = a ? norm(a.status, false) : norm(t?.status, true) ?? "live";
    const info = tabs.get(n.tab);
    n.spaceName = info?.space.name ?? home?.space_name ?? "";
    n.tabName = info?.tab.name ?? home?.tab_name ?? "";
    n.tabNamed = Boolean(info?.tab.named);
    n.machine = info?.space.machine ?? machineOf(n.address);
    const labels = t?.labels ?? {};
    n.taskId = labels["cockpit.task"] ?? null;
    // Where it works: its launch folder when the cockpit started it, else where its program is now.
    n.cwd = (n.taskId ? t?.cwd : t?.foreground?.cwd ?? t?.cwd) ?? null;
    n.role = labels.role || labels["cockpit.role"] || t?.template || (n.parent ? "worker" : n.children.length ? "lead" : null);
    n.name = t?.name || (!n.parent && n.tabNamed ? n.tabName : null) || n.provider;
    const title = clean(a?.title ?? t?.title);
    n.title = title && title !== n.address && title.toLowerCase() !== n.program?.key && title !== n.provider ? title : "";
    n.task = clean(t?.report?.msg) || n.title;
    n.created = t?.created_ms ?? null;
    n.where = [n.spaceName, n.tabNamed ? n.tabName : n.tabName && `tab ${n.tabName}`].filter(Boolean).join(" · ");
  }
  // Depth-first: each root followed by its workers.
  const order = [];
  const walk = (addr, depth, lines) => {
    const n = nodes.get(addr);
    order.push(Object.assign(n, { depth, lines }));
    n.children.forEach((k, i) => walk(k, depth + 1, [...lines, i === n.children.length - 1 ? "└" : "├"]));
  };
  for (const n of nodes.values()) if (!n.parent) walk(n.address, 0, []);
  return { nodes, order, all };
}

export function counts(order) {
  const c = { working: 0, blocked: 0, failed: 0, done: 0, idle: 0, live: 0 };
  for (const n of order) c[n.status] = (c[n.status] ?? 0) + 1;
  return c;
}

// When each agent entered its current state: written by the status bar (one writer), read by all.
export function since(n, map = shared("cockpit.since") ?? {}) {
  const s = map[n.address];
  const key = n.status === "done" ? "idle" : n.status;
  return s && s.s === key && s.at ? s.at : null;
}

// ---- Git ------------------------------------------------------------------

// Read-only git: no index refresh or locks, so folder watches don't trigger themselves.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

export async function gitInfo(cwd, on, full = false) {
  const g = (args) => exec("git", [...READ, ...args], { cwd, on: on ?? undefined, timeout: 20000 });
  const [top, common] = await Promise.all([
    g(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
    g(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  ]);
  if (top.code !== 0 || common.code !== 0) {
    if (/not a git repository/i.test(top.stderr + common.stderr)) return null;
    throw new Error((top.stderr || common.stderr).trim());
  }
  const root = top.stdout.trim(), commonDir = common.stdout.trim();
  const low = (p) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const linked = low(commonDir) !== low(root) + "/.git";
  const mainTop = /[\\/]\.git$/.test(commonDir) ? commonDir.slice(0, -5) : commonDir;
  const [branch, counts, status] = await Promise.all([
    g(["symbolic-ref", "-q", "--short", "HEAD"]),
    g(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]),
    g(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal"]),
  ]);
  const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [null, null];
  const info = {
    key: JSON.stringify([on ?? null, low(commonDir)]),
    repo: base(mainTop).replace(/\.git$/, ""),
    top: root,
    mainTop,
    linked,
    branch: branch.code === 0 ? branch.stdout.trim() : null,
    ahead, behind,
    dirty: status.code === 0 ? status.stdout.split("\0").filter(Boolean).length : null,
  };
  if (!info.branch) {
    const sha = await g(["rev-parse", "--short", "HEAD"]);
    info.detached = sha.code === 0 ? sha.stdout.trim() : "no commits";
  }
  if (full) {
    const [up, last, wts] = await Promise.all([
      g(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]),
      g(["log", "-30", "--format=%h%x09%cr%x09%an%x09%s"]),
      g(["worktree", "list", "--porcelain"]),
    ]);
    info.upstream = up.code === 0 ? up.stdout.trim() : null;
    info.recent = last.code === 0 ? last.stdout.split(/\r?\n/).filter(Boolean).map((l) => {
      const [hash, when, author, ...s] = l.split("\t");
      return { hash, when, author, subject: s.join("\t") };
    }) : [];
    info.last = info.recent[0] ?? null;
    info.worktrees = wts.code === 0 ? wts.stdout.split(/\r?\n/).filter((l) => l.startsWith("worktree ")).length : null;
  }
  return info;
}

// Where a space is now: its first terminal's live folder, else where it was made.
export function place(s, ps = panes()) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// The focused place: the focused pane's folder (or a focused terminal block's), and its machine.
export function here() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f && f.pane === null ? machineOf(f.terminal) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || (space ? place(space) : null), on, space };
}

// ---- Several repositories in one tab ---------------------------------------
// The repos part (sidebar.js) publishes shared "cockpit.work": { tabs: { tab: work }, agents: { address:
// { key, repo, branch } } }, with only the tabs that touch more than one repository (core/multirepo.js).
// Everything below is null or empty for a single repository, so those views stay as they were.

export const activeTab = () => spaces().find((s) => s.active)?.tabs.find((x) => x.active) ?? null;
export function workOf(tab) {
  const w = (shared("cockpit.work") ?? {}).tabs?.[tab];
  return isMulti(w) ? w : null;
}
export const currentWork = () => workOf(activeTab()?.id);

// Repository colors: none of the status ones (working, blocked, done, failed).
const REPO_COLORS = ["ansi6", "ansi5", "ansi4", "ansi7", "ansi14", "ansi13"];
export const repoColor = (t, r) => t[REPO_COLORS[(r?.color ?? 0) % REPO_COLORS.length]] ?? t.muted;
// A square, so it never reads as a (round) status dot.
export const repoDot = (t, r) => div().size(7).flex_none().rounded(2).bg(repoColor(t, r));
// The repository tag of an agent; null when its tab has one repository.
export function repoTag(t, n) {
  const key = (shared("cockpit.work") ?? {}).agents?.[n.address]?.key;
  const r = key && workOf(n.tab)?.repos.find((x) => x.key === key);
  return r ? h_flex().flex_none().max_w(120).gap(4).items_center().child(repoDot(t, r)).child(div().min_w(0).truncate().text_size(10.5).text_color(t.muted).child(r.repo)) : null;
}

// What the right panel shows: the repository picked for this tab, else the focused place.
export function viewed() {
  const at = here(), work = currentWork();
  const pick = work && (shared("cockpit.pick") ?? {})[activeTab()?.id];
  return pick ? { ...at, cwd: pick.cwd, on: pick.on ?? null, picked: true } : { ...at, picked: false };
}
export function pickRepo(checkout) {
  const tab = activeTab()?.id;
  if (!tab) return;
  const all = { ...(shared("cockpit.pick") ?? {}) };
  if (checkout) all[tab] = { cwd: checkout.cwd, on: checkout.on ?? null }; else delete all[tab];
  setShared("cockpit.pick", all);
}
// Picks a repository and opens Changes on it (or keeps Files when that is what's open).
export function showRepo(r) {
  pickRepo(bestCheckout(r));
  if (!panelShown("files") && !panelShown("changes")) togglePanel("changes");
}
export const workDirty = (work) => work.repos.reduce((n, r) => n + dirtyOf(r), 0);
export { checkoutAt, dirtyOf, bestCheckout };

// Repositories added to a tab by hand, for an agent that works in folders the cockpit can't see.
export const extraRepos = (tab) => (shared("cockpit.workExtra") ?? {})[tab] ?? [];
export function setExtraRepos(tab, list) {
  const all = { ...(shared("cockpit.workExtra") ?? {}) };
  if (list.length) all[tab] = list; else delete all[tab];
  setShared("cockpit.workExtra", all);
}

// A dialog opened for something right-clicked gets its place in props ({ cwd, on, space });
// otherwise it uses the focused place.
export function hereOr(p) {
  if (!p?.cwd) return here();
  return { cwd: p.cwd, on: p.on ?? null, space: spaces().find((s) => s.id === p.space) ?? null };
}

// Dialogs of this mod, opened over the window. `extra` goes to the part's props.
export const openPart = (part, width = 0.6, height = 0.7, extra = {}) => openOverlay({ mod: "cockpit", kind: "dialog", width, height, props: { part, ...extra } });

// ---- Actions (buttons and keys share these) --------------------------------

export function panelShown(id) {
  const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
  return Boolean(panel && !panel.hidden && body?.active === id);
}

export function togglePanel(id) {
  if (panelShown(id)) run("layout.hide", { id: "panel" });
  else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
}

export const viewMode = () => find(layout(), "view")?.active ?? "split";
export function setView(mode) { run("layout.select", { stack: "view", child: mode }); }
export function toggleView() { setView(viewMode() === "focus" ? "split" : "focus"); }

// The diff (right panel) expanded: the terminals give way and the panel takes the row.
export const diffExpanded = () => Boolean(find(layout(), "view")?.hidden);
export function toggleExpand() {
  const panel = find(layout(), "panel");
  if (diffExpanded()) {
    run("layout.show", { id: "view" });
    run("layout.resize", { id: "panel", px: shared("cockpit.panelWidth") ?? 420 });
  } else {
    if (panel?.size?.px) setShared("cockpit.panelWidth", panel.size.px);
    if (!panelShown("changes") && !panelShown("files")) { run("layout.select", { stack: "panel-body", child: "changes" }); run("layout.show", { id: "panel" }); }
    else run("layout.show", { id: "panel" });
    run("layout.hide", { id: "view" });
    run("layout.resize", { id: "panel", weight: 1 });
  }
}

// VS Code by its command. On a Mac that command is often not installed: open the app by name instead.
export async function vscode(args, opts = {}) {
  const os = window()?.platform, o = { timeout: 20000, ...opts };
  let r, err;
  try { r = await exec(os === "windows" ? "code.cmd" : "code", args, o); } catch (e) { err = e; }
  if (os === "macos" && (err || r.code !== 0)) { err = null; r = await exec("open", ["-a", "Visual Studio Code", ...args], o); }
  if (err) throw err;
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`);
}

export async function openInVSCode({ cwd, on } = here()) {
  if (!cwd) { notify({ title: "Nothing to open", body: "No folder for the focused pane.", level: "warning", timeout: 4000 }); return; }
  if (on) { notify({ title: "VS Code: local spaces only", body: `${on} is another machine; open it there with Remote-SSH.`, level: "warning", timeout: 6000 }); return; }
  let target = cwd;
  try { const g = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, timeout: 10000 }); if (g.code === 0 && g.stdout.trim()) target = g.stdout.trim(); } catch {}
  try {
    await vscode([target], { cwd: target });
    notify({ title: "Opened in VS Code", body: target, level: "info", timeout: 2500 });
  } catch (e) {
    notify({ title: "Couldn't start VS Code", body: String(e.message ?? e), level: "error", timeout: 8000 });
  }
}

// A pane runs an agent when its program is a known agent or it reports a status (OSC 7501).
export const isAgentPane = (p) => Boolean(p.program?.agent || p.status);

// Consoles: a tab's non-agent terminals (shells, dev servers). Herdr has no way to hide a pane
// while keeping it, so collapsing parks the terminal (its pane goes, it keeps running) and then
// turns core keep back on, so crash recovery stays as it was. Restoring re-adopts it into the
// same tab by its labels. Labels: cockpit.space/tab (home while collapsed), cockpit.title (its
// name), cockpit.open (expanded by hand: auto-compact leaves it alone), cockpit.auto (auto-collapsed).
export function consoles(tab, all = terminals(), ps = panes()) {
  if (!tab) return [];
  const byAddr = new Map(all.map((t) => [t.address, t]));
  const shown = ps.filter((p) => p.tab === tab.id && p.terminal && !isAgentPane(p)).map((p) => {
    const l = byAddr.get(p.terminal)?.labels ?? {};
    return { address: p.terminal, pane: p.pane, program: p.program, title: l["cockpit.title"] || p.program?.name || p.title, cwd: p.cwd, parked: false, idle: Boolean(p.program?.shell), open: Boolean(l["cockpit.open"]), focused: p.focused };
  });
  const lid = localId(tab.id);
  const parked = all.filter((t) => t.state === "live" && t.labels?.["cockpit.tab"] === lid && !t.labels?.["herdr.tab"]
    && machineOf(t.address) === machineOf(tab.id))
    .map((t) => ({ address: t.address, pane: null, program: t.program, title: t.labels["cockpit.title"] || t.program?.name || t.title, cwd: t.foreground?.cwd ?? t.cwd, parked: true, idle: Boolean(t.program?.shell), auto: Boolean(t.labels["cockpit.auto"]) }));
  return [...shown, ...parked];
}

const pause = (cx, ms) => (cx?.sleep ? cx.sleep(ms) : Promise.resolve());

export async function parkConsole(c, tab, space, cx, auto = false) {
  const title = c.title || c.program?.name || "Terminal";
  await hc(["label", c.address, `cockpit.space=${localId(space.id)}`, `cockpit.tab=${localId(tab.id)}`, `cockpit.title=${title}`, ...(auto ? ["cockpit.auto=1"] : ["cockpit.auto=", "cockpit.open="])]);
  run("terminal.park", { terminal: c.address });
  // Park lands a moment later and switches core keep off: switch it back on once it has.
  for (let i = 0; i < 10; i++) {
    await pause(cx, 400);
    try {
      const r = await hc(["get", c.address, "--json"]);
      const d = JSON.parse(r.stdout);
      if (d.state !== "live") return;
      if (d.labels?.["herdr.tab"]) continue;
      if (!d.keep) await hc(["keep", c.address]);
      return;
    } catch { return; }
  }
}

export async function restoreConsole(c) {
  const t = terminals().find((x) => x.address === c.address);
  const l = t?.labels ?? {};
  if (!l["cockpit.tab"]) return;
  await hc(["label", c.address, `herdr.space=${l["cockpit.space"]}`, `herdr.tab=${l["cockpit.tab"]}`, "cockpit.space=", "cockpit.tab=", "cockpit.auto=", "cockpit.open=1"]);
}

// Collapse every console of the shown tab, or bring back the collapsed ones.
export async function toggleConsoles(cx) {
  const space = spaces().find((s) => s.active), tab = space?.tabs.find((x) => x.active);
  if (!tab) return;
  const list = consoles(tab);
  const shown = list.filter((c) => !c.parked), parked = list.filter((c) => c.parked);
  const others = panes().filter((p) => p.tab === tab.id).length - shown.length;
  if (shown.length && others > 0) { for (const c of shown) await parkConsole(c, tab, space, cx); return; }
  if (parked.length) { for (const c of parked) await restoreConsole(c); return; }
  if (shown.length) notify({ title: "Consoles stay", body: "They're the only panes in this tab; collapsing would close it.", level: "info", timeout: 3500 });
}

// Next agent that needs the person (blocked or failed first, then finished), after the focused one.
export function jumpAttention() {
  const { order } = agentModel();
  const pick = (sts) => order.filter((n) => sts.includes(n.status));
  const list = pick(["blocked", "failed"]).length ? pick(["blocked", "failed"]) : pick(["done"]);
  if (!list.length) { notify({ title: "Nothing needs you", level: "info", timeout: 2000 }); return; }
  const cur = focused()?.agent ?? focused()?.terminal;
  const i = list.findIndex((n) => n.address === cur);
  const next = list[(i + 1) % list.length];
  showAgent(next);
}

export function showAgent(n) {
  if (n.pane) run("agent.focus", { terminal: n.address });
  else run("terminal.peek", { terminal: n.address });
}

export const stop = (_e, cx) => cx.stop_propagation();

export function iconButton(t, id, name, tip, action, on = false) {
  return div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(5)
    .text_color(on ? t.foreground : t.dim).when(on, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
    .tooltip(tip).on_mouse_down("left", stop)
    .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
    .child(svg(I(name)).size(14));
}

export function keyHint(keysList, action) {
  const b = keysList.find((k) => k.action === action);
  if (!b) return "";
  return b.keys.split("-").map((p) => ({ ctrl: "Ctrl", shift: "Shift", alt: "Alt", cmd: "Cmd" }[p] ?? p.toUpperCase())).join("+");
}

export const row = () => h_flex();

// ---- Usage (written by the usage part as shared "cockpit.usage") -----------

export const STALE_MS = 30 * 60000;
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function fmtTime(ms, now = Date.now()) {
  if (!ms) return "";
  const d = new Date(ms), n = new Date(now), p = (x) => String(x).padStart(2, "0");
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.toDateString() === n.toDateString() ? hm : `${WEEKDAY[d.getDay()]} ${hm}`;
}

// The most used window of a provider that hasn't reset since it was read. null: no data.
export function pressure(provider, now = Date.now()) {
  const u = (shared("cockpit.usage") ?? {})[provider];
  if (!u?.windows?.length) return null;
  const live = u.windows.filter((w) => !(w.resets && w.resets < now));
  if (!live.length) return { pct: 0, label: "windows reset", resetsText: "", stale: true, at: u.at };
  const w = live.reduce((a, b) => (b.pct > a.pct ? b : a));
  return { pct: w.pct, label: w.label, resets: w.resets, resetsText: fmtTime(w.resets, now), stale: now - u.at > STALE_MS, at: u.at };
}

// Which limit an agent draws on: its program's key (claude, codex).
export const providerOf = (n) => {
  const k = n?.program?.key ?? "";
  return k === "claude" || k === "codex" ? k : /claude/i.test(n?.agent?.app ?? "") ? "claude" : /codex/i.test(n?.agent?.app ?? "") ? "codex" : null;
};

// Tasks moved to task records (~/.cockpit/tasks) managed by the cockpit command; see tasks.js.

export const randomId = (prefix) => prefix + Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
