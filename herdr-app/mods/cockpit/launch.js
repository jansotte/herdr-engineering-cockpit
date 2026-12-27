// Launch dialogs: agent roles (Ctrl+Shift+S) and repository scripts / dev servers (Ctrl+Shift+R).
// Roles, permissions and routing are not defined here: the dialog asks the `cockpit` command
// (bin/cockpit.mjs, shared with lead agents) to describe, route and run. One code path for both.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex, InputState, Input } = base;
import * as herdr from "herdr";
const { theme, props, closeOverlay, readTextFile, appHome, home, exec, hc, notify, spaces, focused, checking, window } = herdr;
import { I, agentModel, here, hereOr, gitInfo, localId, chip, stop, folder } from "./lib.js";
import { openGuide } from "./guide.js";

const close = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
// The number row: digits, or what it types unshifted on AZERTY (Belgian and French) keyboards.
const AZERTY = { "&": 1, "é": 2, "\"": 3, "'": 4, "(": 5, "§": 6, "-": 6, "è": 7, "!": 8, "_": 8, "ç": 9 };
export const rowNumber = (k) => (/^[1-9]$/.test(k ?? "") ? Number(k) : AZERTY[k] ?? null);
const slug = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
const shellArgv = (cmd) => (window()?.platform === "windows" ? ["powershell.exe", "-NoLogo", "-NoExit", "-Command", cmd] : ["sh", "-c", `${cmd}; exec "\${SHELL:-sh}" -i`]);

