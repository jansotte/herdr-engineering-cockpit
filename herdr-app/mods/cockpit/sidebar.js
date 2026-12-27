// Left sidebar parts: brand, repos (spaces and worktrees by repository), agents (lead/worker
// hierarchy), usage (Claude and Codex limits from their own local records).

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const {
  spaces, panes, theme, run, shared, setShared, openOverlay, setAgentOrder, focused, window,
  readTextFile, exec, home, checking, machines, layout,
} = herdr;
import {
  I, agentModel, counts, since, duration, badge, icon, chip, tone, gitInfo, place, iconButton,
  jumpAttention, showAgent, stop, RANK, find, pressure, providerOf, fmtTime, STALE_MS, openPart,
  currentWork, workOf, repoDot, repoTag, extraRepos,
} from "./lib.js";
import { buildWork, placeKey, isMulti } from "./core/multirepo.js";
import * as fs from "fs/promises";
import { assess, parseClaude, parseCodexLine } from "./core/usage.js";
import { taskView } from "./tasks.js";
import { openGuide } from "./guide.js";
import { openMenu } from "./ctxmenu.js";

// Dialogs of this mod (defined in lib.js; work.js imports it from here).
export { openPart };

// ---------------------------------------------------------------- brand

export const brand = {
  render() {
    const t = theme();
    // macOS draws its window buttons here (the layout's traffic_lights): leave them room.
    const lights = window()?.platform === "macos" && !window()?.fullscreen;
    return h_flex().size_full().pl(lights ? 76 : 14).pr(8).gap(2).items_center().bg(t.chrome)
      .when(!lights, (el) => el.child(div().size(8).rounded(2).bg(t.accent).mr(8)))
      .child(div().flex_1().truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(lights ? "Cockpit" : "Engineering Cockpit"))
      .child(iconButton(t, "b-launch", "plus", "Start an agent from a role (Ctrl+Shift+S)", () => openPart("launch", 820, 600)))
      .child(iconButton(t, "b-workflow", "layers", "Start a workflow (Ctrl+Shift+Q)", () => openPart("workflow", 780, 600)))
      .child(iconButton(t, "b-run", "terminal", "Run a script or dev server (Ctrl+Shift+R)", () => openPart("scripts", 640, 380)))
      .child(iconButton(t, "b-guide", "help", "Guide: how to use the cockpit (F1)", () => openGuide()))
      ;
  },
};

// ---------------------------------------------------------------- repos

const AT_ONCE = 4;
const EVERY = 20000;

