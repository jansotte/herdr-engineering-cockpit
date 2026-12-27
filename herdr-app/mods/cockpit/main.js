// Engineering Cockpit: one mod, several parts. The layout places each part with
// { "mod": "cockpit", "props": { "part": "<name>" } }; opened as an overlay with
// props { part } it's a dialog (launch, scripts, keys), with none the agent overview.
// Every part fails on its own: an error shows a one-line notice in its place
// (with the reason), and the rest of the cockpit keeps working.

import { View, div } from "gpui-kit";
import * as herdr from "herdr";
import { brand, repos, agentsPart, usage } from "./sidebar.js";
import { tabs, workers, lead, status } from "./work.js";
import { context, workRepos } from "./panel.js";
import { overview, keysPart } from "./overview.js";
import { launch, scripts } from "./launch.js";
import { workflowPart } from "./workflow.js";
import { guide } from "./guide.js";
import { fileMenu } from "./filemenu.js";
import { ctxMenu } from "./ctxmenu.js";

const PARTS = { brand, repos, agents: agentsPart, usage, tabs, workers, lead, status, context, workrepos: workRepos, overview, launch, scripts, workflow: workflowPart, guide, keys: keysPart, filemenu: fileMenu, ctxmenu: ctxMenu };
const checking = () => (typeof herdr.checking === "function" ? herdr.checking() : false);

export default class Cockpit extends View {
  init(p, cx) {
    const name = p?.part ?? herdr.props?.()?.part;
    this.partName = PARTS[name] ? name : "overview";
    this.part = PARTS[this.partName];
    // A part's helpers (refresh, track, ...) become this copy's methods.
    for (const [k, v] of Object.entries(this.part)) if (typeof v === "function" && !["init", "render", "command"].includes(k)) this[k] = v;
    try { this.part.init?.call(this, cx); } catch (e) { this.failed = e; }
    // Key commands ("cockpit.<name>") reach every shown copy; each part takes its own.
    if (!checking() && typeof herdr.nextCommand === "function") cx.spawn(async (cx) => {
      for (;;) {
        const c = await herdr.nextCommand();
        // Touch cx first: a loop left over from an older build of this file ends here instead of acting.
        cx.notify();
        if (!this.part.command) continue;
        try { await this.part.command.call(this, c, cx); } catch (e) { console.log(`cockpit ${c}: ${e}`); }
        cx.notify();
      }
    });
  }

  render(cx) {
    try {
      if (this.failed) throw this.failed;
      const out = this.part.render.call(this, cx);
      this.lastError = null;
      return out ?? div();
    } catch (e) {
      // After a Herdr update an API this part relies on may have changed: say so, quietly.
      const msg = String(e?.message ?? e);
      if (msg !== this.lastError) { this.lastError = msg; console.log(`cockpit part ${this.partName} failed: ${msg}`); }
      let t = {};
      try { t = herdr.theme(); } catch {}
      return div().size_full().px(10).flex().items_center().bg(t.chrome ?? "#0c0d0f").text_size(11).text_color(t.dim ?? "#777777")
        .child(`Cockpit ${this.partName} unavailable: ${msg.slice(0, 160)}`);
    }
  }
}
