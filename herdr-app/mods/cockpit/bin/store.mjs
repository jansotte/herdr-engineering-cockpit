// Task records and worktree locks (Node only; used by the cockpit CLI).
//
// ~/.cockpit/tasks/<id>/TASK.md       human context: requirements, plan, decisions, findings, changes,
//                                      validation, remaining work, handover log (agents edit it)
// ~/.cockpit/tasks/<id>/state.json    orchestration state: status, agents, writer, workflow, gates
// ~/.cockpit/tasks/<id>/events.jsonl  append-only lifecycle events (no conversations, no terminal text)
// ~/.cockpit/locks/<key>.lock          one per worktree; created atomically (exclusive create)
//
// Nothing here stores credentials, conversations or terminal histories.

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, openSync, closeSync, unlinkSync, appendFileSync, readdirSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { createHash, randomBytes } from "node:crypto";

export const home = (env = process.env) => env.COCKPIT_HOME || join(homedir(), ".cockpit");
export const taskDir = (id, env) => join(home(env), "tasks", id);
const lockDir = (env) => join(home(env), "locks");
const now = () => Date.now();

export const newTaskId = () => `t${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex")}`;

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, file);
}

// A short exclusive section around read-modify-write of one task's state.json.
function withStateLock(dir, fn) {
  const lf = join(dir, ".state.lock");
  for (let i = 0; ; i++) {
    try { const fd = openSync(lf, "wx"); closeSync(fd); break; }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { if (now() - statSync(lf).mtimeMs > 10000) { unlinkSync(lf); continue; } } catch {}
      if (i > 200) throw new Error(`task state is busy: ${lf}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { return fn(); } finally { try { unlinkSync(lf); } catch {} }
}

export function event(id, type, data = {}, env) {
  appendFileSync(join(taskDir(id, env), "events.jsonl"), JSON.stringify({ at: new Date().toISOString(), type, ...data }) + "\n", "utf8");
}

const TASK_MD = (s, text) => `# ${s.title}

Task ${s.id} · ${s.repo?.name ?? "no repository"}${s.branch ? ` · branch ${s.branch}` : ""}${s.worktree ? ` · worktree ${s.worktree}` : ""}

## Requirements
${text || s.title}

## Plan

## Decisions

## Findings

## Changes

## Validation

## Remaining work

## Handover log
`;

export function createTask({ title, text = "", repo = null, branch = null, base = null, worktree = null, workflow = null, gates = [], status = "in-progress" }, env) {
  const id = newTaskId();
  const dir = taskDir(id, env);
  mkdirSync(dir, { recursive: true });
  const s = { version: 1, id, title, status, created: now(), updated: now(), repo, branch, base, worktree, workflow, gates, agents: [], writer: null };
  writeAtomic(join(dir, "state.json"), JSON.stringify(s, null, 2));
  writeFileSync(join(dir, "TASK.md"), TASK_MD(s, text), "utf8");
  event(id, "task.created", { title, workflow: workflow?.name ?? null }, env);
  return s;
}

export function loadTask(id, env) {
  const f = join(taskDir(id, env), "state.json");
  if (!existsSync(f)) throw new Error(`no task "${id}"`);
  return JSON.parse(readFileSync(f, "utf8"));
}

export function updateTask(id, fn, env) {
  const dir = taskDir(id, env);
  return withStateLock(dir, () => {
    const s = loadTask(id, env);
    const next = fn(s) ?? s;
    next.updated = now();
    writeAtomic(join(dir, "state.json"), JSON.stringify(next, null, 2));
    return next;
  });
}

export function listTasks(env) {
  const root = join(home(env), "tasks");
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap((id) => { try { return [loadTask(id, env)]; } catch { return []; } }).sort((a, b) => b.updated - a.updated);
}

export function appendTaskMd(id, text, env) {
  appendFileSync(join(taskDir(id, env), "TASK.md"), `\n${text.trim()}\n`, "utf8");
}

// ---------------------------------------------------------------- locks

export const normPath = (p) => (p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const lockFile = (worktree, env) => join(lockDir(env), `${createHash("sha256").update(normPath(worktree)).digest("hex").slice(0, 20)}.lock`);

export function readLock(worktree, env) {
  try { return JSON.parse(readFileSync(lockFile(worktree, env), "utf8")); } catch { return null; }
}

// Atomic: exclusive create. Returns { ok, lock } or { ok: false, held }.
export function acquireLock(worktree, info, env) {
  mkdirSync(lockDir(env), { recursive: true });
  const file = lockFile(worktree, env);
  const lock = { worktree, state: "pending", pid: process.pid, at: now(), owner: null, ...info };
  let fd;
  try { fd = openSync(file, "wx"); }
  catch (e) { if (e.code === "EEXIST") return { ok: false, held: readLock(worktree, env) }; throw e; }
  try { writeSync(fd, JSON.stringify(lock, null, 2)); } finally { closeSync(fd); }
  return { ok: true, lock };
}

// The launched agent becomes the owner (its identity: address, terminal creation time, core id).
export function bindLock(worktree, owner, env) {
  const cur = readLock(worktree, env);
  if (!cur || cur.state !== "pending" || cur.pid !== process.pid) throw new Error("lock was not acquired by this launch");
  writeAtomic(lockFile(worktree, env), JSON.stringify({ ...cur, state: "held", owner, bound: now() }, null, 2));
}

export function releaseLock(worktree, expect, env) {
  const cur = readLock(worktree, env);
  if (!cur) return false;
  if (expect && !(cur.pid === expect.pid || (cur.owner && cur.owner.address === expect.address && cur.owner.created_ms === expect.created_ms))) throw new Error("lock belongs to someone else");
  unlinkSync(lockFile(worktree, env));
  return true;
}

// An agent started inside a shell (`powershell -NoExit -Command ...`, as older launches and restored
// terminals are) leaves that shell running when it exits: herdr-core still says "live". The agent is
// gone when the terminal's own process (a shell) is back in the foreground. While the agent runs, or
// runs a command, the foreground is a child process with another pid.
const SHELLS = new Set(["powershell", "pwsh", "cmd", "bash", "sh", "zsh", "fish", "nu"]);
const exeName = (s) => String(s ?? "").split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, "");
export function onlyShellLeft(t) {
  if (!t || t.state !== "live" || !t.foreground || !t.pid) return false;
  return t.foreground.pid === t.pid && SHELLS.has(exeName(t.foreground.name ?? t.argv?.[0]));
}

// Is the lock's holder gone? `lookup(address)` returns hc's record ({state, created_ms}) or null when
// hc says it doesn't exist; it throws when hc can't be asked (then the answer is "unknown").
export function lockStatus(lock, lookup, coreId) {
  if (!lock) return { state: "free" };
  if (lock.state === "pending") {
    return now() - lock.at > 120000 ? { state: "stale", why: "a launch took the lock and never finished" } : { state: "held", why: "a launch is in progress" };
  }
  const o = lock.owner;
  if (o.core && coreId && o.core !== coreId) return { state: "unknown", why: `owner ${o.address} belongs to another herdr-core (${o.core}); check it there` };
  let t;
  try { t = lookup(o.address); } catch (e) { return { state: "unknown", why: `can't ask herdr-core: ${e.message}` }; }
  if (!t) return { state: "stale", why: `owner ${o.address} no longer exists` };
  if (o.created_ms && t.created_ms !== o.created_ms) return { state: "stale", why: `${o.address} is now a different terminal` };
  if (t.state !== "live") return { state: "stale", why: `owner ${o.address} has ended` };
  if (onlyShellLeft(t)) return { state: "stale", why: `${o.name ?? o.address} has exited (only its shell is left in ${o.address})` };
  return { state: "held", why: `held by ${o.name ?? o.address} (${o.provider ?? "agent"})` };
}

export function listLocks(env) {
  const d = lockDir(env);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".lock")).flatMap((f) => { try { return [JSON.parse(readFileSync(join(d, f), "utf8"))]; } catch { return []; } });
}
