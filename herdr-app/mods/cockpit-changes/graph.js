// The Changes panel's Graph view: every branch's commits in lanes (like `git log --graph`),
// then the selected commit: message, actions, files, and a file's diff.

import { div, PathBuilder } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { ago } from "./gitdata.js";
import { v_flex, h_flex, button, diffView, fileRow, divider, heading } from "./ui.js";

export const ROW = 26;
const LANE = 12, PAD = 7;
const laneX = (i) => PAD + i * LANE + LANE / 2;

export function laneColor(t, i) {
  const p = [t.ansi4, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi1, t.ansi12, t.ansi10, t.ansi13, t.ansi11];
  return p[((i % p.length) + p.length) % p.length];
}

// One row's piece of the graph: lanes passing by, edges into and out of the node, the node.
function graphCell(row, width, t, headHash) {
  const W = PAD * 2 + width * LANE;
  const x = (i) => `${((laneX(i) / W) * 100).toFixed(3)}%`;
  const paint = (path, color) => globalThis.window.paint_path(path, color).absolute().top(0).left(0).size_full();
  const els = [];
  for (const i of row.through) els.push(paint(PathBuilder.stroke(1.5).move_to(x(i), "0%").line_to(x(i), "100%").build(), laneColor(t, i)));
  for (const { from, to } of row.top) {
    const p = PathBuilder.stroke(1.5).move_to(x(from), "0%");
    els.push(paint((from === to ? p.line_to(x(to), "50%") : p.cubic_bezier_to(x(to), "50%", x(from), "30%", x(to), "20%")).build(), laneColor(t, from)));
  }
  for (const { from, to } of row.bottom) {
    const p = PathBuilder.stroke(1.5).move_to(x(from), "50%");
    els.push(paint((from === to ? p.line_to(x(to), "100%") : p.cubic_bezier_to(x(to), "100%", x(from), "80%", x(to), "70%")).build(), laneColor(t, to)));
  }
  const color = laneColor(t, row.col), cx = laneX(row.col), head = row.commit.hash === headHash;
  const d = head ? 11 : row.commit.parents.length > 1 ? 7 : 9;
  els.push(div().absolute().left(cx - d / 2).top(ROW / 2 - d / 2).size(d).rounded_full()
    .when(head, (e) => e.bg(t.background).border_2().border_color(color))
    .when(!head, (e) => e.bg(color).border_1().border_color(t.background)));
  return div().w(W).h(ROW).flex_none().relative().children(els);
}

// A local branch and its remote at the same commit show as one badge ("main · origin").
export function displayRefs(refs) {
  const locals = new Map(refs.filter((r) => r.kind === "local").map((r) => [r.name, { ...r, synced: [] }]));
  const out = [];
  for (const r of refs) {
    if (r.kind === "local") { out.push(locals.get(r.name)); continue; }
    if (r.kind === "remote") {
      const slash = r.name.indexOf("/"), local = locals.get(r.name.slice(slash + 1));
      if (slash > 0 && local) { local.synced.push(r.name.slice(0, slash)); continue; }
    }
    out.push(r);
  }
  return out;
}

function badge(t, r, color, max = 150) {
  const base = h_flex().h(17).px(5).gap(4).flex_none().max_w(max).overflow_hidden().items_center().rounded(4).text_size(10.5);
  const synced = (fg) => (r.synced?.length ? [div().flex_none().text_size(9.5).text_color(fg).opacity(0.75).child(r.synced.join(" "))] : []);
  if (r.kind === "head") return base.bg(t.accent).text_color(t.accent_foreground).font_semibold().child("HEAD");
  if (r.kind === "local") return r.head
    ? base.bg(color).text_color(t.background).font_semibold().child(div().min_w(0).truncate().child(r.name)).children(synced(t.background))
    : base.bg(color + "2e").text_color(color).child(div().min_w(0).truncate().child(r.name)).children(synced(color));
  if (r.kind === "remote") return base.border_1().border_color(color + "70").text_color(t.muted).child(r.name);
  return base.bg(t.ansi3 + "24").text_color(t.ansi3).child(r.name);
}