export const repos = {
  init(cx) {
    this.git = {};      // place key -> info | null (not a repo)
    this.checked = {};  // place key -> ms
    this.queue = new Set();
    this.nested = {};   // place key -> repositories inside a plain folder
    this.busy = {};     // pane -> working, to refresh a repo when a turn ends
    this.folded = new Set();
    if (checking()) return;
    cx.timer.every(3000, (cx) => this.tick(cx));
    this.tick(cx);
  },

  tick(cx) {
    const now = Date.now();
    const ps = panes();
    const keys = new Map();
    for (const s of spaces()) keys.set(s.id, placeKey(s.machine, place(s, ps)));
    const tabSpace = new Map(spaces().flatMap((s) => s.tabs.map((tab) => [tab.id, s.id])));
    const busy = {};
    for (const p of ps) {
      if (!p.terminal) continue;
      busy[p.pane] = p.status === "working";
      // An agent's turn just ended: its edits or commit changed the repo.
      if (this.busy[p.pane] && !busy[p.pane] && keys.has(tabSpace.get(p.tab))) this.queue.add(keys.get(tabSpace.get(p.tab)));
    }
    // Agents work in folders no space shows (worktrees of workers, other repositories): read those too.
    const { order } = agentModel();
    for (const n of order) {
      if (!n.cwd) continue;
      busy[n.address] = n.status === "working";
      if (this.busy[n.address] && !busy[n.address]) this.queue.add(placeKey(n.machine, n.cwd));
    }
    this.busy = busy;
    const active = window()?.active;
    const works = this.places(order);
    for (const k of new Set([...keys.values(), ...[...works.values()].flat().map((p) => placeKey(p.on, p.cwd)), ...Object.values(this.nested).flat().map((d) => placeKey(null, d))])) {
      if (!JSON.parse(k)[1]) continue;
      if (!(k in this.git) || (active && now - (this.checked[k] ?? 0) > EVERY)) this.queue.add(k);
    }
    this.keys = keys;
    if (this.queue.size && !this.running) this.drain(cx);
  },

  drain(cx) {
    this.running = true;
    cx.spawn(async (cx) => {
      while (this.queue.size) {
        const list = [...this.queue];
        this.queue.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => {
          while (next < list.length) {
            const k = list[next++];
            const [on, cwd] = JSON.parse(k);
            this.checked[k] = Date.now();
            try { this.git[k] = await gitInfo(cwd, on); } catch { this.git[k] ??= null; }
            if (this.git[k] === null && !on) this.nested[k] = await this.inside(cwd); else delete this.nested[k];
          }
        }));
        cx.notify();
      }
      this.running = false;
    });
  },

  // The repositories in a plain folder an agent was started in (a parent folder of 2 to 6 of them).
  // More is a collection of projects, not one piece of work.
  async inside(cwd) {
    if (!cwd || placeKey(null, cwd).toLowerCase() === placeKey(null, home()).toLowerCase()) return [];
    try {
      const dirs = (await fs.readdir(cwd, { withFileTypes: true })).filter((d) => d.isDirectory()).slice(0, 60);
      const found = [];
      for (const d of dirs) if (await fs.exists(`${cwd}/${d.name}/.git`)) found.push(`${cwd}/${d.name}`);
      return found.length >= 2 && found.length <= 6 ? found : [];
    } catch { return []; }
  },

  // tab -> the folders its work touches: its agents (leads first), what ended workers of the same
  // task left, and repositories added by hand.
  places(order) {
    const dirs = shared("cockpit.taskDirs") ?? {};
    const out = new Map();
    for (const n of order) {
      if (!n.tab) continue;
      if (!out.has(n.tab)) out.set(n.tab, []);
      if (n.cwd) out.get(n.tab).push({ on: n.machine ?? null, cwd: n.cwd, agent: n.address });
    }
    for (const n of order) if (n.tab && n.depth === 0 && n.taskId && !n.machine) for (const cwd of dirs[n.taskId] ?? []) out.get(n.tab).push({ on: null, cwd });
    for (const s of spaces()) for (const x of s.tabs) for (const e of extraRepos(x.id)) (out.get(x.id) ?? out.set(x.id, []).get(x.id)).push(e);
    return out;
  },

  // Publish the tabs that touch several repositories, and each agent's repository.
  publishWork() {
    const tabs = {}, agents = {}, all = this.places(agentModel().order);
    // Until every folder is read (a start, a new worker) the last answer stands: no flicker.
    if ([...all.values()].flat().some((p) => p.cwd && !(placeKey(p.on, p.cwd) in this.git))) return;
    for (const [tab, places] of all) {
      const work = buildWork(places, this.git, this.nested);
      if (isMulti(work)) tabs[tab] = work;
      for (const r of work.repos) for (const c of r.checkouts) for (const a of c.agents) agents[a] = { key: r.key, repo: r.repo, branch: c.branch };
    }
    const json = JSON.stringify({ tabs, agents });
    if (json === this.publishedWork) return;
    this.publishedWork = json;
    if (json !== JSON.stringify(shared("cockpit.work") ?? {})) setShared("cockpit.work", { tabs, agents });
    // A picked repository that is no longer part of its tab's work is dropped (once everything is read).
    if (this.queue.size || this.running) { this.publishedWork = null; return; }
    const picks = shared("cockpit.pick") ?? {};
    const kept = Object.fromEntries(Object.entries(picks).filter(([tab, p]) => tabs[tab]?.repos.some((r) => r.checkouts.some((c) => c.cwd === p.cwd && (c.on ?? null) === (p.on ?? null)))));
    if (Object.keys(kept).length !== Object.keys(picks).length) setShared("cockpit.pick", kept);
  },

  // The block takes the height its rows need (30 header, 32 per repository, 28 per space), up to
  // 340 px, so the agents below get the rest instead of empty space.
  fit(groupCount, spaceRows, spaceCount) {
    const want = Math.max(96, Math.min(340, 30 + groupCount * 32 + spaceRows * 28 + 12 + (spaceCount ? 0 : 30)));
    const node = find(layout(), "repos");
    if (!node || node.hidden) return;
    const have = node.size?.px;
    if (have != null && Math.abs(have - want) < 6) return;
    if (this.fitted === want) return;
    this.fitted = want;
    run("layout.resize", { id: "repos", px: want });
  },

  // Publish each space's repo facts once they change: agents, overview and pane headers read them.
  publish(sp) {
    const out = {};
    for (const s of sp) {
      const g = this.git[this.keys?.get(s.id)];
      if (g) out[s.id] = { key: g.key, repo: g.repo, branch: g.branch ?? g.detached, dirty: g.dirty, ahead: g.ahead, behind: g.behind, linked: g.linked, top: g.top, mainTop: g.mainTop };
    }
    const json = JSON.stringify(out);
    if (json !== this.published) { this.published = json; if (json !== JSON.stringify(shared("cockpit.git") ?? {})) setShared("cockpit.git", out); }
  },

  render() {
    const t = theme();
    const sp = spaces();
    if (!this.keys) this.keys = new Map(sp.map((s) => [s.id, placeKey(s.machine, place(s))]));
    this.publish(sp);
    if (!checking()) this.publishWork();
    const work = currentWork();
    const remote = machines().some((m) => m.name);
    // Groups in space order: one per repository (worktrees included), plus folders outside git.
    const groups = [];
    const byKey = new Map();
    for (const s of sp) {
      const g = this.git[this.keys.get(s.id)];
      const key = g ? g.key : "other";
      if (!byKey.has(key)) { const gr = { key, g, members: [] }; byKey.set(key, gr); groups.push(gr); }
      byKey.get(key).members.push({ s, g });
    }
    const other = byKey.get("other");
    if (other) { groups.splice(groups.indexOf(other), 1); groups.push(other); }

    const spaceRow = ({ s, g }, nested) => {
      const branch = g ? g.branch ?? `(${g.detached})` : null;
      return h_flex().id(`sp-${s.id}`).h(28).flex_none().pl(nested ? 26 : 10).pr(8).gap(7).items_center().rounded(6)
        .when(s.active, (el) => el.bg(t.selected)).when(!s.active, (el) => el.hover((st) => st.bg(t.hover)))
        .cursor_pointer()
        .on_click(() => run("space.select", { id: s.id }))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "space", id: s.id }); })
        .child(nested ? svg(I("git-branch")).size(12).flex_none().text_color(t.dim) : div().size(6).flex_none().rounded(3).bg(s.status ? tone(t, s.status) : t.border))
        .child(v_flex().flex_1().min_w(0)
          .child(h_flex().gap(6).items_center()
            .child(div().min_w(30).flex_initial().truncate().text_size(12.5).text_color(s.active ? t.foreground : t.muted).child(s.name))
            .when(Boolean(s.machine) && remote, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(s.machine)))))
        .when(Boolean(branch), (el) => el.child(h_flex().flex_initial().min_w(0).max_w(110).gap(4).items_center()
          .child(div().truncate().text_size(11).text_color(t.dim).child(branch))))
        .when(g && g.ahead > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.done).child(`↑${g.ahead}`)))
        .when(g && g.behind > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`↓${g.behind}`)))
        .when(Boolean(g) && g.dirty != null, (el) => el.child(div().flex_none().min_w(18).text_right().text_size(10.5)
          .tooltip(g.dirty ? `${g.dirty} uncommitted change${g.dirty === 1 ? "" : "s"}` : "No uncommitted changes")
          .text_color(g.dirty ? t.blocked : t.dim).child(g.dirty ? `±${g.dirty}` : "✓")))
        .when(s.status === "blocked", (el) => el.child(badge(t, "blocked", true)));
    };

    const header = (gr) => {
      const open = !this.folded.has(gr.key);
      const dirty = gr.members.reduce((n, m) => n + (m.g?.dirty ?? 0), 0);
      const first = gr.members[0].s;
      return h_flex().id(`repo-${gr.key}`).h(26).mt(6).flex_none().px(10).gap(6).items_center().text_size(11).text_color(t.dim)
        .cursor_pointer().hover((st) => st.text_color(t.foreground))
        .on_click((_e, cx) => { open ? this.folded.add(gr.key) : this.folded.delete(gr.key); cx.notify(); })
        .when(Boolean(gr.g), (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "repo", key: gr.key }); }))
        .child(svg(I(open ? "chevron-down" : "chevron-right")).size(10).flex_none())
        .when(Boolean(work?.repos.some((r) => r.key === gr.key)), (el) => el.text_color(t.muted).child(repoDot(t, work.repos.find((r) => r.key === gr.key))))
        .child(div().flex_1().truncate().font_medium().child(gr.g ? gr.g.repo : "Other folders"))
        .when(!open && dirty > 0, (el) => el.child(div().text_color(t.blocked).child(`±${dirty}`)))
        .child(div().child(String(gr.members.length)))
        .when(Boolean(gr.g), (el) => el.child(div().id(`wt-${gr.key}`).px(4).rounded(4).hover((st) => st.bg(t.hover).text_color(t.foreground))
          .tooltip("New worktree in this repository").on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "worktree", kind: "dialog", width: 460, height: 280, props: { space: first.id, folder: gr.g.top, action: "new" } }); })
          .child(svg(I("plus")).size(11))));
    };

    const rows = [];
    for (const gr of groups) {
      rows.push(header(gr));
      if (this.folded.has(gr.key)) continue;
      // Main checkouts first, then worktrees nested under them.
      const mains = gr.members.filter((m) => !m.g?.linked), linked = gr.members.filter((m) => m.g?.linked);
      for (const m of mains) rows.push(spaceRow(m, false));
      for (const m of linked) rows.push(spaceRow(m, mains.length > 0));
    }
    this.fit(groups.length, rows.length - groups.length, sp.length);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(12.5)
      .child(h_flex().h(30).flex_none().pl(14).pr(8).items_center().justify_between()
        .child(div().text_size(11).font_medium().text_color(t.dim).child("REPOSITORIES"))
        .child(iconButton(t, "space-new", "plus", "New space (Ctrl+Shift+N)", () => run("space.new"))))
      .child(v_flex().id("repo-list").flex_1().min_h(0).px(6).pb(8).overflow_y_scrollbar().children(rows)
        .when(!sp.length, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim).child("No spaces yet. Ctrl+Shift+N makes one."))));
  },
};

