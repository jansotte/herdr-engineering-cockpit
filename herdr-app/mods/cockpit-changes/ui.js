// Pieces the Changes panel's three views share: the diff viewer, buttons, section headings.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { settings } from "herdr";

export const I = (name) => `mods/cockpit/icons/${name}.svg`;
export const stop = (_e, cx) => cx.stop_propagation();

const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}ᄀ-ᅟ⺀-꓏가-힣︐-︙︰-﹯！-｠￠-￦]/gu;

// Keep room for spacing marks and give wide glyphs at least two columns.
function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) if (glyph.length === 1) columns++;
  return columns;
}

// The diff was laid out for 11px text: 20px rows, 7px characters.
export const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.64;

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

// Numbers each diff line once, so a frame only draws the rows on screen.
export function diffModel(lines) {
  let old = 0, next = 0;
  const rows = lines.slice(0, 1500).map((raw) => {
    const line = raw.length > 4000 ? raw.slice(0, 4000) + "… (line truncated)" : raw;
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
  return {
    rows,
    longest: Math.max(0, ...rows.map((row) => displayColumns(row.text))),
    gutterChars: Math.max(4, String(Math.max(0, ...rows.map((row) => row.number ?? 0))).length),
  };
}
export const emptyDiff = () => diffModel([]);

// `git diff` / `git show` output from its first hunk on.
export function hunks(stdout, binary) {
  const all = stdout.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
  return first < 0 ? [binary ? "Binary file changed" : "No text diff available"] : all.slice(first);
}

const gutter = (model, size) => Math.ceil(model.gutterChars * charWidth(size)) + 2;

function diffRow(model, { kind, number, text }, t, size) {
  const height = rowHeight(size);
  if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
  return h_flex().w_full().h(height).flex_none().gap(10).when(kind === "+", (e) => e.bg(t.ansi2 + "18")).when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
    .child(div().w(gutter(model, size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
    .child(div().flex_1().min_w(0).truncate().child(text));
}

// A scrollable diff (both ways), only the rows on screen drawn.
export function diffView(id, model, t) {
  const size = settings().font_size;
  return div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
    .child(div().id(`${id}-x`).size_full().overflow_x_scrollbar()
      .child(div().w_full().min_w(Math.max(300, model.longest * charWidth(size) + gutter(model, size) + 20)).h_full()
        .child(v_virtual_list(id, model.rows.length, rowHeight(size), (i) => String(i),
          (range) => model.rows.slice(range.start, range.end).map((row) => diffRow(model, row, t, size))).size_full())))
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

// A small text button. kind: "primary" | "danger" | undefined; off: drawn but does nothing.
export function button(t, id, label, action, { kind, off = false, tip, icon, h = 24 } = {}) {
  const bg = off ? t.raised : kind === "primary" ? t.solid : kind === "danger" ? t.ansi1 + "26" : t.raised;
  const fg = off ? t.dim : kind === "primary" ? t.solid_foreground : kind === "danger" ? t.ansi1 : t.foreground;
  return h_flex().id(id).h(h).px(8).gap(5).flex_none().items_center().rounded(6).text_size(11.5).bg(bg).text_color(fg)
    .border_1().border_color(kind === "danger" && !off ? t.ansi1 + "66" : kind === "primary" && !off ? t.solid : t.border)
    .when(!off, (e) => e.cursor_pointer().hover((s) => s.opacity(0.85)))
    .when(Boolean(tip), (e) => e.tooltip(tip))
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => { cx.stop_propagation(); if (!off) action(cx); })
    .when(Boolean(icon), (e) => e.child(svg(I(icon)).size(12).flex_none()))
    .child(label);
}

// "LOCAL · 4" with an optional fold chevron.
export function heading(t, id, text, count, { folded, onToggle } = {}) {
  return h_flex().id(id).h(26).flex_none().px(8).gap(6).items_center().text_size(10.5).text_color(t.dim)
    .when(Boolean(onToggle), (e) => e.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => onToggle(cx)))
    .when(Boolean(onToggle), (e) => e.child(svg(I(folded ? "chevron-right" : "chevron-down")).size(11).flex_none()))
    .child(text.toUpperCase())
    .when(count != null, (e) => e.child(div().text_color(t.dim).child(`· ${count}`)));
}

export const statusColor = (t, s) => (s === "A" ? t.ansi2 : s === "D" || s === "U" ? t.ansi1 : t.blocked);

export function fileRow(t, id, f, selected, onClick, onRight) {
  const parts = f.path.split("/"), name = parts.pop();
  return h_flex().id(id).h(26).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
    .when(selected, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx))
    .when(Boolean(onRight), (e) => e.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); onRight(cx); }))
    .child(div().w(14).flex_none().text_size(11).text_color(statusColor(t, f.status)).child(f.status))
    .child(h_flex().flex_1().min_w(0).child(div().text_color(t.dim).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name)))
    .when(f.add > 0, (e) => e.child(div().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
    .when(f.del > 0, (e) => e.child(div().text_size(11).text_color(t.ansi1).child(`−${f.del}`)));
}

// A draggable divider between two stacked areas (see Changes.drag in main.js).
export function divider(view, t, key) {
  const dragging = view.drag?.key === key;
  return div().id(`split-${key}`).h(9).flex_none().relative().cursor_row_resize().hover((s) => s.bg(t.hover))
    .on_mouse_down("left", (e, cx) => {
      cx.stop_propagation();
      if (e.click_count >= 2) { view.drag = null; view.setSize(key, null); cx.notify(); return; }
      view.drag = { key, y: e.position.y, h: view.boxH[key] ?? view.sizes[key] ?? 120 };
      cx.notify();
    })
    .child(div().absolute().left(0).right(0).top(4).h(1).bg(dragging ? t.accent : t.border))
    .child(h_flex().absolute().left(0).right(0).top(3).h(3).justify_center().child(div().w(28).h(3).rounded(2).bg(dragging ? t.accent : t.input)));
}

export { v_flex, h_flex };
