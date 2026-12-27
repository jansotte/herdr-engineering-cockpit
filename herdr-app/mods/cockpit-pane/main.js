// Engineering Cockpit pane header: provider icon, name, role (lead / worker / template),
// the agent's own task line, status and time in that state; for consoles the folder.
// Hover: split, zoom, collapse (consoles: the terminal keeps running) and close.
// Props from the app: { pane, terminal }.

import { View, div, svg, image } from "gpui-kit";
import * as base from "gpui-base";
const { h_flex } = base;
import * as herdr from "herdr";
const { panes, terminals, spaces, props, run, theme, home, shared, hc } = herdr;

const I = (n) => `mods/cockpit/icons/${n}.svg`;
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const localId = (id) => (id && id.includes("/") ? id.split("/").pop() : id);

function duration(ms) {
  if (!(ms >= 0)) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
}

function folder(cwd) {
  if (!cwd) return "";
  const n = cwd.replace(/\\/g, "/"), h = home().replace(/\\/g, "/");
  return n.toLowerCase() === h.toLowerCase() ? "~" : n.toLowerCase().startsWith(h.toLowerCase() + "/") ? "~" + n.slice(h.length) : n;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// The repository of an agent, when its tab touches several (published by the cockpit mod; the same
// colors as repoColor in mods/cockpit/lib.js).
const REPO_COLORS = ["ansi6", "ansi5", "ansi4", "ansi7", "ansi14", "ansi13"];
function repoOf(p) {
  const w = shared("cockpit.work"), key = w?.agents?.[p.terminal]?.key;
  return (key && w.tabs?.[p.tab]?.repos.find((r) => r.key === key)) || null;
}

export default class CockpitPane extends View {
  init(_p, cx) {
    this.hovered = false;
    cx.timer.every(30000, (cx) => cx.notify());
  }

  button(t, id, iconName, tip, action) {
    return div().id(id).p(3).rounded(4).text_color(t.dim).tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(svg(I(iconName)).size(13));
  }

  render() {
    const t = theme();
    const p = panes().find((x) => x.pane === props()?.pane);
    if (!p) return div();
    const pane = p.pane;
    const term = p.terminal ? terminals().find((x) => x.address === p.terminal) : null;
    const agent = Boolean(p.program?.agent || term?.reported);
    const kids = term ? terminals().filter((x) => x.parent === term.address && x.state === "live").length : 0;
    const labels = term?.labels ?? {};
    const role = agent ? labels.role || labels["cockpit.role"] || term?.template || (term?.parent ? "worker" : kids ? "lead" : null) : null;
    const st = p.status === "error" ? "failed" : p.status;
    const s = (shared("cockpit.since") ?? {})[p.terminal];
    const at = agent && s && s.s === (st === "done" ? "idle" : st) ? s.at : null;
    const name = (!agent && labels["cockpit.title"]) || term?.name || p.program?.name || p.title || "Terminal";
    const title = clean(p.title);
    const task = agent ? clean(term?.report?.msg) || (title && title !== p.terminal && title !== name ? title : "") : "";
    const tab = spaces().flatMap((sp) => sp.tabs.map((x) => ({ x, sp }))).find(({ x }) => x.id === p.tab);
    const canCollapse = !agent && p.terminal && (tab?.x.panes ?? 1) > 1;
    const repo = repoOf(p);
    const pic = icon(p.program, 14, t.dim);
    const attn = st === "blocked" || st === "failed";
    const attnColor = st === "failed" ? t.ansi1 : t.blocked;
    return h_flex().id(`cp-${pane}`).size_full().px(10).gap(7).items_center().bg(attn ? attnColor + "14" : t.background)
      .border_b(1).border_color(attn ? attnColor + "55" : t.border).text_size(12)
      .on_hover((h, cx) => { this.hovered = h; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().max_w(200).truncate().font_medium().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(Boolean(role), (el) => el.child(div().flex_none().px(5).h(16).rounded(4).border_1().border_color(t.border).text_size(10)
        .text_color(role === "lead" ? t.accent : t.muted).flex().items_center().child(role)))
      .when(Boolean(repo), (el) => el.child(h_flex().flex_none().max_w(160).gap(5).items_center().child(div().size(7).flex_none().rounded(2).bg(t[REPO_COLORS[repo.color % REPO_COLORS.length]]))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.muted).child(repo.repo))))
      .when(kids > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(`${kids} worker${kids === 1 ? "" : "s"}`)))
      .child(div().flex_1().min_w(0).truncate().text_color(attn ? attnColor : t.dim).child(task || folder(p.cwd)))
      .when(Boolean(p.branch) && !agent, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(p.branch)))
      .when(st === "working", (el) => el.child(svg(I("spinner")).size(12).flex_none().text_color(t.working).spin(900)))
      .when(attn, (el) => el.child(div().flex_none().px(6).h(17).flex().items_center().rounded(4).bg(attnColor + "26").text_size(10.5).font_semibold().text_color(attnColor).child(st === "failed" ? "Failed" : "Needs you")))
      .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(st === "idle", (el) => el.child(div().size(7).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim)))
      .when(at != null, (el) => el.child(div().flex_none().text_size(11).text_color(st === "working" ? t.working : t.dim).tooltip(st === "working" ? "Working for" : "In this state for").child(duration(Date.now() - at))))
      .when(this.hovered, (el) => el
        .child(this.button(t, `cp-r-${pane}`, "split-right", "Split right", () => run("pane.split", { direction: "right", pane })))
        .child(this.button(t, `cp-d-${pane}`, "split-down", "Split down", () => run("pane.split", { direction: "down", pane })))
        .child(this.button(t, `cp-z-${pane}`, p.zoomed ? "unzoom" : "zoom", p.zoomed ? "Show all panes" : "Zoom this pane", () => run("pane.zoom", { pane })))
        .when(canCollapse, (el) => el.child(this.button(t, `cp-c-${pane}`, "collapse", "Collapse: hide this console; it keeps running with crash recovery (restore from the workers bar)", (cx) => cx.spawn(async (cx) => {
          await hc(["label", p.terminal, `cockpit.space=${localId(tab.sp.id)}`, `cockpit.tab=${localId(tab.x.id)}`, `cockpit.title=${labels["cockpit.title"] || name}`, "cockpit.open=", "cockpit.auto="]);
          run("terminal.park", { terminal: p.terminal });
          // Park switches core keep off once it lands: switch it back on so crash recovery stays.
          for (let i = 0; i < 10; i++) {
            await cx.sleep(400);
            try {
              const d = JSON.parse((await hc(["get", p.terminal, "--json"])).stdout);
              if (d.state !== "live") break;
              if (d.labels?.["herdr.tab"]) continue;
              if (!d.keep) await hc(["keep", p.terminal]);
              break;
            } catch { break; }
          }
        }))))
        .child(this.button(t, `cp-x-${pane}`, "close", "Close pane (ends its program)", () => run("pane.close", { pane }))));
  }
}
