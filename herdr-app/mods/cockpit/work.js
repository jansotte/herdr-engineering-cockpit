// Work-area parts: tabs (tab bar), workers (lead, delegated workers and consoles of the shown tab),
// lead (header of the focused single-agent view), status (bottom bar; also the one place that
// handles key commands, tracks state times and posts failure notifications).

import { div, svg, image } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex, ScrollHandle } = base;
import * as herdr from "herdr";
const {
  spaces, panes, terminals, focused, theme, run, openOverlay, window, layout, settings, shared, setShared,
  keys, notify, hc, checking, layouts,
} = herdr;
import {
  I, find, agentModel, counts, since, duration, badge, icon, chip, tone, iconButton, stop, clean,
  togglePanel, panelShown, viewMode, setView, toggleView, toggleExpand, diffExpanded, openInVSCode,
  consoles, parkConsole, restoreConsole, toggleConsoles, jumpAttention, showAgent, keyHint, LABEL, isAgentPane, pressure, providerOf,
  currentWork, repoDot, repoTag, repoColor, showRepo, viewed, checkoutAt, dirtyOf, workDirty,
} from "./lib.js";
import { openPart } from "./sidebar.js";
import { openGuide } from "./guide.js";
import { openMenu, menuCommand } from "./ctxmenu.js";

// A tab Herdr named follows its agent's live title, as the shipped tab bar does; a given name stays.
function tabLabel(tab, lead) {
  const prog = lead?.program?.name;
  const baseName = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return baseName;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : baseName;
}

// ---------------------------------------------------------------- tabs

export const tabs = {
  init(cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    cx.timer.every(30000, (cx) => cx.notify());
  },

  // The right panel is remembered per space, as in Herdr's own tab bar.
  syncPanel(space) {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (!space || !panel || diffExpanded()) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const want = this.panels[space.id] ?? null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    if (this.pending) { if (this.pending.want !== now && Date.now() < this.pending.until) return; this.pending = null; }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  },

  render() {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex((x) => x.active);
    if (shown[active]?.id !== this.selected) { this.selected = shown[active]?.id; if (active >= 0) this.scroll.scroll_to_item(active); }
    this.syncPanel(space);
    const ps = panes();
    const now = Date.now();
    const w = window();
    const sidebarHidden = Boolean(find(layout(), "sidebar")?.hidden);
    const mode = viewMode();

    const item = (c, i) => {
      const inTab = ps.filter((p) => p.tab === c.id);
      const lead = inTab.find((p) => isAgentPane(p) && p.focused) ?? inTab.find(isAgentPane) ?? inTab[0];
      const agentsIn = inTab.filter(isAgentPane).length;
      const name = tabLabel(c, lead);
      const working = c.status === "working" && c.working_since;
      return h_flex().id(`tab-${c.id}`).h(28).px(9).gap(6).rounded(6).items_center().flex_none().text_size(12.5)
        .bg(c.active ? t.raised : t.chrome).border_1().border_color(c.active ? t.border : t.chrome)
        .text_color(c.active ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(lead?.program?.icon), (el) => el.child(icon(lead.program, 13, t.muted)))
        .child(div().max_w(180).truncate().child(c.zoomed ? `${name} ⤢` : name))
        .when(agentsIn > 1, (el) => el.child(div().text_size(10.5).text_color(t.dim).child(`×${agentsIn}`)))
        .when(c.status === "working", (el) => el.child(svg(I("spinner")).size(11).flex_none().text_color(t.working).spin(900)))
        .when(Boolean(working), (el) => el.child(div().text_size(10.5).text_color(t.working).tooltip("Working for").child(duration(now - c.working_since))))
        .when(c.status === "blocked", (el) => el.child(badge(t, "blocked", true)))
        .when(c.status === "done", (el) => el.child(div().size(6).rounded(3).bg(t.done)))
        .when(c.active, (el) => el.child(div().id(`close-${c.id}`).text_color(t.dim).hover((s) => s.text_color(t.foreground)).on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg(I("close")).size(11))));
    };

    const seg = (id, label, iconName, on, action, tip) => h_flex().id(id).h(24).px(8).gap(5).items_center().rounded(5).text_size(12)
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .cursor_pointer().tooltip(tip).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); action(); })
      .child(svg(I(iconName)).size(13)).child(label);
    const sep = () => div().w(1).h(16).mx(4).bg(t.border);
    const hint = (a) => { const k = keyHint(keys().filter((x) => x.section !== "terminal"), a); return k ? ` (${k})` : ""; };

    return h_flex().size_full().min_w(0).pl(!sidebarHidden ? 10 : window()?.platform === "macos" && !window()?.fullscreen ? 76 : 6).pr(6).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .when(sidebarHidden, (el) => el.child(iconButton(t, "show-sidebar", "sidebar", "Show sidebar (Ctrl+Shift+B)", () => run("layout.show", { id: "sidebar" }))))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .children(shown.map(item))
        .child(div().id("tab-new").size(24).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("New terminal, agent or worktree").on_mouse_down("left", stop)
          .on_click(() => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })).child(svg(I("plus")).size(14))))
      .child(seg("view-split", "Split", "split-view", mode === "split", () => setView("split"), `All panes of the tab${hint("cockpit.view")}`))
      .child(seg("view-focus", "Focus", "focus-view", mode === "focus", () => setView("focus"), `Only the selected agent, full size${hint("cockpit.view")}`))
      .child(sep())
      .child(seg("panel-files", "Files", "file", panelShown("files"), () => togglePanel("files"), `File explorer${hint("cockpit.files")}`))
      .child(seg("panel-changes", "Changes", "changes", panelShown("changes"), () => togglePanel("changes"), `Git changes and diff${hint("cockpit.changes")}`))
      .child(iconButton(t, "vscode", "vscode", `Open repository in VS Code${hint("cockpit.vscode")}`, (cx) => cx.spawn(async () => openInVSCode())))
      .when(Boolean(w?.buttons), (el) => el.child(sep())
        .child(iconButton(t, "win-min", "win-min", "Minimize", () => run("window.minimize")))
        .child(iconButton(t, "win-max", w.maximized ? "win-restore" : "win-max", w.maximized ? "Restore" : "Maximize", () => run("window.maximize")))
        .child(iconButton(t, "win-close", "win-close", "Close window", () => run("window.close"))));
  },
};

