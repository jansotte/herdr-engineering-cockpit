// The guide (F1, the ? button, and ? in dialogs): mods/cockpit/GUIDE.md rendered by Herdr's
// native Markdown view, one section at a time, with a contents list and search.
// Links can act: cockpit:section/<id> jumps to a section, cockpit:open/<dialog> opens a dialog
// (launch, workflow, scripts, keys, overview). props: { section } opens at that section.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex, InputState, Input, TextView } = base;
import * as herdr from "herdr";
const { theme, props, closeOverlay, openOverlay, readTextFile, appHome, exec, run, checking, window, notify } = herdr;
import { I, stop, vscode } from "./lib.js";
import { parseGuide } from "./core/guide.js";

const close = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
const DIALOGS = { launch: [820, 600], workflow: [780, 600], scripts: [640, 380], keys: [620, 560] };

// Opens the guide (at a section) from anywhere in the cockpit.
export function openGuide(section = null) {
  openOverlay({ mod: "cockpit", kind: "dialog", width: 940, height: 680, props: { part: "guide", section } });
}

export const guide = {
  init(cx) {
    this.doc = null; this.error = null; this.sel = 0;
    this.search = InputState.new({ placeholder: "Search the guide" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value().trim().toLowerCase(); cx.notify(); });
    this.search.focus();
    cx.timer.after(600, () => this.search.focus());
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/mods/cockpit/GUIDE.md`);
        if (!text) throw new Error("mods/cockpit/GUIDE.md is missing");
        this.doc = parseGuide(text);
        const want = props()?.section;
        const i = want ? this.doc.sections.findIndex((s) => s.id === want || s.id.startsWith(want)) : -1;
        if (i >= 0) this.sel = i;
      } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  },

  link(url, cx) {
    const m = /^cockpit:(section|open)\/([\w-]+)/.exec(url);
    if (m?.[1] === "section") {
      const i = this.doc?.sections.findIndex((s) => s.id === m[2] || s.id.startsWith(m[2])) ?? -1;
      if (i >= 0) { this.sel = i; cx.notify(); }
      return;
    }
    if (m?.[1] === "open") {
      close();
      if (m[2] === "overview") run("mod.open", { name: "cockpit" });
      else if (DIALOGS[m[2]]) openOverlay({ mod: "cockpit", kind: "dialog", width: DIALOGS[m[2]][0], height: DIALOGS[m[2]][1], props: { part: m[2] } });
      return;
    }
    if (/^https?:\/\//.test(url)) exec({ windows: "explorer", macos: "open" }[window()?.platform] ?? "xdg-open", [url]).catch(() => {});
  },

  render() {
    const t = theme();
    const doc = this.doc;
    if (!doc) return v_flex().size_full().p(16).bg(t.popover).text_size(12.5).text_color(this.error ? t.ansi1 : t.dim).child(this.error ?? "Loading the guide…");
    const q = this.query ?? "";
    const matches = (s) => !q || s.name.toLowerCase().includes(q) || s.body.toLowerCase().includes(q);
    const sec = doc.sections[this.sel];
    const hits = (s) => (q ? s.body.toLowerCase().split(q).length - 1 : 0);
    return v_flex().id("guide").size_full().bg(t.popover).text_color(t.foreground)
      .child(h_flex().h(42).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg(I("help")).size(15).text_color(t.accent))
        .child(div().text_size(14).font_semibold().child(doc.title))
        .child(div().flex_1())
        .child(div().id("guide-edit").px(8).h(24).flex().items_center().rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Edit GUIDE.md in VS Code (edit the repository copy to keep the change)")
          .on_click((_e, cx) => cx.spawn(async () => {
            try { await vscode([`${appHome()}/mods/cockpit/GUIDE.md`]); }
            catch (e) { notify({ title: "Couldn't open VS Code", body: String(e.message ?? e), level: "error", timeout: 6000 }); }
          })).child("Edit"))
        .child(div().id("guide-close").size(24).flex().items_center().justify_center().rounded(5).text_color(t.dim).hover((s) => s.bg(t.hover)).on_click(() => close()).child(svg(I("x")).size(14))))
      .child(h_flex().flex_1().min_h(0).items_start()
        .child(v_flex().w(230).flex_none().h_full().p(8).gap(2).border_r(1).border_color(t.border)
          .child(div().h(28).mb(4).px(8).flex().items_center().rounded(5).border_1().border_color(t.border).bg(t.background).on_mouse_down("left", stop)
            .child(Input.new(this.search).w_full().text_size(12).text_color(t.foreground)))
          .child(v_flex().id("guide-toc").flex_1().min_h(0).gap(1).overflow_y_scrollbar()
            .children(doc.sections.map((s, i) => ({ s, i })).filter(({ s }) => matches(s)).map(({ s, i }) => h_flex().id(`gs-${s.id}`).h(30).flex_none().px(8).gap(6).items_center().rounded(6).cursor_pointer()
              .bg(i === this.sel ? t.selected : t.popover).hover((st) => st.bg(t.hover))
              .on_click((_e, cx) => { this.sel = i; cx.notify(); })
              .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(i === this.sel ? t.foreground : t.muted).child(s.name))
              .when(hits(s) > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(String(hits(s))))))))
          .when(Boolean(q) && !doc.sections.some(matches), (el) => el.child(div().px(8).text_size(11.5).text_color(t.dim).child("No section mentions that."))))
        .child(v_flex().flex_1().min_w(0).h_full().px(22).py(14).gap(10)
          .child(div().text_size(17).font_semibold().child(sec.name))
          .child(div().flex_1().min_h(0).text_size(13).text_color(t.foreground)
            .child(TextView.markdown(`guide-${sec.id}`, sec.body).selectable(true).scrollable(true).size_full()
              .on_link_click((url, cx) => this.link(url, cx))))
          .child(h_flex().flex_none().gap(8).items_center().text_size(11).text_color(t.dim)
            .when(this.sel > 0, (el) => el.child(div().id("g-prev").px(6).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { this.sel -= 1; cx.notify(); }).child(`← ${doc.sections[this.sel - 1].name}`)))
            .child(div().flex_1())
            .when(this.sel < doc.sections.length - 1, (el) => el.child(div().id("g-next").px(6).rounded(4).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click((_e, cx) => { this.sel += 1; cx.notify(); }).child(`${doc.sections[this.sel + 1].name} →`))))));
  },
};
