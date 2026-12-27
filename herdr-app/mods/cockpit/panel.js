// Right panel header: where the focused pane is in git (repository, branch, upstream, worktree,
// last commit, uncommitted changes), expand diff and VS Code. Drag its lower edge: given room,
// it lists the recent commits below (scrollable).

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const { theme, home, checking, window } = herdr;
import { I, viewed, currentWork, checkoutAt, bestCheckout, dirtyOf, pickRepo, repoDot, agentModel, badge, gitInfo, folder, iconButton, togglePanel, panelShown, toggleExpand, diffExpanded, openInVSCode, stop } from "./lib.js";

export const context = {
  init(cx) {
    this.info = undefined; // undefined: not looked yet; null: not a repository
    if (checking()) return;
    cx.timer.every(2000, (cx) => this.maybe(cx));
    this.maybe(cx);
  },

  maybe(cx) {
    const { cwd, on } = viewed();
    const key = JSON.stringify([on, cwd]);
    const stale = Date.now() - (this.at ?? 0) > (window()?.active ? 10000 : 60000);
    if (this.loading || (key === this.key && !stale)) return;
    if (key !== this.key) { this.info = undefined; this.error = null; }
    this.key = key; this.at = Date.now(); this.loading = true;
    cx.spawn(async (cx) => {
      try { const info = cwd ? await gitInfo(cwd, on, true) : null; if (this.key === key) { this.info = info; this.error = null; } }
      catch (e) { if (this.key === key) this.error = String(e.message ?? e); }
      finally { this.loading = false; this.on = on; this.cwd = cwd; cx.notify(); }
    });
  },

  render(cx) {
    const t = theme();
    // A repository picked in the switcher shows at once, not at the next tick.
    const v = viewed();
    if (!checking() && this.key && JSON.stringify([v.on, v.cwd]) !== this.key) this.maybe(cx);
    const g = this.info;
    const expanded = diffExpanded();
    const seg = (id, label, on) => h_flex().id(`ctx-${id}`).h(24).px(9).items_center().rounded(5).text_size(12)
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).cursor_pointer()
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); if (!on) togglePanel(id); })
      .child(label);
    const line = (iconName, text, color, tip) => h_flex().id(`ctx-l-${iconName}`).min_w(0).gap(6).items_center().text_size(11.5).text_color(color ?? t.muted)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(svg(I(iconName)).size(12).flex_none().text_color(t.dim)).child(div().min_w(0).truncate().child(text));
    const branch = g ? g.branch ?? `detached at ${g.detached}` : "";
    const sync = g && g.upstream ? `${g.upstream}${g.ahead ? `  ↑${g.ahead}` : ""}${g.behind ? `  ↓${g.behind}` : ""}${!g.ahead && !g.behind ? "  up to date" : ""}` : g ? "no upstream" : "";
    const where = g ? (g.linked ? `Worktree of ${g.repo} · ${folder(g.top, home())}` : `Main checkout · ${folder(g.top, home())}`) : "";
    const recent = g?.recent?.slice(1) ?? [];
    const roomy = (this.h ?? 0) > 150 && recent.length > 0;
    return v_flex().id("ctx-root").size_full().bg(t.chrome).px(12).pt(8).pb(6).gap(5)
      .on_size_change((size, cx) => { const was = (this.h ?? 0) > 150; this.h = size.height; if (was !== size.height > 150) cx.notify(); })
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground)
          .child(g ? g.repo : g === null ? "Not a git repository" : this.error ? "Git unavailable" : "Reading git…"))
        .when(Boolean(g) && g.dirty != null, (el) => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(4).text_size(10.5)
          .bg(g.dirty ? t.blocked + "22" : t.raised).text_color(g.dirty ? t.blocked : t.dim).child(g.dirty ? `${g.dirty} uncommitted` : "clean")))
        .when(!this.on, (el) => el.child(iconButton(t, "ctx-vscode", "vscode", "Open in VS Code", (cx) => cx.spawn(async () => openInVSCode(viewed())))))
        .child(iconButton(t, "ctx-expand", expanded ? "minimize" : "maximize", expanded ? "Back to the terminals (Ctrl+Shift+D)" : "Expand the diff over the terminals (Ctrl+Shift+D)", () => toggleExpand(), expanded)))
      .when(Boolean(g), (el) => el
        .child(h_flex().gap(14).min_w(0)
          .child(line("git-branch", branch, t.foreground))
          .child(line("git-compare", sync, g.behind ? t.ansi1 : t.muted, g.upstream ? `Tracking ${g.upstream}` : "This branch has no upstream")))
        .child(line(g.linked ? "branch" : "folder", `${where}${g.worktrees > 1 ? ` · ${g.worktrees} worktrees` : ""}`, t.muted, folder(g.top, home())))
        .when(Boolean(g.last), (el) => el.child(line("circle-check", `${g.last.hash} ${g.last.subject} · ${g.last.when}`, t.dim, `${g.last.subject}\n${g.last.author} · ${g.last.when}`)))
        .when(roomy, (el) => el
          .child(div().mt(4).pt(6).border_t(1).border_color(t.border).text_size(10.5).text_color(t.dim).child("RECENT COMMITS"))
          .child(v_flex().id("ctx-commits").flex_1().min_h(0).overflow_y_scrollbar()
            .children(recent.map((c) => h_flex().id(`ctx-c-${c.hash}`).h(22).flex_none().gap(8).items_center().text_size(11.5).tooltip(`${c.subject}\n${c.author} · ${c.when}`)
              .child(div().w(56).flex_none().text_color(t.dim).child(c.hash))
              .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(c.subject))
              .child(div().flex_none().text_size(10.5).text_color(t.dim).child(c.when.replace(/ ago$/, ""))))))))
      .when(g === null && Boolean(this.cwd), (el) => el.child(line("folder", folder(this.cwd, home()), t.dim)))
      ;
  },
};