// ---------------------------------------------------------------- workers

export const workers = {
  init(cx) { cx.timer.every(30000, (cx) => cx.notify()); },

  render() {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const tab = space?.tabs.find((x) => x.active);
    const { order } = agentModel();
    const sinceMap = shared("cockpit.since") ?? {};
    const now = Date.now();
    const shownAgent = focused()?.agent;
    const ps = panes();
    const all = terminals();
    const inTab = order.filter((n) => n.tab === tab?.id);
    const roots = inTab.filter((n) => n.depth === 0);
    const lead = roots.find((n) => n.address === shownAgent || n.focused) ?? roots[0];
    const subtree = (n) => order.filter((x) => x !== n && isUnder(x, n.address));
    const isUnder = (x, addr) => { for (let p = x.parent; p; p = order.find((y) => y.address === p)?.parent) if (p === addr) return true; return false; };
    const workersOfLead = lead ? subtree(lead) : [];
    const peers = roots.filter((n) => n !== lead);

    const agentChip = (n, main = false) => {
      const at = since(n, sinceMap);
      const on = n.address === shownAgent || n.focused;
      const attn = n.status === "blocked" || n.status === "failed";
      return h_flex().id(`w-${n.address}`).h(24).flex_none().max_w(main ? 380 : 300).px(7).gap(6).items_center().rounded(5)
        .bg(on ? t.selected : attn ? tone(t, n.status) + "1a" : t.surface).border_1().border_color(attn ? tone(t, n.status) + "66" : on ? t.input : t.border)
        .hover((s) => s.bg(t.hover)).cursor_pointer()
        .tooltip(`${n.provider}${n.role ? ` · ${n.role}` : ""} · ${LABEL[n.status] ?? n.status}${n.task ? ` · ${n.task}` : ""}${n.pane ? "" : " · click to peek"}`)
        .on_click(() => showAgent(n))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "agent", address: n.address }); })
        .child(icon(n.program, 13, t.muted))
        .when(main, (el) => el.child(div().flex_none().text_size(10).font_semibold().text_color(t.accent).child("LEAD")))
        .child(div().when(main, (el) => el.flex_none().max_w(150)).when(!main, (el) => el.flex_initial().min_w(0)).truncate().text_size(12).text_color(t.foreground).child(n.name))
        .when(Boolean(n.task), (el) => el.child(div().flex_initial().min_w(0).max_w(main ? 260 : 150).truncate().text_size(11).text_color(t.dim).child(n.task)))
        .when((pressure(providerOf(n))?.pct ?? 0) >= 85, (el) => el.child(div().flex_none().text_size(10).text_color(t.blocked).child(`${Math.round(pressure(providerOf(n)).pct)}%`)))
        .when(at != null, (el) => el.child(div().flex_none().text_size(10.5).text_color(n.status === "working" ? t.working : t.dim).child(duration(now - at))))
        .child(badge(t, n.status, true))
        .when(!n.pane, (el) => el.child(div().id(`keep-${n.address}`).flex_none().px(2).rounded(3).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Open as a pane beside the lead").on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); if (lead?.pane) run("pane.focus", { pane: lead.pane }); run("terminal.keep", { terminal: n.address, place: "right" }); })
          .child(svg(I("split-right")).size(12))));
    };

    const list = consoles(tab, all, ps);
    const panesInTab = ps.filter((p) => p.tab === tab?.id).length;
    const auto = shared("cockpit.autoCompact") !== false;
    const consoleChip = (c) => {
      const canCollapse = !c.parked && panesInTab - 1 >= 1;
      const name = c.title || c.program?.name || "Terminal";
      // A shell at its prompt is idle; anything else in front (node, a dev server) is running.
      const state = c.idle ? "idle" : "running";
      return h_flex().id(`c-${c.address}`).h(24).flex_none().max_w(190).px(7).gap(5).items_center().rounded(5)
        .bg(c.parked ? t.chrome : t.surface).border_1().border_color(c.parked ? t.border : t.input)
        .text_color(c.parked ? t.dim : t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip(`${name} · ${state}${c.parked ? ` · collapsed${c.auto ? " automatically" : ""}, still running with crash recovery. Click to show it.` : canCollapse ? ". Click to collapse; it keeps running." : ". The only pane of this tab."}`)
        .on_click((_e, cx) => {
          if (c.parked) cx.spawn(async () => restoreConsole(c));
          else if (canCollapse) cx.spawn(async (cx) => parkConsole(c, tab, space, cx));
          else run("pane.focus", { pane: c.pane });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "console", address: c.address, tab: tab.id, space: space.id }); })
        .child(div().size(5).flex_none().rounded(3).bg(c.idle ? t.dim : t.done))
        .child(div().flex_initial().min_w(0).truncate().text_size(11.5).child(name))
        .child(svg(I(c.parked ? "expand-up" : "collapse")).size(11).flex_none());
    };

    // Several repositories: workers grouped by the one they're in, each group a way into its changes.
    const work = currentWork();
    const keyOf = (n) => (shared("cockpit.work") ?? {}).agents?.[n.address]?.key;
    const inWork = (n) => work.repos.some((r) => r.key === keyOf(n));
    const repoGroup = (r) => {
      const list = workersOfLead.filter((n) => keyOf(n) === r.key), dirty = dirtyOf(r);
      return [h_flex().id(`wr-${r.key}`).h(24).flex_none().px(6).gap(5).items_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
        .tooltip(`${r.repo}: ${r.checkouts.map((c) => `${c.branch ?? "detached"}${c.dirty ? ` ±${c.dirty}` : ""}`).join(", ")}\nClick to see its changes`)
        .on_click(() => showRepo(r))
        .child(repoDot(t, r))
        .child(div().max_w(140).truncate().text_size(11).font_medium().text_color(repoColor(t, r)).child(r.repo))
        .when(dirty > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.blocked).child(`±${dirty}`))), ...list.map((n) => agentChip(n))];
    };
    const label = (text) => div().flex_none().text_size(10).font_medium().text_color(t.dim).child(text);
    return h_flex().size_full().min_w(0).px(10).gap(6).items_center().bg(t.canvas).border_b(1).border_color(t.border)
      .child(h_flex().id("workers-scroll").flex_1().min_w(0).h_full().gap(6).items_center().overflow_x_scrollbar()
        .when(Boolean(lead), (el) => el.child(agentChip(lead, true)))
        .when(Boolean(work) && Boolean(lead), (el) => el.child(label(`${work.repos.length} REPOS`)).children(work.repos.flatMap(repoGroup)).children(workersOfLead.filter((n) => !inWork(n)).map((n) => agentChip(n))))
        .when(!work && workersOfLead.length > 0, (el) => el.child(label(`WORKERS ${workersOfLead.length}`)).children(workersOfLead.map((n) => agentChip(n))))
        .when(!work && Boolean(lead) && !workersOfLead.length, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim)
          .child("No workers · Ctrl+Shift+S starts one under this lead")))
        .when(peers.length > 0, (el) => el.child(label("ALSO IN TAB")).children(peers.flatMap((n) => [n, ...subtree(n)]).map((n) => agentChip(n))))
        .when(!lead, (el) => el.child(div().text_size(11).text_color(t.dim).child("No agent in this tab · + in the tab bar starts one"))))
      .when(list.length > 0, (el) => el.child(div().w(1).h(16).bg(t.border))
        .child(label("CONSOLES")).children(list.map(consoleChip))
        .child(div().id("auto-compact").flex_none().px(5).h(20).rounded(4).flex().items_center().text_size(10).cursor_pointer()
          .text_color(auto ? t.muted : t.dim).border_1().border_color(auto ? t.input : t.border).hover((s) => s.bg(t.hover))
          .tooltip(auto ? "Auto-compact on: a shell idle at its prompt for 45 s, in a tab with an agent, collapses (still running). Consoles you expand by hand stay. Click to turn off." : "Auto-compact off. Click to turn on.")
          .on_click(() => setShared("cockpit.autoCompact", !auto)).child(auto ? "AUTO" : "MANUAL")))
      .child(iconButton(t, "run-script", "terminal", "Run a script or dev server (Ctrl+Shift+R)", () => openPart("scripts", 640, 380)))
      .child(iconButton(t, "console-new", "split-down", "New terminal below", () => {
        const target = lead?.pane ?? focused()?.pane;
        run("pane.split", target ? { direction: "down", pane: target } : { direction: "down" });
      }));
  },
};

