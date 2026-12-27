// Right-click menu for a file or folder in the cockpit's Files and Changes panels
// (mods/cockpit-files, mods/cockpit-changes). Opened as a pointer popup with
// props { part: "filemenu", path (absolute), rel (relative to the repository or folder shown),
//         root (that folder), dir, missing (deleted file), on (the machine, null here) }.
// Explorer, VS Code and the clipboard only work for files on this computer.

import * as herdr from "herdr";
const { theme, props, run } = herdr;
import { renderMenu, copy, reveal, openCode, parent, win, onWindows, fileManager } from "./popmenu.js";

function items(p) {
  const local = !p.on;
  const folder = p.dir ? p.path : parent(p.path);
  const fm = fileManager();
  const list = [];
  if (local) {
    list.push({ id: "reveal", icon: "folder", label: p.dir ? `Open in ${fm}` : p.missing ? `Open its folder in ${fm}` : `Reveal in ${fm}`, run: () => reveal(p.path, p.dir, p.missing) });
    if (!p.missing) list.push({ id: "code", icon: "vscode", label: "Open in VS Code", run: () => openCode(...(p.dir || !p.root ? [p.path] : [p.root, p.path])) });
  }
  list.push({ id: "term", icon: "terminal", label: "New terminal here", run: async () => run("terminal.open", { folder, place: "tab" }) });
  list.push({ sep: true });
  if (local) {
    list.push({ id: "copy", icon: "file-text", label: "Copy path", run: () => copy(onWindows() ? win(p.path) : p.path) });
    if (p.rel) list.push({ id: "copy-rel", icon: "file-text", label: "Copy relative path", run: () => copy(p.rel) });
  } else {
    list.push({ note: `On ${p.on}: Explorer, VS Code and copying work only for this computer` });
  }
  return list;
}

export const fileMenu = {
  init() {},

  render() {
    const p = props() ?? {};
    const name = (p.rel || p.path || "").split(/[\\/]/).pop();
    return renderMenu(theme(), "filemenu", name, items(p));
  },
};
