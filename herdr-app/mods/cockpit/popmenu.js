// What every cockpit right-click menu shares: the look (header, rows, separators, notes), its
// height (popups need one up front), and the actions on this computer (clipboard, Explorer,
// VS Code). Items: { id, icon, label, run(cx), danger?, wait? } | { sep: true } | { note: "text" }.
// The menu closes before an item runs; with `wait` (several awaited steps) it closes after.
// filemenu.js (files and changes) and ctxmenu.js (agents, consoles, spaces, repos, tasks) use it.

import { div, svg } from "gpui-kit";
import * as base from "gpui-base";
const { v_flex, h_flex } = base;
import * as herdr from "herdr";
const { props, closeOverlay, exec, notify, window } = herdr;
import { I, vscode } from "./lib.js";

export const closeSelf = () => { const o = props()?.overlay; if (o) closeOverlay(o); };
export const onWindows = () => window()?.platform === "windows";
export const win = (p) => p.replace(/\//g, "\\");
export const parent = (p) => p.replace(/[\\/][^\\/]*$/, "");
export const fileManager = () => (onWindows() ? "File Explorer" : window()?.platform === "macos" ? "Finder" : "file manager");
// PowerShell single-quoted literal (it also reads curly single quotes as quotes).
const psq = (s) => `'${s.replace(/['‘’‚‛]/g, "$&$&")}'`;

async function powershell(script) {
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 15000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`);
}

export async function copy(text) {
  if (onWindows()) return powershell(`Set-Clipboard -Value ${psq(text)}`);
  const r = await exec("sh", ["-c", 'printf %s "$1" | (pbcopy 2>/dev/null || wl-copy 2>/dev/null || xclip -selection clipboard)', "copy", text]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "no clipboard program");
}

export async function reveal(path, dir, missing) {
  if (window()?.platform === "macos") return exec("open", dir ? [path] : missing ? [parent(path)] : ["-R", path]);
  if (!onWindows()) return exec("xdg-open", [dir ? path : parent(path)]);
  // explorer /select,"<file>" must reach Explorer as one raw command line: Start-Process passes it as written.
  if (dir) return powershell(`Start-Process explorer.exe -ArgumentList ('"' + ${psq(win(path))} + '"')`);
  if (missing) return powershell(`Start-Process explorer.exe -ArgumentList ('"' + ${psq(win(parent(path)))} + '"')`);
  return powershell(`Start-Process explorer.exe -ArgumentList ('/select,"' + ${psq(win(path))} + '"')`);
}

export const openCode = (...args) => vscode(args);

// Height of the popup for these items (header + padding + rows).
export function menuHeight(list) {
  let h = 36;
  for (const it of list) h += it.sep ? 8 : it.note ? 26 : 29;
  return Math.min(h, 640);
}

let running = false;

export function renderMenu(t, id, title, list) {
  return v_flex().id(id).size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
    .child(div().px(8).pt(3).pb(5).text_size(11).text_color(t.dim).truncate().child(title || "?"))
    .children(list.map((it, i) => it.sep
      ? div().id(`${id}-sep-${i}`).my(3).h(1).flex_none().bg(t.border)
      : it.note
        ? div().px(8).py(4).text_size(11).text_color(t.dim).child(it.note)
        : h_flex().id(`${id}-${it.id}`).h(28).flex_none().px(8).gap(8).items_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => cx.spawn(async (cx) => {
            // A second click while a waiting item runs is ignored (the menu is still open).
            if (it.wait) { if (running) return; running = true; } else closeSelf();
            try { await it.run(cx); }
            catch (e) { notify({ title: `${it.label} failed`, body: String(e.message ?? e), level: "error", timeout: 6000 }); }
            finally { if (it.wait) { running = false; closeSelf(); } }
          }))
          .child(svg(I(it.icon ?? "terminal")).size(13).flex_none().text_color(it.danger ? t.ansi1 : t.muted))
          .child(div().flex_1().min_w(0).truncate().text_color(it.danger ? t.ansi1 : t.foreground).child(it.label))));
}
