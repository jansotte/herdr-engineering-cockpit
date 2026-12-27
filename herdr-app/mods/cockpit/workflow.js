// Workflow launcher (Ctrl+Shift+Q): picks a workflow and an execution profile, then
// `cockpit workflow start` creates the task (with its gates) and an Engineering lead that follows it.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex, InputState, Input } = base;
import * as herdr from "herdr";
const { theme, props, closeOverlay, notify, checking, home } = herdr;
import { I, here, hereOr, localId, chip, stop, folder } from "./lib.js";
import { cockpit, rowNumber } from "./launch.js";
import { openGuide } from "./guide.js";

const close = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
const PROFILE_HELP = {
  auto: "The lead chooses Quick, Standard or Thorough from the task's size and risk, and must record it before starting any worker.",
};

export const workflowPart = {
  init(cx) {
    this.desc = null; this.sel = 0; this.profile = "auto"; this.error = null; this.leadRoute = null;
    this.ctx = hereOr(props());
    this.task = InputState.new({ placeholder: "What should this workflow achieve? (Enter starts)" });
    this.task.on("submit", (_e, cx) => cx.spawn(async (cx) => this.start(cx)));
    this.task.on("change", (_e, cx) => {
      const n = rowNumber(this.task.value());
      if (this.desc && n && n <= this.desc.workflows.length) { this.task.set_value(""); this.sel = n - 1; cx.notify(); }
    });
    this.task.focus();
    cx.timer.after(600, () => this.task.focus());
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.desc = await cockpit(["describe"]); } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
      try { this.leadRoute = await cockpit(["route", "lead"]); } catch {}
      cx.notify();
    });
  },

  async start(cx) {
    const w = this.desc?.workflows[this.sel];
    if (!w || this.busy) return;
    const task = this.task.value().trim();
    if (!task) { this.error = "Describe what the workflow should achieve."; cx.notify(); return; }
    if (!this.ctx.cwd) { this.error = "No folder: focus a pane in a space first."; cx.notify(); return; }
    if (this.ctx.on) { this.error = "Workflows on other machines aren't supported yet."; cx.notify(); return; }
    this.busy = true; this.error = null; cx.notify();
    try {
      const args = ["workflow", "start", w.id, "--profile", this.profile, "--task", task, "--cwd", this.ctx.cwd, "--placement", "tab"];
      if (this.ctx.space) args.push("--space", localId(this.ctx.space.id));
      const r = await cockpit(args, 90000);
      notify({ title: `Started ${w.label}`, body: `${this.profile} · task ${r.task} · lead ${r.lead.name}`, level: "success", timeout: 5000, action: { name: "agent.focus", args: { terminal: r.lead.address } } });
      close();
    } catch (e) { this.error = String(e.message ?? e); }
    finally { this.busy = false; cx.notify(); }
  },

  render() {
    const t = theme();
    const desc = this.desc;
    if (!desc) return v_flex().size_full().p(16).bg(t.popover).text_size(12.5).text_color(this.error ? t.ansi1 : t.dim).child(this.error ?? "Loading workflows…");
    const w = desc.workflows[this.sel];
    const seg = (id, label, on, action) => div().id(id).h(24).px(9).flex().items_center().rounded(5).text_size(12).cursor_pointer()
      .bg(on ? t.selected : t.popover).border_1().border_color(on ? t.input : t.border).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { action(); cx.notify(); }).child(label);
    const gateLine = (g) => h_flex().gap(6).items_center().text_size(11)
      .child(div().flex_none().w(8).h(8).rounded(2).bg(g.enforced ? t.blocked : t.dim))
      .child(div().text_color(t.muted).child(g.name))
      .child(div().text_color(t.dim).child(g.enforced ? `enforced: ${g.before.join(", ")} wait for approval` : "instruction: the lead is asked to wait"));
    const profiles = this.profile === "auto" ? ["quick", "standard", "thorough"] : [this.profile];
    const g = this.ctx.cwd ? folder(this.ctx.cwd, home()) : "no folder";
    return v_flex().id("workflow-launcher").size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(40).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(13.5).font_semibold().child("Start a workflow"))
        .child(div().text_size(11).text_color(t.dim).child("Type 1–5 in the empty field to pick · Enter starts · workflows: mods/cockpit/workflows/*.md"))
        .child(div().flex_1())
        .child(div().id("wf-help").px(6).h(22).flex().items_center().rounded(5).text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Guide: workflows, profiles and gates").on_click(() => { close(); openGuide("workflows"); }).child("? Guide"))
        .child(div().id("wf-close").size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim).hover((s) => s.bg(t.hover)).on_click(() => close()).child(svg(I("x")).size(14))))
      .child(h_flex().flex_1().min_h(0).items_start()
        .child(v_flex().w(220).flex_none().h_full().p(8).gap(2).border_r(1).border_color(t.border)
          .children(desc.workflows.map((x, i) => h_flex().id(`wf-${x.id}`).h(40).px(8).gap(8).items_center().rounded(6).cursor_pointer()
            .bg(i === this.sel ? t.selected : t.popover).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.sel = i; cx.notify(); })
            .child(div().w(14).flex_none().text_size(11).text_color(t.dim).child(String(i + 1)))
            .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(12.5).child(x.label)).child(div().truncate().text_size(10.5).text_color(t.dim).child(x.description))))))
        .child(v_flex().flex_1().min_w(0).h_full().p(14).gap(9)
          .child(h_flex().gap(8).items_center().child(div().text_size(14).font_semibold().child(w.label)).child(div().flex_1()).child(div().text_size(11).text_color(t.dim).child(g)))
          .child(div().text_size(12).text_color(t.muted).child(w.description))
          .child(h_flex().gap(6).items_center().child(div().w(70).flex_none().text_size(11.5).text_color(t.dim).child("Profile"))
            .children(["auto", "quick", "standard", "thorough"].map((p) => seg(`wfp-${p}`, p[0].toUpperCase() + p.slice(1), this.profile === p, () => { this.profile = p; }))))
          .when(this.profile === "auto", (el) => el.child(div().text_size(11).text_color(t.dim).child(PROFILE_HELP.auto)))
          .children(profiles.map((p) => v_flex().gap(3).px(8).py(6).rounded(5).bg(t.raised)
            .child(h_flex().gap(6).child(chip(t, p, t.accent)).child(div().text_size(11.5).text_color(t.muted).child(w.profiles[p].summary)))
            .children(w.profiles[p].gates.length ? w.profiles[p].gates.map((x) => gateLine({ ...x, before: x.before ?? [] })) : [div().text_size(11).text_color(t.dim).child("No approval gates.")])))
          .child(div().text_size(11).text_color(t.dim).child(`Lead: ${this.leadRoute?.provider ? `${desc.providers[this.leadRoute.provider]?.name}${this.leadRoute.model ? ` ${this.leadRoute.model}` : ""} (${this.leadRoute.reasons?.at(-1) ?? "Preferred"})` : "routing…"} · new tab in this space`))
          .child(div().h(26).px(8).flex().items_center().rounded(5).border_1().border_color(t.border).bg(t.background).on_mouse_down("left", stop)
            .child(Input.new(this.task).w_full().text_size(12).text_color(t.foreground)))
          .child(div().flex_1())
          .when(Boolean(this.error), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
          .child(h_flex().gap(8).items_center()
            .child(div().flex_1().text_size(10.5).text_color(t.dim).child(`Runs: cockpit workflow start ${w.id} --profile ${this.profile} --task "…"`))
            .child(div().id("wf-go").h(30).px(14).flex().items_center().rounded(6).bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground).text_size(12.5)
              .cursor_pointer().on_click((_e, cx) => cx.spawn(async (cx) => this.start(cx))).child(this.busy ? "Starting…" : "Start  ⏎")))));
  },
};