// ---------------------------------------------------------------- agents

export const agentsPart = {
  init(cx) {
    this.folded = new Set();
    this.tasksBump = shared("cockpit.tasksBump");
    // Elapsed times are minutes: a quiet redraw twice a minute keeps them true.
    cx.timer.every(30000, (cx) => cx.notify());
    this.startTasks(cx);
  },

  render(cx) {
    const t = theme();
    const { order } = agentModel();
    const git = shared("cockpit.git") ?? {};
    const sinceMap = shared("cockpit.since") ?? {};
    const c = counts(order);
    const now = Date.now();
    const shownAgent = focused()?.agent;
    if (typeof setAgentOrder === "function") setAgentOrder(order.filter((n) => n.pane).map((n) => n.address));
    const warnAt = shared("cockpit.usageWarnAt") ?? 85;
    const limit = (n) => { const p = pressure(providerOf(n)); return p && p.pct >= warnAt ? p : null; };

    // Group roots by repository, keeping the space order.
    const groups = [], byKey = new Map();
    for (const n of order) {
      const root = n.depth === 0 ? n : null;
      if (!root) { groups.at(-1)?.nodes.push(n); continue; }
      const g = git[n.space];
      const key = g ? g.key : `space:${n.space}`;
      if (!byKey.has(key)) { const gr = { key, label: g ? g.repo : n.spaceName || "Agents", nodes: [] }; byKey.set(key, gr); groups.push(gr); }
      const gr = byKey.get(key);
      if (groups.at(-1) !== gr) { groups.splice(groups.indexOf(gr), 1); groups.push(gr); }
      gr.nodes.push(n);
    }

    const hiddenBy = (n) => {
      for (let p = n.parent; p; p = order.find((x) => x.address === p)?.parent) if (this.folded.has(p)) return true;
      return false;
    };

    const agentRow = (n) => {
      const attn = n.status === "blocked" || n.status === "failed";
      const at = since(n, sinceMap);
      const on = n.address === shownAgent || n.focused;
      const kids = n.children.length;
      const multiSpace = new Set(order.filter((x) => (git[x.space]?.key ?? x.space) === (git[n.space]?.key ?? n.space)).map((x) => x.space)).size > 1;
      // Second line: provider (when the name isn't it), the space where repos hold several, the agent's task.
      const sub = [n.name !== n.provider ? n.provider : "", multiSpace && n.depth === 0 ? n.spaceName : "", n.task || (n.depth === 0 && !multiSpace ? n.where : "")].filter(Boolean).join(" · ");
      return h_flex().id(`ag-${n.address}`).flex_none().pl(8 + n.depth * 14).pr(8).py(5).gap(8).rounded(6)
        .when(on, (el) => el.bg(t.selected))
        .when(attn && !on, (el) => el.bg(tone(t, n.status) + "14"))
        .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .cursor_pointer()
        .tooltip(`${n.provider} · ${n.address}${n.where ? ` · ${n.where}` : ""}`)
        .on_click(() => showAgent(n))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu({ kind: "agent", address: n.address }); })
        .when(n.depth > 0, (el) => el.child(svg(I("worker")).size(11).flex_none().self_start().mt(3).text_color(t.dim)))
        .child(div().self_start().mt(1).child(icon(n.program, 15, t.muted)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_initial().min_w(0).truncate().text_size(12.5).text_color(n.status === "idle" && !on ? t.muted : t.foreground).child(n.name))
            .when(Boolean(n.role), (el) => el.child(chip(t, n.role, n.role === "lead" ? t.accent : t.muted)))
            .when(Boolean(repoTag(t, n)), (el) => el.child(repoTag(t, n)))
            .when(Boolean(limit(n)), (el) => { const p = limit(n); return el.child(div().id(`lim-${n.address}`).flex_none().px(4).h(16).rounded(4).flex().items_center()
              .bg((p.pct >= 95 ? t.ansi1 : t.blocked) + "22").text_size(10).text_color(p.pct >= 95 ? t.ansi1 : t.blocked)
              .tooltip(`${n.provider} ${p.label} limit ${Math.round(p.pct)}% used${p.resetsText ? `, resets ${p.resetsText}` : ""}${p.stale ? " (reading is stale)" : ""}`)
              .child(`${Math.round(p.pct)}%`)); })
            .child(div().flex_1())
            .when(kids > 0, (el) => el.child(div().id(`fold-${n.address}`).flex_none().px(3).rounded(3).text_size(10.5).text_color(t.dim)
              .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
              .tooltip(this.folded.has(n.address) ? "Show workers" : "Hide workers")
              .on_click((_e, cx) => { cx.stop_propagation(); this.folded.has(n.address) ? this.folded.delete(n.address) : this.folded.add(n.address); cx.notify(); })
              .child(`${this.folded.has(n.address) ? "▸" : "▾"}${kids}`)))
            .when(at != null, (el) => el.child(div().flex_none().text_size(10.5).text_color(n.status === "working" ? t.working : t.dim).child(duration(now - at))))
            .child(badge(t, n.status, true)))
          .when(Boolean(sub), (el) => el.child(div().truncate().text_size(11).text_color(attn ? tone(t, n.status) : t.dim).child(sub))));
    };

    const rows = [];
    for (const gr of groups) {
      const first = gr.nodes[0];
      rows.push(h_flex().id(`ag-group-${gr.key}`).h(24).mt(6).flex_none().px(10).gap(6).items_center().text_size(11).text_color(t.dim)
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openMenu(gr.key.startsWith("space:") ? { kind: "space", id: first.space } : { kind: "repo", key: gr.key }); })
        .child(svg(I("git-branch")).size(11).flex_none())
        .child(div().flex_1().truncate().font_medium().child(gr.label))
        .child(div().child(String(gr.nodes.length))));
      for (const n of gr.nodes) if (!hiddenBy(n)) rows.push(agentRow(n));
    }

    const stat = (st, n, label) => h_flex().gap(5).items_center()
      .child(div().size(6).rounded(3).bg(tone(t, st)))
      .child(div().text_color(n ? t.muted : t.dim).child(`${n} ${label}`));
    const attention = c.blocked + c.failed;
    const mode = this.mode ?? "agents";
    const tab = (id, label) => div().id(`ag-mode-${id}`).px(6).h(20).flex().items_center().rounded(4).text_size(11).font_medium().cursor_pointer()
      .text_color(mode === id ? t.foreground : t.dim).when(mode === id, (el) => el.bg(t.selected)).hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.mode = id; if (id === "tasks") this.reloadTasks?.(cx); cx.notify(); }).child(label);
    const bump = shared("cockpit.tasksBump");
    if (bump && bump !== this.tasksBump) { this.tasksBump = bump; this.reloadTasks?.(cx); }
    const openTasks = (this.cliTasks ?? []).filter((x) => x.active).length;
    const awaitingGates = (this.cliTasks ?? []).some((x) => x.active && (x.gates ?? []).some((g) => g.state === "awaiting"));
    return v_flex().size_full().min_h(0).bg(t.chrome).border_t(1).border_color(t.border).text_size(12.5)
      .child(h_flex().h(30).flex_none().pl(10).pr(8).gap(2).items_center()
        .child(tab("agents", "AGENTS"))
        .child(tab("tasks", openTasks ? `TASKS ${openTasks}` : "TASKS"))
        .when(awaitingGates, (el) => el.child(div().size(6).rounded(3).bg(t.blocked).tooltip("A task is waiting for your approval")))
        .child(div().flex_1())
        .child(iconButton(t, "ag-launch", "plus", "Start an agent from a role (Ctrl+Shift+S)", () => openPart("launch", 820, 600)))
        .child(iconButton(t, "ag-help", "help", mode === "tasks" ? "Guide: tasks and approvals" : "Guide: agents and workers", () => openGuide(mode === "tasks" ? "tasks-and-approvals" : "agents-and-workers")))
        .child(iconButton(t, "ag-overview", "list", "Overview across repositories (Ctrl+Shift+A)", () => run("mod.open", { name: "cockpit" }))))
      .child(h_flex().flex_none().px(14).pb(6).gap(10).text_size(11)
        .child(stat("working", c.working, "working"))
        .child(stat("idle", c.idle + c.live, "idle"))
        .child(stat("done", c.done, "done")))
      .when(attention > 0, (el) => el.child(h_flex().id("ag-attention").mx(8).mb(4).h(28).flex_none().px(8).gap(8).items_center().rounded(6)
        .bg(t.blocked + "1c").border_1().border_color(t.blocked + "55").text_size(12).text_color(t.blocked).cursor_pointer()
        .hover((s) => s.bg(t.blocked + "2a"))
        .on_click(() => jumpAttention())
        .child(svg(I("alert")).size(13).flex_none())
        .child(div().flex_1().child(`${attention} need${attention === 1 ? "s" : ""} you${c.failed ? ` · ${c.failed} failed` : ""}`))
        .child(div().text_size(10.5).text_color(t.blocked).child("Jump  Ctrl+Shift+H"))))
      .when(mode === "agents", (el) => el.child(v_flex().id("ag-list").flex_1().min_h(0).px(6).pb(8).overflow_y_scrollbar().children(rows)
        .when(!order.length, (el) => el.child(div().px(10).py(6).text_size(12).text_color(t.dim)
          .child("No agents yet. Ctrl+Shift+S starts one from a role; agents appear here when they report their status.")))))
      .when(mode === "tasks", (el) => el.child(this.taskList(t, order)));
  },

  // TASKS: see tasks.js (task records from the cockpit command).
  ...taskView,
};