// ---------------------------------------------------------------- lead (focus view header)

export const lead = {
  init(cx) { cx.timer.every(30000, (cx) => cx.notify()); },

  render() {
    const t = theme();
    const { order } = agentModel();
    const shownAddr = focused()?.agent;
    const n = order.find((x) => x.address === shownAddr) ?? order.find((x) => x.focused) ?? order[0];
    const at = n ? since(n) : null;
    const kids = n ? order.filter((x) => x.root === n.address && x !== n) : [];
    return h_flex().id("lead-header").size_full().px(12).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_size(12.5)
      .when(Boolean(n), (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "agent", address: n.address }); }))
      .when(!n, (el) => el.child(div().flex_1().text_color(t.dim).child("No agent to focus. Start one from the + menu.")))
      .when(Boolean(n), (el) => el
        .child(icon(n.program, 15, t.muted))
        .child(div().flex_none().max_w(220).truncate().font_medium().text_color(t.foreground).child(n.name))
        .when(n.name !== n.provider, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(n.provider)))
        .when(Boolean(n.role), (el) => el.child(chip(t, n.role, n.role === "lead" ? t.accent : t.muted)))
        .when(Boolean(repoTag(t, n)), (el) => el.child(repoTag(t, n)))
        .child(badge(t, n.status))
        .when(at != null, (el) => el.child(div().flex_none().text_size(11).text_color(n.status === "working" ? t.working : t.dim).child(duration(Date.now() - at))))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(n.task || n.where))
        .when(kids.length > 0, (el) => el.child(div().flex_none().text_size(11).text_color(t.muted).child(`${kids.length} worker${kids.length === 1 ? "" : "s"}`))))
      .child(iconButton(t, "lead-prev", "expand-up", "Previous agent (Alt+Up)", () => run("agent.prev")))
      .child(iconButton(t, "lead-next", "collapse", "Next agent (Alt+Down)", () => run("agent.next")))
      .child(iconButton(t, "lead-split", "split-view", "Back to the split view (Ctrl+Shift+M)", () => setView("split")));
  },
};

