// Global agent overview: every agent and worker across spaces and repositories, in a table.
// Opened as a dialog (mod.open cockpit, Ctrl+Shift+A). Click a row to go there.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const { theme, shared, props, closeOverlay, run, keys } = herdr;
import { I, agentModel, counts, since, duration, badge, icon, chip, tone, showAgent, repoTag, LABEL, RANK } from "./lib.js";

const FILTERS = [
  { id: "all", label: "All", test: () => true },
  { id: "attention", label: "Needs you", test: (n) => n.status === "blocked" || n.status === "failed" },
  { id: "working", label: "Working", test: (n) => n.status === "working" },
  { id: "done", label: "Done", test: (n) => n.status === "done" },
  { id: "idle", label: "Idle", test: (n) => n.status === "idle" || n.status === "live" },
];

export const overview = {
  init(cx) {
    this.filter = "all";
    cx.timer.every(30000, (cx) => cx.notify());
  },

  render() {
    const t = theme();
    const { order } = agentModel();
    const git = shared("cockpit.git") ?? {};
    const sinceMap = shared("cockpit.since") ?? {};
    const now = Date.now();
    const c = counts(order);
    const f = FILTERS.find((x) => x.id === this.filter) ?? FILTERS[0];
    // A worker that matches keeps its lead visible, so the hierarchy still reads.
    const keep = new Set();
    for (const n of order) if (f.test(n)) for (let a = n; a; a = order.find((x) => x.address === a.parent)) keep.add(a.address);
    const shownList = order.filter((n) => keep.has(n.address));

    const groups = [], byKey = new Map();
    for (const n of shownList) {
      const rootNode = order.find((x) => x.address === n.root) ?? n;
      const g = git[rootNode.space];
      const key = g ? g.key : `space:${rootNode.space}`;
      if (!byKey.has(key)) { const gr = { key, label: g ? g.repo : rootNode.spaceName || "Other", nodes: [] }; byKey.set(key, gr); groups.push(gr); }
      byKey.get(key).nodes.push(n);
    }

    const close = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
    const COLS = { agent: 300, where: 200, status: 96, time: 70, age: 64 };
    const head = h_flex().h(26).flex_none().px(16).gap(10).items_center().text_size(10.5).font_medium().text_color(t.dim).border_b(1).border_color(t.border)
      .child(div().w(COLS.agent).flex_none().child("AGENT"))
      .child(div().w(COLS.where).flex_none().child("SPACE · TAB"))
      .child(div().w(COLS.status).flex_none().child("STATUS"))
      .child(div().w(COLS.time).flex_none().child("IN STATE"))
      .child(div().w(COLS.age).flex_none().child("STARTED"))
      .child(div().flex_1().child("CURRENT TASK"));

    const rowOf = (n) => {
      const at = since(n, sinceMap);
      const attn = n.status === "blocked" || n.status === "failed";
      const dimmed = !f.test(n);
      return h_flex().id(`ov-${n.address}`).h(32).flex_none().px(16).gap(10).items_center().text_size(12.5)
        .when(attn, (el) => el.bg(tone(t, n.status) + "12"))
        .when(dimmed, (el) => el.opacity(0.5))
        .hover((s) => s.bg(t.hover)).cursor_pointer()
        .on_click(() => { close(); showAgent(n); })
        .child(h_flex().w(COLS.agent).flex_none().min_w(0).gap(7).items_center().pl(n.depth * 16)
          .when(n.depth > 0, (el) => el.child(svg(I("worker")).size(11).flex_none().text_color(t.dim)))
          .child(icon(n.program, 15, t.muted))
          .child(div().flex_initial().min_w(0).truncate().text_color(t.foreground).child(n.name))
          .when(n.name !== n.provider, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(n.provider)))
          .when(Boolean(n.role), (el) => el.child(chip(t, n.role, n.role === "lead" ? t.accent : t.muted)))
          .when(Boolean(repoTag(t, n)), (el) => el.child(repoTag(t, n))))
        .child(div().w(COLS.where).flex_none().truncate().text_size(11.5).text_color(t.muted).child(`${n.spaceName}${n.tabName ? ` · ${n.tabNamed ? n.tabName : `tab ${n.tabName}`}` : ""}${n.machine ? ` @${n.machine}` : ""}`))
        .child(h_flex().w(COLS.status).flex_none().gap(6).items_center().child(badge(t, n.status, true))
          .child(div().text_size(11.5).text_color(tone(t, n.status)).child(LABEL[n.status] ?? n.status)))
        .child(div().w(COLS.time).flex_none().text_size(11.5).text_color(n.status === "working" ? t.working : t.dim).child(at != null ? duration(now - at) : "—"))
        .child(div().w(COLS.age).flex_none().text_size(11.5).text_color(t.dim).tooltip(n.created ? new Date(n.created).toLocaleString() : "").child(n.created ? duration(now - n.created) : "—"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(attn ? tone(t, n.status) : t.dim).child(n.task || "—"));
    };

    const rows = [];
    for (const gr of groups) {
      const sub = counts(gr.nodes);
      rows.push(h_flex().id(`ovg-${gr.key}`).h(30).mt(4).flex_none().px(16).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border)
        .child(svg(I("git-branch")).size(12).text_color(t.dim))
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child(gr.label))
        .child(div().text_size(11).text_color(t.dim).child(`${gr.nodes.length} agent${gr.nodes.length === 1 ? "" : "s"}`))
        .when(sub.working > 0, (el) => el.child(div().text_size(11).text_color(t.working).child(`${sub.working} working`)))
        .when(sub.blocked + sub.failed > 0, (el) => el.child(div().text_size(11).text_color(t.blocked).child(`${sub.blocked + sub.failed} need you`))));
      rows.push(...gr.nodes.map(rowOf));
    }

    const filterChip = (x) => {
      const n = order.filter(x.test).length;
      const on = x.id === this.filter;
      return h_flex().id(`ovf-${x.id}`).h(24).px(9).gap(6).items_center().rounded(5).text_size(12).cursor_pointer()
        .bg(on ? t.selected : t.popover).border_1().border_color(on ? t.input : t.border)
        .text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.filter = x.id; cx.notify(); })
        .child(x.label).child(div().text_size(11).text_color(t.dim).child(String(n)));
    };

    return v_flex().size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(48).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().child("Agent overview"))
        .child(div().text_size(12).text_color(t.dim).child(`${order.length} agent${order.length === 1 ? "" : "s"} · ${groups.length} group${groups.length === 1 ? "" : "s"} (by repository, else space)`))
        .child(div().flex_1())
        .children(FILTERS.map(filterChip))
        .child(div().id("ov-close").ml(6).size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => close()).child(svg(I("x")).size(14))))
      .child(head)
      .child(v_flex().id("ov-list").flex_1().min_h(0).pb(10).overflow_y_scrollbar().children(rows)
        .when(!rows.length, (el) => el.child(div().p(16).text_size(12.5).text_color(t.dim)
          .child(order.length ? "Nothing matches this filter." : "No agents running. Agents appear here when they report their status."))))
      .child(h_flex().h(28).flex_none().px(16).gap(14).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(div().child(`${c.working} working · ${c.blocked} need you · ${c.failed} failed · ${c.done} done · ${c.idle + c.live} idle`))
        .child(div().flex_1())
        .child(div().child("Click a row to go there · Esc closes")));
  },
};