function commitRow(view, row, width, t, maxGraph) {
  const c = row.commit, selected = view.sel === c.hash, color = laneColor(t, row.col);
  const wide = (view.width ?? 0) > 560;
  const all = displayRefs(c.refs), refs = all.slice(0, wide ? 3 : 2), more = all.length - refs.length;
  return h_flex().id(`g-${c.hash}`).h(ROW).w_full().flex_none().items_center().gap(6).pr(10).cursor_pointer()
    .when(selected, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
    .child(div().w(Math.min(PAD * 2 + width * LANE, maxGraph)).h(ROW).flex_none().overflow_hidden().child(graphCell(row, width, t, view.refs?.head)))
    .children(refs.map((r) => badge(t, r, color, wide ? 170 : 120)))
    .when(more > 0, (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(`+${more}`)))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(c.hash === view.refs?.head ? t.foreground : t.muted).child(c.subject))
    .when(wide, (e) => e.child(div().w(96).flex_none().truncate().text_size(11).text_color(t.dim).child(c.author)))
    .child(div().w(28).flex_none().text_right().text_size(11).text_color(t.dim).child(ago(c.at)));
}

export function renderGraph(view, t) {
  const g = view.graph;
  const maxGraph = Math.max(60, Math.round((view.width ?? 440) * 0.4));
  const detail = Boolean(view.sel && view.detail);
  const size = view.sizes.graph;
  const room = (view.height ?? 600) - 42 - 36 - 9 - 120;
  const listBox = div().id("graph-box").relative()
    .when(detail && Boolean(size), (e) => e.flex_none().h(Math.max(60, Math.min(size, room))))
    .when(!detail || !size, (e) => e.flex_1().min_h(60))
    .on_size_change((s) => { view.boxH.graph = s.height; });
  if (!g.rows.length) {
    const text = g.error ? g.error : g.loading || !g.sig ? "Reading history…" : "No commits yet";
    return [listBox.child(div().p(12).text_size(12).text_color(g.error ? t.ansi1 : t.dim).child(text))];
  }
  const list = listBox
    .child(v_virtual_list("graph-list", g.rows.length + (g.more ? 1 : 0), ROW, (i) => g.rows[i]?.commit.hash ?? "more", (range) => {
      const out = [];
      for (let i = range.start; i < range.end; i++) {
        if (i === g.rows.length) out.push(h_flex().id("graph-more").h(ROW).w_full().px(12).items_center().text_size(11.5).text_color(t.accent).cursor_pointer()
          .hover((s) => s.bg(t.hover)).child(`Showing ${g.rows.length} commits · load ${g.rows.length} more`));
        else {
          // A row that can't draw says why instead of leaving a hole.
          try { out.push(commitRow(view, g.rows[i], g.width, t, maxGraph)); }
          catch (e) { out.push(div().id(`g-err-${i}`).h(ROW).w_full().px(10).truncate().text_size(11).text_color(t.ansi1).child(`${g.rows[i].commit.short}: ${e?.message ?? e}`)); }
        }
      }
      return out;
    }).track_scroll(view.graphScroll).size_full()
      // Rows of a virtual list can't hold handlers: the list reports which row (its key) was pressed.
      .on_item_click((key, cx) => { view.handle.focus(); if (key === "more") view.loadMore(cx); else view.select(key, cx); })
      .on_item_secondary_click((key, _e, cx) => { view.handle.focus(); if (key !== "more") view.select(key, cx); }))
    .child(Scrollbar.vertical("graph-list").viewport_from_layout().absolute().inset_0());
  return detail ? [list, divider(view, t, "graph"), renderDetail(view, t)] : [list];
}

const kindRank = { head: 0, local: 1, remote: 2, tag: 3 };

