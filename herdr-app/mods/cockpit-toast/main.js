// Engineering Cockpit notifications: Herdr's own (an agent needs you or finished) and every notify(),
// drawn small and quiet: a colored edge for the level, one line of title, one of detail.
// Click to run its action (e.g. go to the agent) and dismiss.

import { View, div, image } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const { props, closeOverlay, run, theme } = herdr;

const EDGE = { error: "ansi1", warning: "blocked", success: "done", info: "accent" };
const SEVERITY = { info: 0, success: 1, warning: 2, error: 3 };
const WINDOW_MS = 20000;

// Notifications seen lately, shared by every toast copy (module scope is shared across copies).
// Herdr and the cockpit can both speak about the same terminal: a repeat about the same terminal
// at the same or lower severity within 20 s is dropped; an identical title+body too.
const recent = [];

function subject(p) {
  const a = p.action?.args ?? {};
  return a.terminal ?? a.pane ?? null;
}

function duplicate(p, now) {
  while (recent.length && now - recent[0].at > WINDOW_MS) recent.shift();
  const who = subject(p), sev = SEVERITY[p.level] ?? 0, text = `${p.title ?? ""}\u0000${p.body ?? ""}`;
  const dup = recent.some((r) => r.overlay !== p.overlay && ((who && r.who === who && sev <= r.sev) || r.text === text));
  if (!recent.some((r) => r.overlay === p.overlay)) recent.push({ at: now, who, sev, text, overlay: p.overlay });
  return dup;
}

export default class CockpitToast extends View {
  init() {
    const p = props() ?? {};
    try { this.dup = duplicate(p, Date.now()); } catch { this.dup = false; }
    if (this.dup && p.overlay) closeOverlay(p.overlay);
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    if (this.dup) return div();
    // Herdr's machine-login notice keeps its copyable command.
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const edge = t[EDGE[p.level] ?? "accent"] ?? t.accent;
    return h_flex().id("cockpit-toast").size_full().gap(10).pr(12).items_center().bg(t.popover).cursor_pointer()
      .hover((s) => s.bg(t.raised))
      .on_click(() => { if (p.action?.name) run(p.action.name, p.action.args ?? {}); closeOverlay(p.overlay); })
      .child(div().w(3).h_full().flex_none().bg(edge))
      .child(p.icon ? image(p.icon).w(16).h(16).flex_none() : div().size(6).rounded(3).flex_none().bg(edge))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(12.5).font_medium().text_color(t.foreground).child(login ? `${login[1]} needs a login` : p.title ?? ""))
        .when(Boolean(command || p.body), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(command ?? p.body ?? ""))))
      .when(Boolean(command), (el) => el.child(div().id("toast-copy").flex_none().px(6).py(2).rounded(4).bg(t.raised).text_size(11)
        .text_color(t.foreground).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
        .child(this.copied ? "Copied" : "Copy")))
      .when(Boolean(p.action?.name), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("Go")));
  }
}