// ---------------------------------------------------------------- status bar

export const status = {
  init(cx) {
    this.lastLive = new Map();
    this.started = Date.now();
    this.idleSince = {};
    this.compacting = new Set();
    if (!checking()) cx.timer.every(5000, (cx) => this.autoCompact(cx));
  },

  // Shells idle at their prompt, unfocused, in a tab that has an agent, collapse after 45 s.
  // Collapsing keeps them running with crash recovery; ones expanded by hand are left alone.
  autoCompact(cx) {
    if (shared("cockpit.autoCompact") === false) { this.idleSince = {}; return; }
    const now = Date.now(), all = terminals(), ps = panes();
    const byAddr = new Map(all.map((x) => [x.address, x]));
    const seen = new Set();
    for (const space of spaces()) for (const tab of space.tabs) {
      const inTab = ps.filter((p) => p.tab === tab.id);
      if (!inTab.some(isAgentPane)) continue;
      for (const p of inTab) {
        if (!p.terminal || isAgentPane(p)) continue;
        const l = byAddr.get(p.terminal)?.labels ?? {};
        if (!p.program?.shell || p.focused || l["cockpit.open"]) continue;
        seen.add(p.terminal);
        this.idleSince[p.terminal] ??= now;
        if (now - this.idleSince[p.terminal] < 45000 || this.compacting.has(p.terminal)) continue;
        if (inTab.length - 1 < 1) continue;
        this.compacting.add(p.terminal);
        const c = { address: p.terminal, title: l["cockpit.title"] || p.program?.name, program: p.program };
        cx.spawn(async (cx) => { try { await parkConsole(c, tab, space, cx, true); } finally { this.compacting.delete(c.address); delete this.idleSince[c.address]; } });
      }
    }
    for (const k of Object.keys(this.idleSince)) if (!seen.has(k)) delete this.idleSince[k];
  },

  async command(c, cx) {
    // "guide" or "guide:<section>" (keys.json can bind a key to any section).
    if (c === "guide" || c.startsWith("guide:")) openGuide(c.split(":")[1] || null);
    else if (c === "launch") openPart("launch", 820, 600);
    else if (c === "workflow") openPart("workflow", 780, 600);
    else if (c === "scripts") openPart("scripts", 640, 380);
    else if (c === "keys") openPart("keys", 620, 560);
    else if (c === "overview") run("mod.open", { name: "cockpit" });
    else if (c === "view") toggleView();
    else if (c === "files" || c === "changes") togglePanel(c);
    else if (c === "expand") toggleExpand();
    else if (c === "vscode") await openInVSCode();
    else if (c === "consoles") await toggleConsoles(cx);
    else if (c === "attention") jumpAttention();
    else if (c === "menu" || c.startsWith("menu:")) menuCommand(c.slice(5));
  },

  // The right panel's repository switcher: there only when the tab touches several repositories.
  fitRepos() {
    const node = find(layout(), "panel-repos");
    if (!node || checking()) return;
    const work = currentWork(), at = work && viewed();
    const shown = work && checkoutAt(work, at.cwd, at.on);
    const px = !work ? 0 : (shown?.repo.checkouts.length ?? 0) > 1 ? 66 : 38;
    const have = node.hidden ? 0 : node.size?.px ?? 38;
    if (have === px || (this.reposPx === px && Date.now() - this.reposAt < 2000)) return;
    this.reposPx = px; this.reposAt = Date.now();
    if (!px) return run("layout.hide", { id: "panel-repos" });
    run("layout.resize", { id: "panel-repos", px });
    if (node.hidden) run("layout.show", { id: "panel-repos" });
  },

  // When each agent entered its state. Unknown starts stay unknown (no timer) rather than guessed,
  // except a working agent alone in its tab, where Herdr's own working_since is exact.
  track(order) {
    if (checking()) return;
    const prev = shared("cockpit.since") ?? {};
    const next = { ...prev };
    let dirty = false;
    const now = Date.now();
    const tabs = new Map(spaces().flatMap((s) => s.tabs.map((x) => [x.id, x])));
    for (const n of order) {
      const s = n.status === "done" ? "idle" : n.status;
      if (next[n.address]?.s === s) continue;
      let at = now;
      if (!next[n.address]) {
        const tab = tabs.get(n.tab);
        const alone = order.filter((x) => x.tab === n.tab && x.status === "working").length === 1;
        at = s === "working" && alone && tab?.working_since ? tab.working_since : null;
      }
      next[n.address] = { s, at };
      dirty = true;
    }
    const live = new Set(terminals().map((x) => x.address));
    for (const [k, v] of Object.entries(next)) if (!live.has(k) && now - (v.at ?? 0) > 86400000) { delete next[k]; dirty = true; }
    if (dirty) setShared("cockpit.since", next);
  },

  // Herdr itself posts blocked and finished pane agents. This adds what it doesn't: agents that
  // exit with an error, workers (no pane) that finish or need the person, and agents reporting an error.
  watch(order, cx) {
    if (checking()) return;
    const cur = new Map(order.map((n) => [n.address, { name: n.name, status: n.status, parent: n.parent, pane: n.pane, where: n.where, provider: n.provider }]));
    const nameOf = (a) => this.lastLive.get(a)?.name ?? cur.get(a)?.name ?? a;
    for (const [addr, n] of this.lastLive) {
      if (cur.has(addr)) continue;
      cx.spawn(async () => {
        try {
          const r = await hc(["get", addr, "--json"]);
          if (r.code !== 0) return;
          const d = JSON.parse(r.stdout);
          if (d.state !== "finished" || d.reason === "killed") return;
          if (d.exit_code != null && d.exit_code !== 0) {
            notify({ title: `${n.name} failed`, body: `${n.provider} exited with code ${d.exit_code}${n.where ? ` · ${n.where}` : ""}`, level: "error", timeout: 12000 });
          } else if (n.parent) {
            notify({ title: `${n.name} finished`, body: `Worker of ${nameOf(n.parent)}${n.where ? ` · ${n.where}` : ""}`, level: "success", timeout: 6000,
              ...(cur.has(n.parent) ? { action: { name: "agent.focus", args: { terminal: n.parent } } } : {}) });
          }
        } catch {}
      });
    }
    for (const [addr, n] of cur) {
      const was = this.lastLive.get(addr);
      if (!was || was.status === n.status) continue;
      if (n.status === "failed") notify({ title: `${n.name} reported an error`, body: n.where, level: "error", timeout: 12000, action: n.pane ? { name: "agent.focus", args: { terminal: addr } } : { name: "terminal.peek", args: { terminal: addr } } });
      else if (n.status === "blocked" && !n.pane) notify({ title: `${n.name} needs you`, body: `Worker of ${nameOf(n.parent)}`, level: "warning", timeout: 10000, action: { name: "terminal.peek", args: { terminal: addr } } });
    }
    this.lastLive = cur;
  },

  render(cx) {
    const t = theme();
    const { order } = agentModel();
    this.track(order);
    this.watch(order, cx);
    this.fitRepos();
    const work = currentWork();
    const c = counts(order);
    const space = spaces().find((s) => s.active);
    const git = (shared("cockpit.git") ?? {})[space?.id];
    const parked = terminals().filter((x) => x.state === "live" && x.labels?.["cockpit.tab"] && !x.labels?.["herdr.tab"]).length;
    const current = shared("layout") ?? "";
    const item = (iconName, text, color) => h_flex().gap(5).items_center().text_color(color ?? t.muted).child(svg(I(iconName)).size(12)).child(text);
    const count = (st, n, text) => h_flex().gap(5).items_center().child(div().size(6).rounded(3).bg(tone(t, st))).child(div().text_color(n ? t.muted : t.dim).child(`${n} ${text}`));
    const palette = keyHint(keys().filter((k) => k.section === "global"), "app.palette");
    return h_flex().size_full().px(12).gap(14).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.5).text_color(t.muted)
      .child(item(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(work), (el) => el.child(h_flex().id("st-repos").gap(6).items_center()
        .tooltip(work.repos.map((r) => `${r.repo}: ${dirtyOf(r) ? `${dirtyOf(r)} uncommitted` : "clean"}`).join("\n"))
        .children(work.repos.slice(0, 6).map((r) => repoDot(t, r))).child(`${work.repos.length} repositories`)
        .when(workDirty(work) > 0, (e) => e.child(div().text_color(t.blocked).child(`±${workDirty(work)} uncommitted`)))))
      .when(!work && Boolean(git), (el) => el.child(item("git-branch", `${git.repo} · ${git.branch ?? "detached"}${git.linked ? " (worktree)" : ""}`)))
      .when(!work && Boolean(git) && git.dirty > 0, (el) => el.child(div().text_color(t.blocked).child(`±${git.dirty} uncommitted`)))
      .child(div().w(1).h(12).bg(t.border))
      .child(count("working", c.working, "working"))
      .child(count("idle", c.idle + c.live, "idle"))
      .child(count("done", c.done, "done"))
      .when(c.blocked > 0, (el) => el.child(count("blocked", c.blocked, "need you")))
      .when(c.failed > 0, (el) => el.child(count("failed", c.failed, "failed")))
      .when(parked > 0, (el) => el.child(item("terminal", `${parked} collapsed console${parked === 1 ? "" : "s"}`, t.dim)))
      .child(div().flex_1())
      .child(div().id("st-layout").px(6).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip(`Layouts: ${layouts().join(", ")}. Click or Ctrl+Shift+L for the next; Ctrl+F1 cockpit, Ctrl+F2 Herdr.`)
        .on_click(() => run("layout.switch")).child(`Layout: ${current}`))
      .child(div().id("st-palette").px(6).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(() => run("app.palette")).child(palette ? `${palette}  commands` : "commands"));
  },
};
