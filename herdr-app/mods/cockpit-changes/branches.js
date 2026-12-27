// The Changes panel's Branches view: local branches (upstream, ahead/behind), remote branches
// by remote, tags. Click a branch for its actions; double-click a local branch to switch to it.

import { div, svg } from "gpui-kit";
import { Input } from "gpui-base";
import { ago } from "./gitdata.js";
import { v_flex, h_flex, button, heading, I } from "./ui.js";

const CAP = 200;

function track(t, b) {
  const out = [];
  if (b.gone) out.push(div().flex_none().text_size(10.5).text_color(t.ansi1).child("upstream gone"));
  if (b.ahead) out.push(div().flex_none().text_size(11).text_color(t.ansi2).child(`↑${b.ahead}`));
  if (b.behind) out.push(div().flex_none().text_size(11).text_color(t.ansi1).child(`↓${b.behind}`));
  if (!b.upstream && !b.gone) out.push(div().flex_none().text_size(10.5).text_color(t.dim).child("local only"));
  return out;
}

function actionsFor(view, t, kind, b) {
  const cur = view.refs?.current?.name, btns = [];
  const showInGraph = button(t, `ba-graph`, "Show in graph", (cx) => view.showInGraph(b.hash, cx), { icon: "git-compare" });
  if (kind === "local" && b.current) {
    btns.push(button(t, "ba-pull", b.behind ? `Pull ↓${b.behind}` : "Pull", (cx) => view.pull(cx), { off: !b.upstream || b.gone, tip: b.upstream ? `Fast-forward from ${b.upstream}` : "No upstream" }));
    btns.push(button(t, "ba-push", b.ahead ? `Push ↑${b.ahead}` : "Push", (cx) => view.push(cx), { tip: b.upstream && !b.gone ? `To ${b.upstream}` : "Publish: push and set the upstream" }));
    btns.push(button(t, "ba-new", "New branch from here…", (cx) => view.startCreate(b.name, b.name, cx), { icon: "plus" }));
    btns.push(showInGraph);
  } else if (kind === "local") {
    btns.push(button(t, "ba-switch", "Switch", (cx) => view.switchTo(b.name, cx), { kind: "primary", icon: "git-branch" }));
    if (cur) {
      btns.push(button(t, "ba-merge", `Merge into ${cur}`, (cx) => view.confirm(`Merge ${b.name} into ${cur}?`, "Merge", (cx) => view.git(`Merge ${b.name}`, [["merge", "--no-edit", b.name]], cx), cx)));
      btns.push(button(t, "ba-rebase", `Rebase ${cur} onto it`, (cx) => view.confirm(`Rebase ${cur} onto ${b.name}? Your commits on ${cur} are replayed on top of ${b.name}.`, "Rebase", (cx) => view.git(`Rebase onto ${b.name}`, [["rebase", b.name]], cx), cx)));
    }
    btns.push(button(t, "ba-new", "New branch from it…", (cx) => view.startCreate(b.name, b.name, cx), { icon: "plus" }));
    btns.push(showInGraph);
    btns.push(button(t, "ba-delete", "Delete", (cx) => view.confirm(`Delete branch ${b.name}?`, "Delete", (cx) => view.git(`Delete ${b.name}`, [["branch", "-d", b.name]], cx), cx, true), { kind: "danger" }));
  } else if (kind === "remote") {
    const local = view.refs.local.find((l) => l.name === b.short);
    btns.push(local
      ? button(t, "ba-switch", `Switch to ${b.short}`, (cx) => view.switchTo(b.short, cx), { kind: "primary", icon: "git-branch" })
      : button(t, "ba-checkout", `Check out as ${b.short}`, (cx) => view.checkoutRemote(b.name, cx), { kind: "primary", icon: "git-branch", tip: `New local branch ${b.short} tracking ${b.name}` }));
    if (cur) btns.push(button(t, "ba-merge", `Merge into ${cur}`, (cx) => view.confirm(`Merge ${b.name} into ${cur}?`, "Merge", (cx) => view.git(`Merge ${b.name}`, [["merge", "--no-edit", b.name]], cx), cx)));
    btns.push(showInGraph);
  } else {
    btns.push(button(t, "ba-detach", "Check out", (cx) => view.confirm(`Check out tag ${b.name}? HEAD will be detached (no branch).`, "Check out", (cx) => view.git(`Check out ${b.name}`, [["switch", "--detach", b.name]], cx), cx)));
    btns.push(button(t, "ba-new", "New branch from it…", (cx) => view.startCreate(b.name, b.name, cx), { icon: "plus" }));
    btns.push(showInGraph);
  }
  return btns;
}