// ---------------------------------------------------------------- usage

// Claude Code keeps the last /usage answer in ~/.claude.json (cachedUsageUtilization);
// Codex writes rate_limits into each session's rollout. Both are shown with their age,
// and a window that has reset since is shown as reset, never as its old number.
const CODEX_PS = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$d = if ($env:CODEX_HOME) { Join-Path $env:CODEX_HOME 'sessions' } else { Join-Path $HOME '.codex\\sessions' }",
  "$fs = Get-ChildItem -LiteralPath $d -Recurse -File -Filter 'rollout-*.jsonl' | Sort-Object LastWriteTime -Descending | Select-Object -First 6",
  "foreach ($f in $fs) { $m = Select-String -LiteralPath $f.FullName -Pattern '\"rate_limits\":\\{' | Select-Object -Last 1; if ($m) { $m.Line; break } }",
].join("; ");
const CODEX_SH = "d=\"${CODEX_HOME:-$HOME/.codex}/sessions\"; for f in $(ls -t $(find \"$d\" -name 'rollout-*.jsonl' 2>/dev/null) 2>/dev/null | head -6); do l=$(grep '\"rate_limits\":{' \"$f\" | tail -1); if [ -n \"$l\" ]; then printf '%s\\n' \"$l\"; break; fi; done";