// ---------------------------------------------------------------- shortcuts (F1 in the cockpit, or ? in the brand bar)

const WHAT = {
  "cockpit.launch": "Start an agent from a role",
  "cockpit.workflow": "Start a workflow (feature, bug, release, architecture, UI/UX)",
  "cockpit.scripts": "Run a package.json script or command (dev server…)",
  "cockpit.overview": "Agent overview across repositories",
  "cockpit.attention": "Jump to the next agent that needs you",
  "cockpit.view": "Switch Split / Focus view",
  "cockpit.changes": "Git changes panel",
  "cockpit.files": "File explorer panel",
  "cockpit.expand": "Expand the diff over the terminals",
  "cockpit.consoles": "Collapse / restore this tab's consoles",
  "cockpit.vscode": "Open the repository in VS Code",
  "cockpit.keys": "Shortcut list with conflict check",
  "cockpit.guide": "The guide",
  "agent.next": "Next agent", "agent.prev": "Previous agent",
  "layout.switch": "Next layout",
};
const pretty = (k) => k.split("-").map((x) => ({ ctrl: "Ctrl", shift: "Shift", alt: "Alt", cmd: "Cmd" }[x] ?? (x.length === 1 ? x.toUpperCase() : x[0].toUpperCase() + x.slice(1)))).join("+").replace("Shift+/", "Shift+/");

