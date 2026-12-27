// Git data for the Changes panel's Graph and Branches views: the commands' formats, their
// parsers and the graph's lane layout. Pure (no herdr / gpui imports): tests/gitdata.test.mjs.

const US = "\x1f", RS = "\x1e";

// One record per commit: hash, parents, short hash, author, author time, subject, decorations.
export const LOG_FORMAT = ["%H", "%P", "%h", "%an", "%at", "%s", "%D"].join("%x1f") + "%x1e";

// `git log` arguments for the graph: children before parents (the lane layout needs it),
// full ref names in the decorations (to tell local, remote and tag apart), no stash or notes.
export function logArgs({ all = true, limit = 400 } = {}) {
  return ["-c", "log.showSignature=false", "log", "--topo-order", "--decorate=full", "--no-color",
    `--format=${LOG_FORMAT}`, `-n`, String(limit), ...(all ? ["--branches", "--remotes", "--tags", "HEAD"] : ["HEAD"]), "--"];
}

// "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1, refs/remotes/origin/HEAD"
export function parseDecorations(text) {
  const refs = [];
  for (let part of (text ?? "").split(", ").map((s) => s.trim()).filter(Boolean)) {
    let head = false;
    if (part === "HEAD") { refs.push({ kind: "head", name: "HEAD" }); continue; }
    if (part.startsWith("HEAD -> ")) { head = true; part = part.slice(8); }
    if (part.startsWith("tag: ")) part = part.slice(5);
    if (part.startsWith("refs/heads/")) refs.push({ kind: "local", name: part.slice(11), head });
    else if (part.startsWith("refs/remotes/")) { if (!/\/HEAD$/.test(part)) refs.push({ kind: "remote", name: part.slice(13) }); }
    else if (part.startsWith("refs/tags/")) refs.push({ kind: "tag", name: part.slice(10) });
  }
  // The checked-out branch first, then local, remote, tags.
  const order = { head: 0, local: 1, remote: 2, tag: 3 };
  return refs.sort((a, b) => (b.head ? 1 : 0) - (a.head ? 1 : 0) || order[a.kind] - order[b.kind]);
}

export function parseLog(stdout) {
  const out = [];
  for (const raw of (stdout ?? "").split(RS)) {
    const rec = raw.replace(/^\s+/, "");
    if (!rec) continue;
    const [hash, parents, short, author, at, subject, deco] = rec.split(US);
    if (!/^[0-9a-f]{7,64}$/.test(hash ?? "")) continue;
    out.push({ hash, parents: parents ? parents.split(" ").filter(Boolean) : [], short, author: author ?? "", at: Number(at) * 1000 || 0, subject: subject ?? "", refs: parseDecorations(deco) });
  }
  return out;
}

const firstFree = (lanes) => { const i = lanes.indexOf(null); return i < 0 ? lanes.length : i; };

// Lays commits (children before parents) out in lanes, like `git log --graph`.
// Each row: { commit, col, lanes (width after this row), through: [lane], top: [{from, to}],
// bottom: [{from, to}], tip (nothing above leads to it) }. Top edges run from the row's top
// edge to its node, bottom edges from its node to the row's bottom edge; `through` lanes pass by.
// A parent that wasn't loaded keeps its lane to the end of the list: history continues there.
export function layoutGraph(commits) {
  const lanes = [];
  const rows = [];
  let width = 1;
  for (const c of commits) {
    const before = lanes.slice();
    let col = lanes.indexOf(c.hash);
    const tip = col < 0;
    if (tip) { col = firstFree(lanes); lanes[col] = c.hash; }
    const through = [], top = [];
    for (let i = 0; i < before.length; i++) {
      if (before[i] == null) continue;
      if (before[i] === c.hash) top.push({ from: i, to: col });
      else through.push(i);
    }
    for (let i = 0; i < lanes.length; i++) if (lanes[i] === c.hash) lanes[i] = null;
    const bottom = [];
    const [first, ...rest] = c.parents;
    if (first) { lanes[col] = first; bottom.push({ from: col, to: col }); }
    for (const p of rest) {
      let j = lanes.indexOf(p);
      if (j < 0) { j = firstFree(lanes); lanes[j] = p; }
      bottom.push({ from: col, to: j });
    }
    while (lanes.length && lanes[lanes.length - 1] == null) lanes.pop();
    const span = Math.max(before.length, lanes.length, col + 1);
    width = Math.max(width, span);
    rows.push({ commit: c, col, span, through, top, bottom, tip });
  }
  return { rows, width };
}