function branchRow(view, t, kind, b) {
  const id = `${kind}:${b.name}`, selected = view.bsel === id;
  const name = kind === "remote" ? b.short : b.name;
  return v_flex().id(`b-${id}`).flex_none().rounded(6).when(selected, (e) => e.bg(t.selected).pb(6))
    .child(h_flex().id(`bh-${id}`).h(kind === "local" ? 38 : 28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .when(!selected, (e) => e.hover((s) => s.bg(t.hover)))
      .on_click((e, cx) => {
        view.handle.focus();
        if (e.click_count >= 2 && kind === "local" && !b.current) { view.switchTo(b.name, cx); return; }
        view.bsel = selected ? null : id; cx.notify();
      })
      .child(div().w(14).flex_none().flex().justify_center()
        .child(kind === "local" && b.current ? div().size(8).rounded_full().bg(t.accent) : svg(I(kind === "tag" ? "circle-check" : "git-branch")).size(12).text_color(t.dim)))
      .child(v_flex().flex_1().min_w(0).justify_center()
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().min_w(0).truncate().text_size(12.5).text_color(b.current ? t.foreground : t.muted).when(b.current, (e) => e.font_semibold()).child(name))
          .when(kind === "local", (e) => e.children(track(t, b))))
        .when(kind === "local", (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(b.subject))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(b.at))))
    .when(selected, (e) => e.child(h_flex().flex_wrap().gap(5).px(8).pt(2).children(actionsFor(view, t, kind, b))));
}

export function renderBranches(view, t) {
  const r = view.refs;
  if (!r) return [div().p(12).text_size(12).text_color(t.dim).child("Reading branches…")];
  const q = view.filter.trim().toLowerCase();
  const match = (b) => !q || b.name.toLowerCase().includes(q);
  const local = r.local.filter(match), remote = r.remote.filter(match), tags = r.tags.filter(match);
  const byRemote = new Map();
  for (const b of remote) { if (!byRemote.has(b.remote)) byRemote.set(b.remote, []); byRemote.get(b.remote).push(b); }
  const folded = (k, dflt) => (q ? false : view.folds[k] ?? dflt);
  const toggle = (k, dflt) => (cx) => { view.folds[k] = !(view.folds[k] ?? dflt); cx.notify(); };
  const section = (kind, items) => items.slice(0, CAP).map((b) => branchRow(view, t, kind, b))
    .concat(items.length > CAP ? [div().px(10).py(4).text_size(11).text_color(t.dim).child(`${items.length - CAP} more: type to filter`)] : []);

  const creating = view.creating;
  const form = creating && v_flex().flex_none().mx(8).mt(8).p(8).gap(6).rounded(8).border_1().border_color(t.accent).bg(t.chrome)
    .child(div().text_size(11).text_color(t.dim).child(`New branch from ${creating.label}`))
    .child(h_flex().gap(6).items_center()
      .child(div().id("new-branch-name").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(6).border_1().border_color(t.input).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(view.nameInput).h_full().text_size(12).text_color(t.foreground)))
      .child(button(t, "new-create", view.createSwitch ? "Create & switch" : "Create", (cx) => view.create(cx), { kind: "primary", off: Boolean(view.nameError), h: 28 }))
      .child(button(t, "new-cancel", "Cancel", (cx) => { view.creating = null; cx.notify(); }, { h: 28 })))
    .child(h_flex().gap(8).items_center()
      .child(h_flex().id("new-switch").gap(6).items_center().cursor_pointer().text_size(11.5).text_color(t.muted)
        .on_click((_e, cx) => { view.createSwitch = !view.createSwitch; cx.notify(); })
        .child(div().size(12).rounded(3).border_1().border_color(t.input).flex().items_center().justify_center().when(view.createSwitch, (e) => e.bg(t.accent).border_color(t.accent))
          .when(view.createSwitch, (e) => e.child(svg(I("check")).size(10).text_color(t.accent_foreground))))
        .child("Switch to it"))
      .child(div().flex_1())
      .when(Boolean(view.nameError) && Boolean(view.newName), (e) => e.child(div().text_size(11).text_color(t.ansi1).child(view.nameError))));

  const filterBar = h_flex().h(36).flex_none().px(8).gap(6).items_center().border_b(1).border_color(t.border)
    .child(h_flex().id("branch-filter").flex_1().min_w(0).h(26).px(8).gap(6).items_center().rounded(6).border_1().border_color(view.filterFocused ? t.accent : t.border).cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg(I("search")).size(12).flex_none().text_color(t.dim))
      .child(Input.new(view.filterInput).h_full().flex_1().text_size(12).text_color(t.foreground)))
    .child(button(t, "branch-new", "New branch", (cx) => view.startCreate(r.current?.name ?? "HEAD", r.current?.name ?? "HEAD", cx), { icon: "plus", h: 26 }));

  const rows = [heading(t, "h-local", "Local", local.length), ...section("local", local)];
  if (!local.length) rows.push(div().px(10).py(2).text_size(11.5).text_color(t.dim).child(q ? "No match" : "No branches yet"));
  for (const [name, items] of byRemote) {
    const k = `remote:${name}`, f = folded(k, false);
    rows.push(heading(t, `h-${k}`, `Remote ${name}`, items.length, { folded: f, onToggle: toggle(k, false) }).mt(6));
    if (!f) rows.push(...section("remote", items));
  }
  if (tags.length) {
    const f = folded("tags", true);
    rows.push(heading(t, "h-tags", "Tags", tags.length, { folded: f, onToggle: toggle("tags", true) }).mt(6));
    if (!f) rows.push(...section("tag", tags));
  }
  const list = v_flex().id("branch-list").flex_1().min_h(0).overflow_y_scrollbar().px(4).py(4).gap(1).children(rows);
  return [filterBar, ...(form ? [form] : []), list];
}
