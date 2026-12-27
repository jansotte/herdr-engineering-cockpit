// Which tasks are still open work, and which repositories a task touches. Shared by the CLI and the UI.

const CLOSED = ["done", "cancelled"];
const BUSY = ["working", "blocked", "error"];
// A task made without agents (a launch under way, or one that never started) counts as open this long.
const EMPTY_MS = 10 * 60000;

export const isClosed = (status) => CLOSED.includes(status);

// x: a task from `cockpit task list` (agents with live and status).
// Open: an agent is busy on it (even if marked done: new work was asked), or it isn't closed and it
// waits for the person (a gate, "In review"), has an agent that is still there, or is only planned.
export function taskActive(x, now = Date.now()) {
  const agents = x.agents ?? [];
  if (agents.some((a) => a.live && BUSY.includes(a.status))) return true;
  if (isClosed(x.status)) return false;
  if (x.status === "review" || (x.gates ?? []).some((g) => g.state === "awaiting")) return true;
  // "unknown": herdr-core couldn't be asked. Never hide a task on a guess.
  if (agents.some((a) => a.live || a.status === "unknown")) return true;
  return !agents.length && (x.status === "todo" || now - (x.created ?? 0) < EMPTY_MS);
}

const norm = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const under = (p, root) => { const a = norm(p).toLowerCase(), b = norm(root).toLowerCase(); return Boolean(b) && (a === b || a.startsWith(`${b}/`)); };

// The repository an agent worked in. Recorded when it started; for older records, from its folder:
// <worktrees>/<repo>/<branch>, the task's own checkout, else the folder's name.
// `nameOf(cwd)` may know better (the CLI reads the folder's .git).
export function agentRepo(a, task, worktrees, nameOf = () => null) {
  if (a.repo) return a.repo;
  if (!a.cwd) return null;
  const known = nameOf(a.cwd);
  if (known) return known;
  if (worktrees && under(a.cwd, worktrees)) return norm(a.cwd).slice(norm(worktrees).length + 1).split("/")[0] || null;
  if (task?.repo?.root && under(a.cwd, task.repo.root)) return task.repo.name;
  return norm(a.cwd).split("/").pop() || null;
}

// Every repository of a task, its own first: [{ name, cwd }], cwd the folder used last there.
export function taskRepos(task, worktrees, nameOf) {
  const out = new Map();
  if (task.repo) out.set(task.repo.name, { name: task.repo.name, cwd: task.repo.root });
  for (const a of task.agents ?? []) {
    const name = agentRepo(a, task, worktrees, nameOf);
    if (name) out.set(name, { name, cwd: a.cwd ?? out.get(name)?.cwd });
  }
  return [...out.values()];
}