// `git for-each-ref` for the Branches view (and the refs signature that tells the graph to reload).
export const REF_FORMAT = ["%(refname)", "%(objectname)", "%(upstream:short)", "%(upstream:track,nobracket)", "%(committerdate:unix)", "%(subject)", "%(HEAD)", "%(authorname)", "%(*objectname)"].join("%1f");
export const refArgs = () => ["for-each-ref", "--sort=-committerdate", `--format=${REF_FORMAT}`, "refs/heads", "refs/remotes", "refs/tags"];

export function parseTrack(track) {
  const t = { ahead: 0, behind: 0, gone: false };
  if (!track) return t;
  if (/gone/.test(track)) t.gone = true;
  const a = /ahead (\d+)/.exec(track), b = /behind (\d+)/.exec(track);
  if (a) t.ahead = +a[1];
  if (b) t.behind = +b[1];
  return t;
}

export function parseRefs(stdout) {
  const local = [], remote = [], tags = [];
  let current = null;
  for (const line of (stdout ?? "").split("\n")) {
    if (!line.trim()) continue;
    const [ref, hash, upstream, track, at, subject, head, author, peeled] = line.split(US);
    const base = { ref, hash: peeled || hash, at: Number(at) * 1000 || 0, subject: subject ?? "", author: author ?? "" };
    if (ref.startsWith("refs/heads/")) {
      const b = { ...base, name: ref.slice(11), upstream: upstream || null, ...parseTrack(track), current: head === "*" };
      if (b.current) current = b;
      local.push(b);
    } else if (ref.startsWith("refs/remotes/")) {
      const name = ref.slice(13);
      if (/\/HEAD$/.test(name)) continue;
      const slash = name.indexOf("/");
      remote.push({ ...base, name, remote: slash > 0 ? name.slice(0, slash) : name, short: slash > 0 ? name.slice(slash + 1) : name });
    } else if (ref.startsWith("refs/tags/")) tags.push({ ...base, name: ref.slice(10) });
  }
  return { local, remote, tags, current };
}

// Numstat (-z) of a commit or the working tree: { path: { add, del, binary } }.
export function parseNumstat(stdout) {
  const stats = {};
  for (const entry of (stdout ?? "").split("\0")) {
    const [a, d, ...parts] = entry.replace(/^\n+/, "").split("\t");
    if (!parts.length) continue;
    const path = parts.join("\t"), old = stats[path] ?? { add: 0, del: 0 };
    stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === "-" };
  }
  return stats;
}

// --name-status -z: "M\0path\0A\0path\0" (no renames: --no-renames).
export function parseNameStatus(stdout) {
  const parts = (stdout ?? "").split("\0").map((s) => s.replace(/^\n+/, "")).filter(Boolean), out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i][0], path: parts[i + 1] });
  return out;
}

// "3m", "5h", "2d", "3w", "4mo", "2y".
export function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 14) return `${Math.floor(s / 86400)}d`;
  if (s < 86400 * 60) return `${Math.floor(s / 604800)}w`;
  if (s < 86400 * 365) return `${Math.floor(s / 2592000)}mo`;
  return `${Math.floor(s / 31536000)}y`;
}

// A branch name git accepts (git check-ref-format --branch, the common rules).
export function badBranchName(name) {
  if (!name) return "Type a name";
  if (/\s/.test(name)) return "No spaces";
  if (/\.\.|[~^:?*[\\\x00-\x1f\x7f]|@\{/.test(name)) return "Not allowed: .. ~ ^ : ? * [ \\ @{";
  if (/^[-/.]|[/.]$|\/\/|\.lock$|\/\.|^@$/.test(name)) return "Not a valid branch name";
  return null;
}