// The cockpit command, with JSON in and out. Errors come back as { error }.
export async function cockpit(args, timeout = 60000) {
  const r = await exec("node", [`${appHome()}/mods/cockpit/bin/cockpit.mjs`, ...args, "--json"], { timeout });
  let d = null;
  try { d = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch {}
  if (!d) throw new Error((r.stderr || r.stdout || `cockpit exit ${r.code}`).trim().slice(0, 400));
  if (d.error) throw new Error(d.error);
  return d;
}

// ---------------------------------------------------------------- agent launcher

export const launch = {
  init(cx) {
    this.desc = null; this.error = null; this.sel = 0; this.decision = null;
    this.ctx = hereOr(props());
    const { order } = agentModel();
    const f = focused();
    // Opened from an agent's right-click menu: that agent is the lead.
    const asked = props()?.lead;
    this.lead = (asked ? order.find((n) => n.address === asked) : null)
      ?? order.find((n) => n.address === (f?.agent ?? f?.terminal)) ?? order.find((n) => n.focused && n.depth === 0) ?? null;
    this.git = undefined;
    this.handle = cx.focus_handle();
    this.task = InputState.new({ placeholder: "Task (Enter launches; empty uses the role's default task)" });
    this.task.on("submit", (_e, cx) => cx.spawn(async (cx) => this.go(cx)));
    // A single digit typed into the empty field picks that role instead.
    this.task.on("change", (_e, cx) => {
      const n = rowNumber(this.task.value());
      if (this.desc && n && n <= this.desc.roles.length) { this.task.set_value(""); this.pick(n - 1, cx); }
    });
    this.task.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.task.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.instr = InputState.new({ placeholder: "Instructions for the custom agent" });
    this.model = InputState.new({ placeholder: "model (empty: the tool's default)" });
    this.branch = InputState.new({ placeholder: "branch for the worktree" });
    this.task.focus();
    cx.timer.after(600, () => this.task.focus());
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.desc = await cockpit(["describe"]); this.pick(0, cx); } catch (e) { this.error = `cockpit describe: ${e.message ?? e}`; }
      cx.notify();
      try { this.git = this.ctx.cwd ? await gitInfo(this.ctx.cwd, this.ctx.on) : null; } catch { this.git = null; }
      cx.notify();
    });
  },

  role() { return this.desc?.roles[this.sel]; },

  pick(i, cx) {
    const r = this.desc.roles[i];
    if (!r) return;
    this.sel = i; this.override = null; this.error = null;
    this.access = r.access; this.worktree = r.worktree; this.policy = r.policy;
    this.placement = r.placement === "worker" && !this.lead ? "tab" : r.placement;
    this.notifyLead = true;
    this.branch.set_value(`${slug(r.role) || "agent"}/${stamp()}`);
    this.instr.set_value(r.instructions ?? "");
    this.reroute(cx);
  },

  // The provider decision comes from `cockpit route`, the same rule lead agents get.
  reroute(cx) {
    const r = this.role();
    if (!r || checking()) return;
    const args = ["route", r.id, "--access", this.access, "--policy", this.policy];
    if (this.override) args.push("--provider", this.override);
    // The lead's live workers tell `cockpit route` who implemented (for Independent).
    if (this.placement === "worker" && this.lead) args.push("--parent", this.lead.address);
    const ask = (this.asked = (this.asked ?? 0) + 1);
    cx.spawn(async (cx) => {
      try {
        const d = await cockpit(args);
        if (ask !== this.asked) return;
        this.decision = d;
        this.provider = d.provider;
        this.model.set_value(d.model ?? "");
      } catch (e) { if (ask === this.asked) { this.decision = null; this.provider = null; this.error = String(e.message ?? e); } }
      cx.notify();
    });
  },

  async go(cx) {
    const r = this.role();
    if (!r || this.busy) return;
    if (!this.provider) { this.error = "No eligible provider for this role and access."; cx.notify(); return; }
    const ctx = this.ctx;
    if (!ctx.cwd) { this.error = "No folder: focus a pane in a space first."; cx.notify(); return; }
    if (this.placement === "worker" && !this.lead) { this.error = "No lead agent is focused: choose New tab or New space."; cx.notify(); return; }
    if (ctx.on) { this.error = "Agents on other machines aren't supported by the launcher yet."; cx.notify(); return; }
    this.busy = true; this.error = null; cx.notify();
    try {
      const task = this.task.value().trim();
      const args = ["run", r.id, "--cwd", ctx.cwd, "--provider", this.provider, "--access", this.access, "--worktree", this.worktree, "--placement", this.placement, "--policy", this.policy];
      const model = this.model.value().trim();
      if (model) args.push("--model", model);
      if (task) args.push("--task", task);
      if (this.worktree === "isolated") args.push("--branch", this.branch.value().trim());
      if (r.id === "custom") args.push("--instructions", this.instr.value());
      if (this.placement === "worker") { args.push("--parent", this.lead.address, "--parent-name", this.lead.name); if (!this.notifyLead) args.push("--no-notify"); }
      else if (this.placement === "tab" && ctx.space) args.push("--space", localId(ctx.space.id));
      // `cockpit run` records the agent in a task: the lead's task for its workers, else a new one.
      const res = await cockpit(args, 90000);
      notify({ title: `Started ${r.label}`, body: `${res.name} · ${this.desc.providers[res.provider]?.name ?? res.provider}${res.model ? ` ${res.model}` : ""}${res.branch ? ` · ${res.branch}` : ""} · task ${res.task}${res.lock ? " · holds the write lock" : ""}`, level: "success", timeout: 4000,
        action: this.placement === "worker" ? { name: "terminal.peek", args: { terminal: res.address } } : { name: "agent.focus", args: { terminal: res.address } } });
      close();
    } catch (e) {
      this.error = String(e.message ?? e);
    } finally { this.busy = false; cx.notify(); }
  },

  render() {
    const t = theme();
    const desc = this.desc;
    if (!desc) return v_flex().size_full().p(16).bg(t.popover).text_size(12.5).text_color(this.error ? t.ansi1 : t.dim).child(this.error ?? "Loading roles…");
    const r = this.role();
    const seg = (id, label, on, action, disabled = false, tip = "") => div().id(id).h(24).px(9).flex().items_center().rounded(5).text_size(12)
      .bg(on ? t.selected : t.popover).border_1().border_color(on ? t.input : t.border).text_color(disabled ? t.dim : on ? t.foreground : t.muted)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { action(cx); cx.notify(); }))
      .child(label);
    const row = (label, ...kids) => h_flex().gap(6).items_center().child(div().w(84).flex_none().text_size(11.5).text_color(t.dim).child(label)).children(kids);
    const field = (state, w) => div().h(26).w(w).px(8).flex().items_center().rounded(5).border_1().border_color(t.border).bg(t.background)
      .on_mouse_down("left", stop).child(Input.new(state).w_full().text_size(12).text_color(t.foreground));
    const eligible = r.eligible[this.access] ?? [];
    const cand = (p) => this.decision?.candidates?.find((c) => c.provider === p);
    const list = v_flex().w(250).flex_none().h_full().p(8).gap(2).border_r(1).border_color(t.border)
      .children(desc.roles.map((x, i) => h_flex().id(`tpl-${x.id}`).h(40).px(8).gap(8).items_center().rounded(6).cursor_pointer()
        .bg(i === this.sel ? t.selected : t.popover).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.pick(i, cx); cx.notify(); })
        .child(div().w(14).flex_none().text_size(11).text_color(t.dim).child(String(i + 1)))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(12.5).text_color(t.foreground).child(x.label))
          .child(div().truncate().text_size(10.5).text_color(t.dim).child(`${x.policy} · ${x.access}${x.worktree === "isolated" ? " · worktree" : ""}`)))));
    const g = this.git;
    const where = g ? `${g.repo} · ${g.branch ?? g.detached}${g.linked ? " (worktree)" : ""}` : g === null ? folder(this.ctx.cwd, home()) || "no folder" : "reading git…";
    const acc = this.provider ? desc.providers[this.provider]?.access?.[this.access] : null;
    const form = v_flex().flex_1().min_w(0).h_full().p(14).gap(9)
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child(r.label))
        .child(chip(t, r.role, t.accent))
        .child(chip(t, `default policy ${r.policy}`, t.muted))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(where)))
      .child(row("Provider", ...Object.keys(desc.providers).map((p) => seg(`pv-${p}`, desc.providers[p].name, this.provider === p,
        (cx) => { this.override = p; this.reroute(cx); }, !eligible.includes(p),
        eligible.includes(p) ? (cand(p)?.notes?.join("; ") || "eligible") : `Not eligible: ${cand(p)?.why?.join("; ") ?? "role or access"}`)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.override ? "chosen by hand (override)" : this.decision ? `chosen by ${this.decision.policy}` : "routing…")))
      .child(row("Routing", ...["Preferred", "Balanced", "Independent", "Manual"].map((p) => seg(`po-${p}`, p, this.policy === p, (cx) => { this.policy = p; this.override = null; this.reroute(cx); }, false,
        { Preferred: "The role's provider unless it is near a limit", Balanced: "Best score: suitability against short-term and weekly usage", Independent: "Not the provider that implemented the work under review", Manual: "No automatic choice" }[p]))))
      .when(Boolean(this.decision), (el) => el.child(v_flex().px(8).py(5).gap(1).rounded(5).bg(t.raised)
        .children(this.decision.reasons.slice(0, 3).map((x) => div().text_size(11).text_color(t.muted).child(`· ${x}`)))
        .children(this.decision.candidates.map((c) => div().truncate().text_size(10.5).text_color(c.eligible ? t.dim : t.ansi1 + "cc")
          .child(`${desc.providers[c.provider]?.name ?? c.provider}: ${c.eligible ? `eligible, score ${c.score?.toFixed(2)}${c.notes?.length ? ` · ${c.notes.join(" · ")}` : ""}` : `not eligible: ${c.why.join("; ")}`}`)))))
      .child(row("Model", field(this.model, 220)))
      .child(row("Access", seg("ac-ro", "Read-only", this.access === "read-only", (cx) => { this.access = "read-only"; this.reroute(cx); }),
        seg("ac-ed", "Can edit", this.access === "edit", (cx) => { this.access = "edit"; this.reroute(cx); }),
        seg("ac-df", "Tool default", this.access === "default", (cx) => { this.access = "default"; this.reroute(cx); })))
      .when(Boolean(acc), (el) => el.child(row("", div().flex_1().min_w(0).text_size(10.5).text_color(t.dim).child(`${acc.enforcement === "os-sandbox" ? "Enforced by the OS sandbox" : acc.enforcement === "tool-permissions" ? "Enforced by the tool's permission rules (not an OS sandbox)" : "Not restricted beyond your tool settings"}: ${acc.enforced}`))))
      .child(row("Worktree", seg("wt-sh", "Shared folder", this.worktree === "shared", () => { this.worktree = "shared"; }),
        seg("wt-is", "Isolated worktree", this.worktree === "isolated", () => { this.worktree = "isolated"; }, g === null, g === null ? "Not a git repository" : "A new branch and checkout of its own"))
        .when(this.worktree === "isolated", (el) => el.child(field(this.branch, 200))))
      .child(row("Place", seg("pl-w", this.lead ? `Worker of ${this.lead.name}` : "Worker (focus a lead first)", this.placement === "worker", (cx) => { this.placement = "worker"; this.reroute(cx); }, !this.lead, "No pane: shows under its lead; peek or open it from the workers bar"),
        seg("pl-t", "New tab", this.placement === "tab", (cx) => { this.placement = "tab"; this.reroute(cx); }),
        seg("pl-s", "New space", this.placement === "space", (cx) => { this.placement = "space"; this.reroute(cx); })))
      .when(this.placement === "worker" && Boolean(this.lead), (el) => el.child(row("Lead",
        seg("nt", this.notifyLead ? "✓ hc tells the lead when it finishes or blocks" : "Don't notify the lead", this.notifyLead, () => { this.notifyLead = !this.notifyLead; }))))
      .when(r.id === "custom", (el) => el.child(row("Instructions", field(this.instr, 420))))
      .child(row("Task", field(this.task, 420)))
      .when(r.id !== "custom", (el) => el.child(div().max_h(40).overflow_hidden().text_size(11).text_color(t.dim).child(r.instructions)))
      .child(div().flex_1())
      .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(10.5).text_color(t.dim).child(`Runs: cockpit run ${r.id} --provider ${this.provider ?? "?"} --access ${this.access} … (same as lead agents)`))
        .child(div().id("launch-go").h(30).px(14).flex().items_center().rounded(6).bg(this.busy || !this.provider ? t.raised : t.solid).text_color(this.busy || !this.provider ? t.dim : t.solid_foreground).text_size(12.5)
          .cursor_pointer().on_click((_e, cx) => cx.spawn(async (cx) => this.go(cx))).child(this.busy ? "Starting…" : "Launch  ⏎")));
    return v_flex().id("launcher").size_full().bg(t.popover).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (this.typing) return;
        const n = rowNumber(e.key);
        if (n && n <= desc.roles.length) { this.pick(n - 1, cx); cx.notify(); }
      })
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(13.5).font_semibold().child("Start an agent"))
        .child(div().text_size(11).text_color(t.dim).child("Type 1–7 in the empty task field to pick a role · Enter launches · Esc closes · roles: mods/cockpit/roles/*.md"))
        .child(div().flex_1())
        .child(div().id("launch-help").px(6).h(22).flex().items_center().rounded(5).text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Guide: starting agents, routing, permissions").on_click(() => { close(); openGuide("starting-agents"); }).child("? Guide"))
        .child(div().id("launch-close").size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim).hover((s) => s.bg(t.hover)).on_click(() => close()).child(svg(I("x")).size(14))))
      .child(h_flex().flex_1().min_h(0).items_start().child(list).child(form));
  },
};

