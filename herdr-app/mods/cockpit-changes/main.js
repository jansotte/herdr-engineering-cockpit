import { View, div, svg } from "gpui-kit";
import { InputState, Input, Scrollbar, VirtualListScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, openOverlay, nextCommand, checking, shared, window as hostWindow } from "herdr";
import * as G from "./gitdata.js";
import { v_flex, h_flex, I, stop, button, diffModel, emptyDiff, hunks, diffView, fileRow, divider } from "./ui.js";
import { renderGraph } from "./graph.js";
import { renderBranches } from "./branches.js";

// Engineering Cockpit's Changes panel. Started as Herdr's Changes (mod.clone of "changes" 0.1.17);
// now three views, switched in its header:
// - Changes: the working tree's changed files and their diff, and a commit box. A divider between
//   the list and the diff sizes the list (remembered; double-click: automatic). Right-click a file
//   for its menu (mods/cockpit/filemenu.js).
// - Graph: every branch's commits in lanes (graph.js); a commit's message, files, diffs, actions.
// - Branches: local, remote and tags with upstream and ahead/behind (branches.js); switch, merge,
//   rebase, create, delete.
// A toolbar (Graph, Branches) fetches, pulls, pushes and stashes. Anything that isn't easily
// undone asks first; git's own errors show at the bottom, with a fix to try when there's an
// obvious one (stash and retry, pull with rebase, ...).
const LIST_KEY = "list-height", GRAPH_KEY = "graph-height", MODES = ["changes", "graph", "branches"];
function fileMenu(spec) {
  const local = !spec.on, items = local ? 3 + (spec.missing ? 0 : 1) + (spec.rel ? 1 : 0) : 1;
  openOverlay({ mod: "cockpit", kind: "popup", width: 250, height: 38 + 7 + 10 + items * 29 + (local ? 0 : 34), props: { part: "filemenu", ...spec } });
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  // Several repositories in the tab: the one picked in the panel's switcher (mods/cockpit/panel.js).
  const tab = space?.tabs.find((x) => x.active)?.id;
  const pick = shared("cockpit.work")?.tabs?.[tab] ? shared("cockpit.pick")?.[tab] : null;
  if (pick) return { cwd: pick.cwd, on: pick.on ?? null };
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}
const key = () => JSON.stringify(location());
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const countLines = (text) => text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
const lastLines = (text, n = 4) => (text ?? "").trim().split("\n").filter((l) => l.trim() && !/^hint:/.test(l)).slice(-n).join("\n");
// A repository mid-operation, from the files git leaves in its folder.
const STATES = [["rebase-merge/head-name", "rebase"], ["rebase-apply/head-name", "rebase"], ["MERGE_HEAD", "merge"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"]];

export default class Changes extends View {
  init(_props, cx) {
    this.files = []; this.diff = emptyDiff(); this.message = ""; this.handle = cx.focus_handle();
    this.mode = MODES.includes(localStorage.getItem("mode")) ? localStorage.getItem("mode") : "changes";
    this.sizes = { changes: Number(localStorage.getItem(LIST_KEY)) || null, graph: Number(localStorage.getItem(GRAPH_KEY)) || null };
    this.boxH = {};
    this.graph = { rows: [], width: 1, sig: null, all: localStorage.getItem("graph-all") !== "false", limit: 400, more: false, loading: false, error: null };
    this.graphScroll = VirtualListScrollHandle.new();
    this.refs = null; this.remotes = []; this.stashes = 0; this.state = null;
    this.folds = {}; this.filter = ""; this.bsel = null; this.createSwitch = true;

    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim());
      this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });

    this.filterInput = InputState.new({ placeholder: "Filter branches" });
    this.filterInput.on("change", (_e, cx) => { this.filter = this.filterInput.value(); cx.notify(); });
    this.filterInput.on("focus", (_e, cx) => { this.filterFocused = true; cx.notify(); });
    this.filterInput.on("blur", (_e, cx) => { this.filterFocused = false; cx.notify(); });

    this.nameInput = InputState.new({ placeholder: "new-branch-name" });
    this.nameInput.on("change", (_e, cx) => { this.newName = this.nameInput.value(); this.nameError = this.checkName(this.newName.trim()); cx.notify(); });
    this.nameInput.on("submit", (_e, cx) => this.create(cx));
    this.nameInput.on("focus", (_e, cx) => { this.nameFocused = true; cx.notify(); });
    this.nameInput.on("blur", (_e, cx) => { this.nameFocused = false; cx.notify(); });

    this.refresh(cx);
    cx.timer.every(10000, (cx) => this.refresh(cx));
    // Keys (keys.json "cockpit-changes.<command>"): changes, graph, branches, fetch, pull, push, new-branch, next, prev.
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        cx.notify(); // a loop left over from an older build of this file ends here
        this.command(String(c ?? ""), cx);
        cx.notify();
      }
    });
  }

  command(c, cx) {
    if (MODES.includes(c)) return this.setMode(c, cx);
    if (c === "fetch") return this.fetch(cx);
    if (c === "pull") return this.pull(cx);
    if (c === "push") return this.push(cx);
    if (c === "next" || c === "prev") { if (this.mode !== "graph") this.setMode("graph", cx); return this.moveSelection(c === "next" ? 1 : -1, cx); }
    if (c === "new-branch") return this.startCreate(this.refs?.current?.name ?? "HEAD", this.refs?.current?.name ?? "HEAD", cx);
  }

  // ---- sizes (the dividers) -------------------------------------------------------------

  room(k) { return (this.height ?? 600) - (k === "changes" ? 42 + 53 + 60 : 42 + 36 + 9 + 120); }

  setSize(k, v) {
    this.sizes[k] = v;
    const storeKey = k === "changes" ? LIST_KEY : GRAPH_KEY;
    if (v) localStorage.setItem(storeKey, String(v)); else localStorage.removeItem(storeKey);
  }

  // The drag follows the pointer anywhere over the panel.
  dragTo(y, cx) {
    if (!this.drag) return;
    const k = this.drag.key;
    this.sizes[k] = Math.round(Math.max(44, Math.min(this.room(k), this.drag.h + y - this.drag.y)));
    cx.notify();
  }

  endDrag(cx) {
    if (!this.drag) return;
    const k = this.drag.key;
    this.drag = null;
    this.setSize(k, this.sizes[k]);
    cx.notify();
  }

  // ---- loading ----------------------------------------------------------------------------

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await watchFolder(root);
          if (this.watched === root) this.refresh(cx);
        }
      } catch { this.watched = null; }
    });
  }

  // One visit to a folder: results from an earlier visit to the same folder are stale too.
  current(context) {
    return this.context === context && key() === context.key;
  }

  readGit(args) { return exec("git", [...READ, ...args], { cwd: this.root, on: this.on }); }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    if (next !== this.context?.key) {
      this.context = { key: next }; this.root = null; this.files = []; this.open = null;
      this.diff = emptyDiff(); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.closed = false; this.limited = false;
      this.loading = false; this.again = false;
      this.refs = null; this.remotes = []; this.stashes = 0; this.state = null; this.refSig = null;
      this.graph = { ...this.graph, rows: [], width: 1, sig: null, limit: 400, more: false, loading: false, error: null };
      this.sel = null; this.detail = null; this.detailFile = null; this.bsel = null; this.creating = null; this.ask = null; this.result = null; this.pendingReveal = null;
    }
    // A load left behind in another folder (a slow git, a read that never ends) must not hold this one.
    if (!cwd || this.busy) return;
    if (this.loading) { this.again = true; return; }
    const context = this.context;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context)) return;
        if (top.code !== 0) { this.root = null; this.files = []; this.diff = emptyDiff(); this.open = null; this.refs = null; this.error = "Not a git repository"; return; }
        const root = top.stdout.trim(), git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
        const status = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]);
        if (status.code !== 0) throw new Error(status.stderr);
        const head = await git(["rev-parse", "--verify", "HEAD"]);
        const stats = {};
        const results = head.code === 0 ? [await git(["diff", "HEAD", "--numstat", "-z", "--no-renames"])] : [await git(["diff", "--cached", "--numstat", "-z", "--no-renames"]), await git(["diff", "--numstat", "-z", "--no-renames"])];
        for (const result of results) {
          if (result.code !== 0) throw new Error(result.stderr);
          for (const [path, s] of Object.entries(G.parseNumstat(result.stdout))) {
            const old = stats[path] ?? { add: 0, del: 0 };
            stats[path] = { add: old.add + s.add, del: old.del + s.del, binary: s.binary };
          }
        }
        const files = [];
        const entries = status.stdout.split("\0").filter(Boolean);
        for (const entry of entries.slice(0, 1000)) {
          const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
          const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
          const s = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
          const stat = stats[path] ?? { add: 0, del: 0 };
          files.push({ path, status: s, fresh, ...stat });
        }
        if (!this.current(context)) return;
        this.root = root; this.on = on; this.hasHead = head.code === 0; this.files = files; this.limited = entries.length > 1000; this.error = null;
        this.watch(root, cx);
        await this.loadRefs(git, on, context);
        if (this.mode === "graph" && this.current(context)) await this.loadGraph(git, context);
        if (this.open && !files.some((f) => f.path === this.open)) { this.open = null; this.diff = emptyDiff(); }
        // The first file's diff shows until you pick another.
        if (!this.open && !this.closed && files.length) this.open = files[0].path;
        if (this.open) {
          try { await this.load(this.open, context); }
          catch { if (this.current(context)) this.diff = diffModel(["Cannot preview this diff (too large or unreadable)"]); }
        }
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) {
          this.loading = false;
          if (this.again) { this.again = false; this.refresh(cx); }
        }
        cx.notify();
      }
    });
  }

  // Branches, tags, upstreams, stashes, remotes, and whether a merge or rebase is under way.
  async loadRefs(git, on, context) {
    const [refs, head, stash, remotes, gitdir] = await Promise.all([
      git(G.refArgs()), git(["rev-parse", "--verify", "-q", "HEAD"]), git(["stash", "list", "--format=%h"]), git(["remote"]), git(["rev-parse", "--absolute-git-dir"]),
    ]);
    if (!this.current(context) || refs.code !== 0) return;
    const parsed = G.parseRefs(refs.stdout);
    parsed.head = head.code === 0 ? head.stdout.trim() : null;
    let state = null;
    const dir = gitdir.stdout.trim();
    if (gitdir.code === 0 && dir) {
      for (const [file, name] of STATES) {
        if ((await readTextFile(`${dir}/${file}`, { on }).catch(() => null)) !== null) { state = name; break; }
      }
    }
    if (!this.current(context)) return;
    this.refs = parsed; this.state = state;
    this.stashes = stash.code === 0 ? stash.stdout.split("\n").filter(Boolean).length : 0;
    this.remotes = remotes.code === 0 ? remotes.stdout.split("\n").map((s) => s.trim()).filter(Boolean) : [];
    this.refSig = `${refs.stdout}|${parsed.head}`;
  }

  async loadGraph(git, context) {
    const g = this.graph, sig = `${this.refSig}|${g.all}|${g.limit}`;
    if (sig === g.sig) return;
    if (!this.refs?.head) { Object.assign(g, { rows: [], width: 1, sig, more: false, error: null }); return; }
    g.loading = true;
    const r = await git(G.logArgs({ all: g.all, limit: g.limit + 1 }));
    if (!this.current(context)) return;
    g.loading = false;
    if (r.code !== 0) { Object.assign(g, { rows: [], sig, error: lastLines(r.stderr) || "git log failed" }); return; }
    const commits = G.parseLog(r.stdout), more = commits.length > g.limit;
    const { rows, width } = G.layoutGraph(commits.slice(0, g.limit));
    Object.assign(g, { rows, width, sig, more, error: null });
    if (this.sel && !rows.some((x) => x.commit.hash === this.sel)) { this.sel = null; this.detail = null; this.detailFile = null; }
    if (this.pendingReveal) this.reveal(this.pendingReveal);
  }

  async load(path, context) {
    const file = this.files.find((f) => f.path === path), root = this.root, on = this.on;
    if (!file) return;
    let lines;
    if (file.fresh || (!this.hasHead && file.status === "A")) {
      const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
      if (text === null) lines = ["Cannot preview this file (binary, too large, or unreadable)"];
      else if (text.includes("\0")) lines = ["Binary file · no text diff"];
      else {
        file.add = countLines(text);
        lines = [`@@ -0,0 +1,${file.add} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1500).map(l => `+${l}`)];
      }
    } else {
      const r = await exec("git", [...READ, "diff", ...(this.hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], { cwd: root, on });
      if (r.code !== 0) throw new Error(r.stderr);
      lines = hunks(r.stdout, file.binary);
    }
    if (this.current(context) && this.open === path) this.diff = diffModel(lines);
  }

  pick(path, cx) {
    this.open = this.open === path ? null : path; this.diff = emptyDiff(); this.note = null;
    this.closed = !this.open;
    const context = this.context;
    if (this.open) cx.spawn(async (cx) => {
      try { await this.load(path, context); }
      catch (e) { if (this.current(context) && this.open === path) this.note = `Cannot preview this diff (too large or unreadable): ${e}`; }
      cx.notify();
    });
    cx.notify();
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || this.busy || this.loading || this.context?.key !== key()) return;
    const root = this.root, on = this.on, context = this.context, message = this.message.trim();
    this.busy = true; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const args of [["add", "-A"], ["commit", "-m", message]]) {
          const r = await exec("git", args, { cwd: root, on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
        }
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (e) { if (this.current(context)) this.note = `Commit failed: ${e}`; }
      finally { this.busy = false; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  // ---- views and selection ----------------------------------------------------------------

  setMode(mode, cx) {
    if (this.mode === mode) return;
    this.mode = mode; localStorage.setItem("mode", mode);
    this.ask = null;
    this.refresh(cx);
    cx.notify();
  }

  setGraphAll(all, cx) {
    this.graph.all = all; this.graph.limit = 400; localStorage.setItem("graph-all", String(all));
    this.refresh(cx); cx.notify();
  }

  loadMore(cx) { this.graph.limit += 400; this.refresh(cx); cx.notify(); }

  // Select a commit in the graph and read its message, files and whether HEAD contains it.
  select(hash, cx) {
    if (hash === this.sel && hash) return;
    this.sel = hash; this.detailFile = null;
    if (!hash) { this.detail = null; cx.notify(); return; }
    const c = this.graph.rows.find((r) => r.commit.hash === hash)?.commit;
    if (!c) { this.detail = null; cx.notify(); return; }
    this.detail = { hash, files: [], loading: true, body: c.subject, author: c.author, date: "", inHead: null };
    const context = this.context, hasHead = Boolean(this.refs?.head);
    cx.spawn(async (cx) => {
      try {
        const [info, nums, names, anc] = await Promise.all([
          this.readGit(["show", "-s", "--date=format:%Y-%m-%d %H:%M", "--format=%an%x1f%ad%x1f%B", hash]),
          this.readGit(["show", "--format=", "--numstat", "-z", "--no-renames", "--diff-merges=first-parent", hash]),
          this.readGit(["show", "--format=", "--name-status", "-z", "--no-renames", "--diff-merges=first-parent", hash]),
          hasHead ? this.readGit(["merge-base", "--is-ancestor", hash, "HEAD"]) : Promise.resolve(null),
        ]);
        if (this.sel !== hash || !this.current(context)) return;
        const [author, date, ...body] = info.stdout.split("\x1f");
        const stats = G.parseNumstat(nums.stdout);
        const files = G.parseNameStatus(names.stdout).map((f) => ({ ...f, ...(stats[f.path] ?? { add: 0, del: 0 }) }));
        this.detail = { hash, files, loading: false, author: (author ?? "").trim(), date: date ?? "", body: body.join("\x1f"), inHead: anc ? anc.code === 0 : null };
      } catch (e) {
        if (this.sel === hash) this.detail = { ...this.detail, loading: false, body: `Cannot read this commit: ${e}` };
      }
      cx.notify();
    });
    cx.notify();
  }

  openCommitFile(path, cx) {
    const hash = this.sel, file = this.detail?.files.find((f) => f.path === path);
    if (!hash) return;
    this.detailFile = path; this.detailDiff = emptyDiff(); this.detailDiffLoading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await this.readGit(["show", "--format=", "--no-color", "--no-ext-diff", "--no-textconv", "--diff-merges=first-parent", hash, "--", path]);
        if (this.sel === hash && this.detailFile === path) this.detailDiff = diffModel(r.code === 0 ? hunks(r.stdout, file?.binary) : [lastLines(r.stderr) || "No diff"]);
      } catch (e) { if (this.detailFile === path) this.detailDiff = diffModel([`Cannot read this diff: ${e}`]); }
      this.detailDiffLoading = false;
      cx.notify();
    });
    cx.notify();
  }

  // Select a commit and scroll the graph to it (it may only be in the graph after a load).
  reveal(hash, cx) {
    const i = this.graph.rows.findIndex((r) => r.commit.hash === hash);
    this.pendingReveal = null;
    if (i < 0) {
      this.result = { ok: false, text: "Not in the graph", detail: `${hash.slice(0, 7)} isn't among the ${this.graph.rows.length} commits shown${this.graph.all ? "" : " (only what HEAD reaches is shown: switch to All)"}.` };
      return;
    }
    this.graphScroll.scroll_to_item(i, "center");
    if (cx) this.select(hash, cx);
    else this.pendingSelect = hash;
  }

  showInGraph(hash, cx) {
    this.setMode("graph", cx);
    if (this.graph.sig && this.graph.rows.some((r) => r.commit.hash === hash)) this.reveal(hash, cx);
    else this.pendingReveal = hash;
    cx.notify();
  }

  moveSelection(by, cx) {
    const rows = this.graph.rows;
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.commit.hash === this.sel);
    const next = Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + by));
    this.graphScroll.scroll_to_item(next);
    this.select(rows[next].commit.hash, cx);
  }

  // ---- operations -----------------------------------------------------------------------

  checkName(name) {
    const bad = G.badBranchName(name);
    if (bad) return bad;
    if (this.refs?.local.some((b) => b.name === name)) return "A branch with this name exists";
    return null;
  }

  confirm(text, label, run, cx, danger = false) {
    this.ask = { text, label, run, danger };
    this.handle.focus();
    cx.notify();
  }

  // Runs git steps in order (a step can also be an async check that throws). Stops at the first
  // failure and shows git's message, with fixes when there's an obvious one.
  git(label, steps, cx, { network = false } = {}) {
    if (!this.root || this.busy) return;
    const root = this.root, on = this.on, context = this.context;
    this.busy = true; this.op = label; this.result = null; this.ask = null;
    cx.spawn(async (cx) => {
      let out = "";
      try {
        for (const step of steps) {
          if (typeof step === "function") { await step(root, on); continue; }
          const r = await exec("git", step, { cwd: root, on, timeout: network ? 180000 : 60000 });
          out = `${r.stdout}\n${r.stderr}`.trim();
          if (r.code !== 0) throw new Error(lastLines(out, 6) || `git ${step[0]}: exit ${r.code}`);
        }
        if (this.current(context)) this.result = { ok: true, text: `${label}: done`, detail: lastLines(out, 2) };
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (this.current(context)) this.result = { ok: false, text: `${label} failed`, detail: msg, fixes: this.fixesFor(label, steps, msg) };
      } finally {
        this.busy = false; this.op = null;
        const r = this.result;
        if (r?.ok) cx.timer.after(5000, (cx) => { if (this.result === r) { this.result = null; cx.notify(); } });
        this.refresh(cx);
        cx.notify();
      }
    });
    cx.notify();
  }

  fixesFor(label, steps, msg) {
    const first = steps.find((s) => Array.isArray(s)) ?? [];
    const fixes = [];
    if (/would be overwritten|commit your changes or stash them/i.test(msg) && ["switch", "checkout", "merge", "rebase", "pull", "cherry-pick"].includes(first[0]))
      fixes.push({ label: "Stash my changes and retry", run: (cx) => this.git(label, [["stash", "push", "-u", "-m", `cockpit: before ${label}`], ...steps], cx, { network: first[0] === "pull" }) });
    if (/Not possible to fast-forward|divergent branches|diverged/i.test(msg)) {
      fixes.push({ label: "Pull with rebase", run: (cx) => this.git("Pull (rebase)", [["pull", "--rebase"]], cx, { network: true }) });
      fixes.push({ label: "Pull with merge", run: (cx) => this.git("Pull (merge)", [["pull", "--no-rebase", "--no-edit"]], cx, { network: true }) });
    }
    if (/not fully merged/i.test(msg) && first[0] === "branch" && first[1] === "-d") {
      const name = first[2];
      fixes.push({ label: "Delete anyway", kind: "danger", run: (cx) => this.confirm(`${name} has commits that aren't merged anywhere. Delete it and lose them?`, "Delete anyway", (cx) => this.git(`Delete ${name}`, [["branch", "-D", name]], cx), cx, true) });
    }
    if (/\[rejected\]|fetch first|non-fast-forward/i.test(msg) && first[0] === "push")
      fixes.push({ label: "Pull with rebase, then push", run: (cx) => this.git("Pull and push", [["pull", "--rebase"], ["push"]], cx, { network: true }) });
    return fixes;
  }

  switchTo(name, cx) { this.git(`Switch to ${name}`, [["switch", name]], cx); }

  checkoutRemote(remoteRef, cx) {
    const short = remoteRef.slice(remoteRef.indexOf("/") + 1);
    if (this.refs?.local.some((b) => b.name === short)) return this.switchTo(short, cx);
    this.git(`Check out ${short}`, [["switch", "-c", short, "--track", remoteRef]], cx);
  }

  fetch(cx) { this.git("Fetch", [["fetch", "--all", "--prune"]], cx, { network: true }); }
  pull(cx) { this.git("Pull", [["pull", "--ff-only"]], cx, { network: true }); }

  push(cx) {
    const cur = this.refs?.current;
    if (!cur) { this.result = { ok: false, text: "Push", detail: "HEAD is detached: switch to a branch first." }; cx.notify(); return; }
    if (cur.upstream && !cur.gone) return this.git(`Push ${cur.name}`, [["push"]], cx, { network: true });
    const remote = this.remotes.includes("origin") ? "origin" : this.remotes[0];
    if (!remote) { this.result = { ok: false, text: "Push", detail: "This repository has no remote (git remote add origin <url>)." }; cx.notify(); return; }
    this.confirm(`Publish ${cur.name} to ${remote}? It becomes ${remote}/${cur.name} and the upstream of ${cur.name}.`, "Publish",
      (cx) => this.git(`Publish ${cur.name}`, [["push", "-u", remote, "HEAD"]], cx, { network: true }), cx);
  }

  stash(cx) {
    if (!this.files.length) { this.result = { ok: false, text: "Stash", detail: "No changes to stash." }; cx.notify(); return; }
    const when = new Date().toISOString().slice(0, 16).replace("T", " ");
    this.git("Stash", [["stash", "push", "-u", "-m", `cockpit ${when}`]], cx);
  }

  pop(cx) { this.git("Pop stash", [["stash", "pop"]], cx); }

  startCreate(base, label, cx) {
    this.creating = { base, label };
    this.nameInput.set_value(""); this.newName = ""; this.nameError = this.checkName("");
    if (this.mode !== "branches") this.setMode("branches", cx);
    this.nameInput.focus();
    cx.notify();
  }

  create(cx) {
    const name = (this.newName ?? "").trim(), c = this.creating;
    if (!c || this.checkName(name)) return;
    this.creating = null;
    this.bsel = `local:${name}`;
    this.git(`Create ${name}`, [this.createSwitch ? ["switch", "-c", name, c.base] : ["branch", name, c.base]], cx);
  }

  // Merge, rebase, cherry-pick or revert under way: continue (after staging) or abort.
  continueOp(cx) {
    const s = this.state;
    const markers = async (root, on) => {
      const r = await exec("git", [...READ, "diff", "--check"], { cwd: root, on });
      const left = r.stdout.split("\n").filter((l) => /conflict marker/i.test(l));
      if (left.length) throw new Error(`Conflict markers are still in:\n${left.slice(0, 4).join("\n")}`);
    };
    this.confirm(`Stage every changed file and continue the ${s}?`, `Continue ${s}`,
      (cx) => this.git(`Continue ${s}`, [markers, ["add", "-A"], ["-c", "core.editor=true", s, "--continue"]], cx), cx);
  }

  abortOp(cx) {
    const s = this.state;
    this.confirm(`Abort the ${s}? The branch goes back to where it was before; resolutions made so far are lost.`, `Abort ${s}`, (cx) => this.git(`Abort ${s}`, [[s, "--abort"]], cx), cx, true);
  }

  async copy(text, cx) {
    try {
      const platform = hostWindow()?.platform;
      const r = platform === "windows"
        ? await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Set-Clipboard -Value '${text.replace(/'/g, "''")}'`], { timeout: 15000 })
        : await exec("sh", ["-c", 'printf %s "$1" | (pbcopy 2>/dev/null || wl-copy 2>/dev/null || xclip -selection clipboard)', "copy", text]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
      this.result = { ok: true, text: `Copied ${text.slice(0, 12)}` };
    } catch (e) { this.result = { ok: false, text: "Copy failed", detail: String(e?.message ?? e) }; }
    cx.notify();
  }

  // ---- rendering ----------------------------------------------------------------------------

  onKey(e, cx) {
    const typing = this.typing || this.filterFocused || this.nameFocused;
    if (e.key === "escape") {
      if (typing) { this.typing = false; this.handle.focus(); }
      else if (this.ask) this.ask = null;
      else if (this.creating) this.creating = null;
      else if (this.detailFile) this.detailFile = null;
      else if (this.sel) this.select(null, cx);
      else if (this.result) this.result = null;
      else return;
    } else if (!typing && this.ask && e.key === "enter") { const a = this.ask; this.ask = null; a.run(cx); }
    else if (!typing && this.mode === "graph" && (e.key === "down" || e.key === "j")) this.moveSelection(1, cx);
    else if (!typing && this.mode === "graph" && (e.key === "up" || e.key === "k")) this.moveSelection(-1, cx);
    else return;
    cx.stop_propagation(); cx.notify();
  }

  header(t) {
    const tab = (id, label, count) => {
      const on = this.mode === id;
      return h_flex().id(`mode-${id}`).h(26).px(9).gap(5).flex_none().items_center().rounded(6).text_size(12).cursor_pointer()
        .when(on, (e) => e.bg(t.selected).text_color(t.foreground).font_medium()).when(!on, (e) => e.text_color(t.muted).hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", stop).on_click((_e, cx) => this.setMode(id, cx))
        .child(label)
        .when(count != null && count > 0, (e) => e.child(div().px(4).rounded(4).bg(t.raised).text_size(10).text_color(t.muted).child(String(count))));
    };
    const cur = this.refs?.current;
    const branch = cur ? cur.name : this.refs?.head ? `detached ${this.refs.head.slice(0, 7)}` : this.root ? "no commits" : "";
    const add = this.files.reduce((n, f) => n + f.add, 0), del = this.files.reduce((n, f) => n + f.del, 0);
    return h_flex().h(42).flex_none().px(8).gap(2).items_center().border_b(1).border_color(t.border)
      .child(tab("changes", "Changes", this.files.length))
      .child(tab("graph", "Graph"))
      .child(tab("branches", "Branches", this.refs?.local.length))
      .child(div().flex_1().min_w(4))
      .when(this.mode === "changes" && (add > 0 || del > 0), (e) => e
        .child(div().flex_none().px(3).text_size(11).text_color(t.ansi2).child(`+${add}`))
        .child(div().flex_none().pr(6).text_size(11).text_color(t.ansi1).child(`−${del}`)))
      .when(Boolean(branch), (e) => e.child(h_flex().id("branch-chip").min_w(0).max_w(190).h(24).px(7).gap(5).items_center().rounded(6).border_1().border_color(t.border)
        .cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(cur?.upstream ? `${cur.name} → ${cur.upstream}${cur.gone ? " (gone)" : ""}\nClick: branches` : "Click: branches")
        .on_mouse_down("left", stop).on_click((_e, cx) => { if (cur) this.bsel = `local:${cur.name}`; this.setMode("branches", cx); cx.notify(); })
        .child(svg(I("git-branch")).size(12).flex_none().text_color(cur ? t.accent : t.blocked))
        .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(branch))
        .when(Boolean(cur?.ahead), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.ansi2).child(`↑${cur.ahead}`)))
        .when(Boolean(cur?.behind), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`↓${cur.behind}`)))));
  }

  toolbar(t) {
    const cur = this.refs?.current, off = !this.root || this.busy;
    return h_flex().h(36).flex_none().px(8).gap(5).items_center().border_b(1).border_color(t.border)
      .child(button(t, "tb-fetch", "Fetch", (cx) => this.fetch(cx), { off: off || !this.remotes.length, tip: "Fetch every remote (and prune deleted branches)" }))
      .child(button(t, "tb-pull", cur?.behind ? `Pull ↓${cur.behind}` : "Pull", (cx) => this.pull(cx), { off: off || !cur?.upstream || cur?.gone, tip: cur?.upstream ? `Fast-forward ${cur.name} from ${cur.upstream}` : "This branch has no upstream" }))
      .child(button(t, "tb-push", cur?.ahead ? `Push ↑${cur.ahead}` : "Push", (cx) => this.push(cx), { off: off || !cur, tip: cur?.upstream && !cur.gone ? `Push ${cur.name} to ${cur.upstream}` : "Publish this branch" }))
      .child(button(t, "tb-stash", "Stash", (cx) => this.stash(cx), { off: off || !this.files.length, tip: "Put the uncommitted changes aside (untracked files too)" }))
      .child(button(t, "tb-pop", this.stashes ? `Pop (${this.stashes})` : "Pop", (cx) => this.pop(cx), { off: off || !this.stashes, tip: "Bring back the last stash" }))
      .child(div().flex_1())
      .when(this.mode === "graph", (e) => e.child(h_flex().flex_none().h(24).p(2).gap(2).rounded(6).bg(t.raised)
        .children([[true, "All"], [false, "HEAD"]].map(([all, label]) => h_flex().id(`gall-${label}`).h(20).px(7).items_center().rounded(4).text_size(11).cursor_pointer()
          .when(this.graph.all === all, (e) => e.bg(t.background).text_color(t.foreground)).when(this.graph.all !== all, (e) => e.text_color(t.muted))
          .tooltip(all ? "Every branch, remote branch and tag" : "Only what HEAD can reach")
          .on_mouse_down("left", stop).on_click((_e, cx) => { if (this.graph.all !== all) this.setGraphAll(all, cx); }).child(label)))));
  }

  stateBanner(t) {
    const s = this.state;
    const conflicts = this.files.filter((f) => f.status === "U").length;
    return h_flex().flex_none().px(10).py(6).gap(8).items_center().bg(t.blocked + "1f").border_b(1).border_color(t.blocked + "55")
      .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground)
        .child(`${s[0].toUpperCase()}${s.slice(1)} in progress${conflicts ? ` · ${conflicts} conflicted file${conflicts === 1 ? "" : "s"}: fix them in Changes` : ""}`))
      .child(button(t, "st-continue", "Continue", (cx) => this.continueOp(cx), { kind: "primary", off: this.busy }))
      .child(button(t, "st-abort", "Abort", (cx) => this.abortOp(cx), { kind: "danger", off: this.busy }));
  }

  // Bottom line: a question, what runs, or how it went.
  opBar(t) {
    if (this.ask) {
      const a = this.ask;
      return h_flex().flex_none().px(10).py(8).gap(8).items_center().border_t(1).border_color(t.border).bg(t.chrome)
        .child(div().flex_1().min_w(0).text_size(11.5).text_color(t.foreground).child(a.text))
        .child(button(t, "ask-yes", a.label, (cx) => { this.ask = null; a.run(cx); }, { kind: a.danger ? "danger" : "primary", h: 26, tip: "Enter" }))
        .child(button(t, "ask-no", "Cancel", (cx) => { this.ask = null; cx.notify(); }, { h: 26, tip: "Esc" }));
    }
    if (this.busy && this.op) {
      return h_flex().flex_none().h(34).px(10).gap(8).items_center().border_t(1).border_color(t.border).bg(t.chrome).text_size(11.5).text_color(t.muted)
        .child(svg(I("spinner")).size(13).spin(900).text_color(t.accent)).child(`${this.op}…`);
    }
    if (this.result) {
      const r = this.result;
      return v_flex().flex_none().px(10).py(7).gap(5).border_t(1).border_color(t.border).bg(r.ok ? t.chrome : t.ansi1 + "14")
        .child(h_flex().gap(8).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(r.ok ? t.ansi2 : t.ansi1).child(r.text))
          .child(div().id("res-close").size(20).flex_none().flex().items_center().justify_center().rounded(4).text_color(t.dim).cursor_pointer()
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.result = null; cx.notify(); }).child("✕")))
        .when(Boolean(r.detail), (e) => e.child(div().max_h(76).overflow_hidden().text_size(11).text_color(t.muted).font_family("JetBrains Mono").child(r.detail)))
        .when(Boolean(r.fixes?.length), (e) => e.child(h_flex().flex_wrap().gap(5).children(r.fixes.map((f, i) => button(t, `fix-${i}`, f.label, (cx) => { this.result = null; f.run(cx); }, { kind: f.kind ?? "primary" })))));
    }
    return null;
  }

  changesBody(t) {
    const enabled = Boolean(this.message.trim() && this.root && !this.busy && !this.loading);
    const content = this.files.length * 28 + 12, size = this.sizes.changes;
    return [
      // overflow_y_scrollbar() wraps the list, so its flex sizing never reached the panel's layout.
      // A dragged height may leave room below the files; it's capped so the diff keeps 60px.
      div().id("changes-list-box").when(Boolean(size), (e) => e.flex_none().h(Math.max(44, Math.min(size, this.room("changes")))))
        .when(!size, (e) => e.flex_1().min_h(44).max_h(content)).relative()
        .on_size_change((s) => { this.boxH.changes = s.height; })
        .child(v_flex().id("changes-list").absolute().inset_0().overflow_y_scroll().p(6).text_size(13).children(this.files.map((f) => fileRow(t, `change-${f.path}`, f, this.open === f.path,
          (cx) => this.pick(f.path, cx),
          () => fileMenu({ path: `${this.root}/${f.path}`, rel: f.path, root: this.root, dir: false, missing: f.status === "D", on: this.on ?? null }))))
          .when(!this.files.length, (e) => e.child(div().p(8).text_color(t.dim).child(this.error || (this.loading ? "Loading changes…" : this.root ? "No uncommitted changes" : "No folder")))))
        .child(Scrollbar.vertical("changes-list").absolute().inset_0()),
      // The divider: drag to size the list, double-click for automatic sizing again.
      divider(this, t, "changes"),
      ...(this.limited ? [div().px(12).py(4).text_size(11).text_color(t.dim).child("Showing the first 1,000 changed files")] : []),
      v_flex().flex_1().min_h(0).relative().child(diffView("changes-diff", this.diff, t))
        .when(!this.open && this.files.length > 0, (e) => e.child(div().absolute().top(6).px(12).text_size(11).text_color(t.dim).child("Select a file to view its changes"))),
      ...(this.note ? [div().px(10).pb(8).text_size(11).text_color(t.ansi1).child(this.note)] : []),
      h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1().border_color(this.typing ? t.accent : t.border).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(div().id("commit").h(32).px(14).flex().items_center().rounded(8).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12).when(enabled, (e) => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy && !this.op ? "Committing…" : "Commit")),
    ];
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    if (this.pendingSelect) { const h = this.pendingSelect; this.pendingSelect = null; cx.spawn(async (cx) => this.select(h, cx)); }
    const t = theme();
    const body = !this.root && this.mode !== "changes"
      ? [div().p(12).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Reading git…" : "No folder"))]
      : this.mode === "graph" ? [this.toolbar(t), ...renderGraph(this, t)]
      : this.mode === "branches" ? [this.toolbar(t), ...renderBranches(this, t)]
      : this.changesBody(t);
    const bar = this.opBar(t);
    return v_flex().id("changes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13).track_focus(this.handle)
      .on_size_change((size, cx) => { const wide = (this.width ?? 0) > 560; this.height = size.height; this.width = size.width; if (wide !== size.width > 560) cx.notify(); })
      .on_mouse_move((e, cx) => this.dragTo(e.position.y, cx))
      .on_mouse_up("left", (_e, cx) => this.endDrag(cx))
      .on_hover((over, cx) => { if (!over) this.endDrag(cx); })
      .when(Boolean(this.drag), (e) => e.cursor_row_resize())
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(this.header(t))
      .when(Boolean(this.state), (e) => e.child(this.stateBanner(t)))
      .children(body)
      .when(Boolean(bar), (e) => e.child(bar));
  }
}