// Actions for the selected commit, built from its refs and where HEAD is.
function commitActions(view, t, c, d) {
  const cur = view.refs?.current?.name, btns = [];
  const locals = c.refs.filter((r) => r.kind === "local" && !r.head);
  const localNames = new Set((view.refs?.local ?? []).map((b) => b.name));
  for (const r of locals.slice(0, 3)) btns.push(button(t, `ca-sw-${r.name}`, `Switch to ${r.name}`, (cx) => view.switchTo(r.name, cx), { kind: "primary", icon: "git-branch" }));
  for (const r of c.refs.filter((r) => r.kind === "remote").slice(0, 2)) {
    const short = r.name.slice(r.name.indexOf("/") + 1);
    if (localNames.has(short)) continue;
    btns.push(button(t, `ca-co-${r.name}`, `Check out ${short}`, (cx) => view.checkoutRemote(r.name, cx), { icon: "git-branch", tip: `New local branch ${short} tracking ${r.name}` }));
  }
  btns.push(button(t, "ca-branch", "New branch here…", (cx) => view.startCreate(c.hash, c.short, cx), { icon: "plus" }));
  if (c.hash !== view.refs?.head) {
    btns.push(button(t, "ca-detach", "Check out commit", (cx) => view.confirm(`Check out ${c.short}? HEAD will be detached (no branch).`, "Check out", (cx) => view.git("Check out " + c.short, [["switch", "--detach", c.hash]], cx), cx), { tip: "Detached HEAD: look around, then switch back to a branch" }));
    if (d && d.inHead === false && cur) btns.push(button(t, "ca-pick", `Cherry-pick onto ${cur}`, (cx) => view.confirm(`Apply ${c.short} "${c.subject}" on top of ${cur}?`, "Cherry-pick", (cx) => view.git("Cherry-pick " + c.short, [["cherry-pick", c.hash]], cx), cx)));
  }
  if (d && d.inHead && c.parents.length < 2 && cur) btns.push(button(t, "ca-revert", "Revert", (cx) => view.confirm(`Make a new commit on ${cur} that undoes ${c.short}?`, "Revert", (cx) => view.git("Revert " + c.short, [["revert", "--no-edit", c.hash]], cx), cx), { tip: "A new commit that undoes this one" }));
  btns.push(button(t, "ca-copy", "Copy hash", (cx) => view.copy(c.hash, cx)));
  return btns;
}

function renderDetail(view, t) {
  const c = view.graph.rows.find((r) => r.commit.hash === view.sel)?.commit, d = view.detail;
  if (!c) return div();
  const head = h_flex().h(32).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(11.5)
    .child(div().flex_none().font_family("JetBrains Mono").text_color(t.accent).child(c.short))
    .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${d.author || c.author}${d.date ? " · " + d.date : ""}`))
    .child(div().id("detail-close").size(22).flex_none().flex().items_center().justify_center().rounded(5).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Close (Esc)").on_click((_e, cx) => view.select(null, cx)).child("✕"));
  if (view.detailFile) {
    return v_flex().flex_1().min_h(0).child(head)
      .child(h_flex().id("detail-back").h(28).flex_none().px(10).gap(8).items_center().text_size(11.5).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { view.detailFile = null; cx.notify(); })
        .child(div().text_color(t.accent).child("← Files")).child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(view.detailFile)))
      .child(view.detailDiffLoading ? div().p(10).text_size(11.5).text_color(t.dim).child("Loading diff…") : diffView("detail-diff", view.detailDiff, t));
  }
  const body = (d.body ?? "").trim();
  const subject = body.split("\n")[0] || c.subject, rest = body.split("\n").slice(1).join("\n").trim();
  const refs = displayRefs(c.refs).sort((a, b) => kindRank[a.kind] - kindRank[b.kind]);
  const add = d.files.reduce((n, f) => n + f.add, 0), del = d.files.reduce((n, f) => n + f.del, 0);
  return v_flex().flex_1().min_h(0).child(head)
    .child(v_flex().id("detail-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(10).py(8).gap(8)
      .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(subject))
      .when(Boolean(rest), (e) => e.child(div().text_size(11.5).text_color(t.muted).max_h(120).overflow_hidden().child(rest)))
      .when(refs.length > 0, (e) => e.child(h_flex().flex_wrap().gap(4).children(refs.map((r) => badge(t, r, laneColor(t, view.graph.rows.find((x) => x.commit.hash === c.hash)?.col ?? 0))))))
      .when(c.parents.length > 1, (e) => e.child(div().text_size(11).text_color(t.dim).child(`Merge of ${c.parents.map((p) => p.slice(0, 7)).join(" + ")} · files shown against the first parent`)))
      .child(h_flex().flex_wrap().gap(5).children(commitActions(view, t, c, d)))
      .child(h_flex().gap(8).items_center().child(heading(t, "detail-files-h", "Files", d.loading ? "…" : d.files.length).px(0))
        .child(div().flex_1()).when(add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${add}`))).when(del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${del}`))))
      .child(v_flex().gap(1).text_size(12.5).children(d.files.slice(0, 500).map((f, i) => fileRow(t, `df-${i}`, f, false, (cx) => view.openCommitFile(f.path, cx))))));
}