// The repository switcher above it, for a tab whose agents touch several repositories (status in
// work.js shows and hides the block): one chip per repository, then the checkouts of the shown one.
// "Auto" follows the focused pane; a chip stays until Auto or another chip.
export const workRepos = {
  init() {},

  render() {
    const t = theme();
    const work = currentWork();
    if (!work) return div();
    const at = viewed(), shown = checkoutAt(work, at.cwd, at.on);
    const byAddr = new Map(agentModel().order.map((n) => [n.address, n]));
    const busy = (list) => ["failed", "blocked", "working"].find((st) => list.some((a) => byAddr.get(a)?.status === st));
    const names = (list) => list.map((a) => byAddr.get(a)?.name).filter(Boolean).join(", ");
    const count = (n) => div().flex_none().text_size(10.5).text_color(t.blocked).child(`±${n}`);
    const chip = (id, on, tip, click) => h_flex().id(id).h(24).flex_none().px(8).gap(6).items_center().rounded(5).text_size(12).cursor_pointer()
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover)).tooltip(tip)
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); click(); });
    const repoChip = (r) => {
      const on = shown?.repo === r, dirty = dirtyOf(r), st = busy(r.agents);
      return chip(`pr-${r.key}`, on, `${r.repo}${r.agents.length ? `\n${names(r.agents)}` : ""}\n${dirty ? `${dirty} uncommitted` : "clean"}`, () => pickRepo(on ? shown.checkout : bestCheckout(r)))
        .child(repoDot(t, r)).child(div().max_w(170).truncate().child(r.repo))
        .when(dirty > 0, (el) => el.child(count(dirty)))
        .when(r.checkouts.some((c) => c.ahead > 0), (el) => el.child(div().flex_none().text_size(10.5).text_color(t.done).child(`↑${r.checkouts.reduce((n, c) => n + (c.ahead ?? 0), 0)}`)))
        .when(Boolean(st), (el) => el.child(badge(t, st, true)));
    };
    const checkoutChip = (c) => {
      const on = shown?.checkout === c, st = busy(c.agents);
      return chip(`pc-${c.top}`, on, `${c.linked ? "Worktree" : "Main checkout"} · ${folder(c.top, home())}${c.agents.length ? `\n${names(c.agents)}` : ""}`, () => pickRepo(c))
        .h(22).text_size(11)
        .child(svg(I(c.linked ? "branch" : "folder")).size(11).flex_none().text_color(t.dim)).child(div().max_w(190).truncate().child(c.branch ?? "detached"))
        .when(c.dirty > 0, (el) => el.child(count(c.dirty)))
        .when(Boolean(st), (el) => el.child(badge(t, st, true)));
    };
    const line = (id) => h_flex().id(id).flex_1().min_w(0).gap(3).items_center().overflow_x_scrollbar();
    return v_flex().size_full().px(6).py(5).gap(4).bg(t.chrome)
      .child(h_flex().h(26).flex_none().gap(3).items_center()
        .child(chip("pr-auto", !at.picked, "Follow the focused pane", () => pickRepo(null)).child("Auto"))
        .child(div().w(1).h(14).flex_none().mx(2).bg(t.border))
        .child(line("pr-list").children(work.repos.map(repoChip))))
      .when((shown?.repo.checkouts.length ?? 0) > 1, (el) => el.child(h_flex().h(24).flex_none().child(line("pr-checkouts").children(shown.repo.checkouts.map(checkoutChip)))));
  },
};