export const keysPart = {
  render() {
    const t = theme();
    const all = keys();
    const sec = (name) => all.filter((k) => k.section === name);
    const mine = sec("layout:engineering-cockpit");
    const global = new Map(sec("global").map((k) => [k.keys, k.action]));
    const term = new Map(sec("terminal").map((k) => [k.keys, k.action]));
    const layoutKeys = sec("global").filter((k) => k.action.startsWith("layout.switch") || k.action.startsWith("agent."));
    const close = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
    const conflicts = [];
    for (const k of mine) {
      if (global.has(k.keys) && global.get(k.keys) !== k.action) conflicts.push(`${pretty(k.keys)} replaces the global "${global.get(k.keys)}" in this layout.`);
      if (term.has(k.keys)) conflicts.push(`${pretty(k.keys)} is also bound in the terminal section ("${term.get(k.keys)}"), which wins while a terminal has focus.`);
    }
    const taken = mine.filter((k) => /^ctrl-shift-[a-z]$/.test(k.keys)).map((k) => pretty(k.keys));
    const line = (k) => h_flex().h(26).px(14).gap(12).items_center().text_size(12.5)
      .child(div().w(170).flex_none().text_color(t.foreground).font_family("JetBrains Mono").text_size(11.5).child(pretty(k.keys)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(WHAT[k.action] ?? (k.action.startsWith("layout.switch:") ? `Switch to layout ${k.action.slice(14)}` : WHAT[k.action.split(":")[0]] ?? k.action)));
    const head = (text) => div().px(14).pt(10).pb(4).text_size(11).font_medium().text_color(t.dim).child(text);
    return v_flex().size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().px(14).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(13.5).font_semibold().child("Cockpit shortcuts"))
        .child(div().id("keys-close").size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim).hover((s) => s.bg(t.hover)).on_click(() => close()).child(svg(I("x")).size(14))))
      .child(v_flex().id("keys-list").flex_1().min_h(0).pb(10).overflow_y_scrollbar()
        .child(head("IN THIS LAYOUT (keys.json section layout:engineering-cockpit)"))
        .children(mine.map(line))
        .child(head("EVERYWHERE (global)"))
        .children(layoutKeys.map(line))
        .child(head("CONFLICTS"))
        .children((conflicts.length ? conflicts : ["None between sections."]).map((c) => div().px(14).py(2).text_size(12).text_color(conflicts.length ? t.blocked : t.dim).child(c)))
        .child(div().px(14).py(2).text_size(12).text_color(t.muted).child(`In this layout ${taken.join(", ")} go to the cockpit instead of the terminal program. Claude Code and Codex don't use them; editors such as VS Code-style TUIs or Windows Terminal habits might.`))
        .child(div().px(14).py(2).text_size(12).text_color(t.muted).child("Inside the launcher: type 1–7 in the empty task field to pick a role, Enter launches. Inside Run: 1–9 run, Tab switches visible / collapsed.")))
      .child(div().h(26).flex_none().px(14).flex().items_center().border_t(1).border_color(t.border).text_size(10.5).text_color(t.dim)
        .child("Edit keys.json to change these; the full list is also in mods/cockpit/README.md."));
  },
};