const windowLabel = (min) => (min === 300 ? "5h" : min === 10080 ? "7d" : min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`);

export const usage = {
  init(cx) {
    this.claude = null; this.codex = null;
    if (checking()) return;
    this.load(cx);
    cx.timer.every(90000, (cx) => this.load(cx));
  },

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        // Parsing is shared with the cockpit CLI (core/usage.js).
        const text = await readTextFile(`${home()}/.claude.json`);
        this.claude = text ? parseClaude(text) : null;
      } catch { /* the file is being rewritten by Claude Code: keep the last reading */ }
      try {
        const win = window()?.platform === "windows";
        const r = await exec(win ? "powershell" : "sh", win ? ["-NoProfile", "-NonInteractive", "-Command", CODEX_PS] : ["-c", CODEX_SH], { timeout: 20000 });
        const line = r.stdout.trim().split(/\r?\n/).pop();
        this.codex = line ? parseCodexLine(line) : null;
      } catch { /* no Codex sessions here */ }
      cx.notify();
    });
  },

  // Readings other parts use (launcher suggestions, agent rows near a limit).
  publish() {
    const out = {};
    if (this.claude) out.claude = this.claude;
    if (this.codex) out.codex = this.codex;
    const json = JSON.stringify(out);
    if (json !== JSON.stringify(shared("cockpit.usage") ?? {})) setShared("cockpit.usage", out);
  },

  render() {
    const t = theme();
    const now = Date.now();
    if (!checking()) this.publish();
    const provider = (name, data) => {
      const age = now - data.at;
      const stale = age > STALE_MS;
      const live = data.windows.filter((w) => !(w.resets && w.resets < now));
      const top = live.reduce((a, b) => (!a || b.pct > a.pct ? b : a), null);
      const left = top ? Math.max(0, 100 - top.pct) : null;
      const detail = [
        top ? (() => { const w = assess(data, now, { staleMs: STALE_MS })?.windows.find((x) => x.label === top.label); const lo = Math.max(0, 100 - (w?.high ?? top.pct)); return lo < left - 0.5 ? `${Math.round(lo)}–${Math.round(left)}% of ${top.label} left` : `${Math.round(left)}% of ${top.label} left`; })() : "windows reset since the reading",
        top?.resets ? `resets ${fmtTime(top.resets, now)}` : "",
        `read ${duration(age)} ago`,
      ].filter(Boolean).join(" · ");
      return v_flex().gap(2).when(stale, (el) => el.opacity(0.55))
        .child(h_flex().gap(6).items_center().text_size(11)
          .child(div().w(42).flex_none().text_color(t.muted).child(name))
          .children(data.windows.map((w0) => {
            // Shared with routing: a stale reading is shown as a range up to its pessimistic bound.
            const w = assess(data, now, { staleMs: STALE_MS })?.windows.find((x) => x.label === w0.label) ?? { ...w0, low: w0.pct, high: w0.pct };
            const reset = w.reset;
            const range = !reset && w.high != null && w.high > w.pct + 0.5 ? `${Math.round(w.pct)}–${Math.round(w.high)}%` : `${Math.round(w.pct)}%`;
            const c = w.pct >= 95 ? t.ansi1 : w.pct >= 80 ? t.blocked : t.muted;
            return h_flex().id(`u-${name}-${w.label}`).flex_1().min_w(0).gap(4).items_center()
              .tooltip(reset ? `${name} ${w.label}: reset at ${new Date(w.resets).toLocaleString()}; usage since then is unknown`
                : `${name} ${w.label}: ${w.pct}% used when read ${duration(age)} ago${range.includes("–") ? `; now possibly up to ${Math.round(w.high)}% (stale reading)` : ""} · resets ${new Date(w.resets).toLocaleString()}`)
              .child(div().flex_none().text_color(t.dim).child(w.label))
              .child(div().flex_1().h(4).rounded(2).bg(t.raised)
                .when(!reset, (el) => el.child(div().h_full().rounded(2).w(`${Math.max(2, Math.min(100, w.pct))}%`).bg(c))))
              .child(div().flex_none().text_color(reset ? t.dim : c).child(reset ? "reset" : range));
          }))
          .when(stale, (el) => el.child(div().flex_none().px(4).h(14).rounded(3).border_1().border_color(t.border).text_size(9.5).text_color(t.dim).flex().items_center().child("stale"))))
        .child(div().pl(48).truncate().text_size(10).text_color(t.dim).child(detail));
    };
    const any = this.claude?.windows.length || this.codex?.windows.length;
    return v_flex().size_full().bg(t.chrome).border_t(1).border_color(t.border).px(14).py(7).gap(5)
      .child(h_flex().items_center().child(div().flex_1().text_size(11).font_medium().text_color(t.dim).child("USAGE LIMITS"))
        .child(div().id("u-help").text_size(9.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => openGuide("providers-routing-and-usage-limits")).tooltip("From Claude Code's own /usage cache (~/.claude.json) and Codex session logs (~/.codex/sessions). Nothing is fetched. Faded = older than 30 minutes.").child("local records")))
      .when(Boolean(this.claude?.windows.length), (el) => el.child(provider("Claude", this.claude)))
      .when(Boolean(this.codex?.windows.length), (el) => el.child(provider("Codex", this.codex)))
      .when(!any, (el) => el.child(div().text_size(11).text_color(t.dim).child("No local usage records yet. Run /usage in Claude Code, or a Codex session.")));
  },
};