// ---------------------------------------------------------------- scripts / dev servers

async function loadCommands() {
  try { return JSON.parse((await readTextFile(`${appHome()}/mods/cockpit/commands.json`)) ?? "{}").commands ?? []; } catch { return []; }
}

export const scripts = {
  init(cx) {
    this.ctx = here(); this.items = null; this.error = null; this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(600, () => this.handle.focus());
    try { this.mode = localStorage.getItem("mode") ?? "visible"; } catch { this.mode = "visible"; }
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { await this.scan(); } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  },

  async scan() {
    const { cwd, on } = this.ctx;
    if (!cwd) throw new Error("No folder: focus a pane in a space first.");
    let root = cwd;
    try { const g = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: on ?? undefined, timeout: 10000 }); if (g.code === 0 && g.stdout.trim()) root = g.stdout.trim(); } catch {}
    this.root = root;
    const exists = async (f) => (await readTextFile(`${root}/${f}`, { on: on ?? undefined }).catch(() => "")) !== null;
    const items = [];
    const pkgText = await readTextFile(`${root}/package.json`, { on: on ?? undefined }).catch(() => null);
    if (pkgText) {
      const pkg = JSON.parse(pkgText);
      const pm = (await exists("pnpm-lock.yaml")) ? "pnpm" : (await exists("yarn.lock")) ? "yarn" : (await exists("bun.lockb")) || (await exists("bun.lock")) ? "bun" : "npm";
      const order = ["dev", "start", "serve", "watch", "test", "lint", "build"];
      const names = Object.keys(pkg.scripts ?? {}).sort((a, b) => ((order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)) || a.localeCompare(b));
      for (const s of names) items.push({ label: `${pm} run ${s}`, cmd: pm === "npm" && s === "test" ? "npm test" : `${pm} run ${s}`, detail: pkg.scripts[s] });
    }
    for (const c of await loadCommands()) {
      let ok = !c.when?.length;
      for (const f of c.when ?? []) if (!ok && (await exists(f))) ok = true;
      if (ok) items.push({ label: c.label, cmd: c.cmd, detail: c.cmd });
    }
    this.items = items;
  },

  async start(it, cx) {
    const space = spaces().find((s) => s.active), tab = space?.tabs.find((x) => x.active);
    if (!space || !tab) { this.error = "No tab is shown."; cx.notify(); return; }
    const on = this.ctx.on ?? null;
    const visible = this.mode === "visible";
    const args = ["run", "--bg", "--json", "--keep", "--no-parent", "--cwd", this.root, "--label", `cockpit.title=${it.label}`, "--label", "cockpit.kind=script"];
    if (on) args.push("--on", on);
    // Not marked open: once the script ends and its shell idles, auto-compact may fold it away.
    if (visible) args.push("--label", `herdr.space=${localId(space.id)}`, "--label", `herdr.tab=${localId(tab.id)}`);
    else args.push("--label", `cockpit.space=${localId(space.id)}`, "--label", `cockpit.tab=${localId(tab.id)}`);
    const r = await hc([...args, "--", ...shellArgv(it.cmd)]);
    let d = null;
    try { d = JSON.parse(r.stdout); } catch {}
    if (r.code !== 0 || !d?.address) { this.error = (r.stderr || r.stdout || "hc failed").trim().slice(0, 300); cx.notify(); return; }
    notify({ title: `Started ${it.label}`, body: visible ? "In a console of this tab" : "Collapsed: expand it from the workers bar", level: "success", timeout: 3000 });
    close();
  },

  render() {
    const t = theme();
    const items = this.items ?? [];
    const seg = (id, label, on, action) => div().id(id).h(24).px(9).flex().items_center().rounded(5).text_size(12).cursor_pointer()
      .bg(on ? t.selected : t.popover).border_1().border_color(on ? t.input : t.border).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { action(); try { localStorage.setItem("mode", this.mode); } catch {} cx.notify(); }).child(label);
    return v_flex().id("scripts").size_full().bg(t.popover).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => {
        const n = rowNumber(e.key);
        if (n && n <= Math.min(9, items.length)) cx.spawn(async (cx) => this.start(items[n - 1], cx));
        else if (e.key === "tab") { this.mode = this.mode === "visible" ? "collapsed" : "visible"; cx.notify(); }
      })
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(13.5).font_semibold().child("Run in this repository"))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.root ? folder(this.root, home()) : ""))
        .child(seg("m-vis", "Visible console", this.mode === "visible", () => { this.mode = "visible"; }))
        .child(seg("m-col", "Collapsed", this.mode === "collapsed", () => { this.mode = "collapsed"; })))
      .child(v_flex().id("scripts-list").flex_1().min_h(0).p(6).gap(1).overflow_y_scrollbar()
        .children(items.map((it, i) => h_flex().id(`sc-${i}`).h(34).flex_none().px(10).gap(10).items_center().rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => cx.spawn(async (cx) => this.start(it, cx)))
          .child(div().w(14).flex_none().text_size(11).text_color(t.dim).child(i < 9 ? String(i + 1) : ""))
          .child(svg(I("terminal")).size(13).flex_none().text_color(t.muted))
          .child(div().flex_none().text_size(12.5).child(it.label))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(it.detail ?? ""))))
        .when(this.items !== null && !items.length && !this.error, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("No package.json scripts or matching commands here. Add commands in mods/cockpit/commands.json."))))
      .when(Boolean(this.error), (el) => el.child(div().px(14).pb(6).text_size(11.5).text_color(t.ansi1).child(this.error)))
      .child(div().h(26).flex_none().px(14).flex().items_center().border_t(1).border_color(t.border).text_size(10.5).text_color(t.dim)
        .child("1–9 runs · Tab switches visible / collapsed · consoles keep crash recovery · Esc closes"));
  },
};
