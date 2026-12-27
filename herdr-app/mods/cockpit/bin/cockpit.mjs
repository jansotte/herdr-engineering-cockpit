#!/usr/bin/env node
// cockpit — the Engineering Cockpit's command line. The canonical way to start a routed agent,
// used by the cockpit UI and by lead agents alike. Shares core/*.js with the Herdr mod.
//
//   cockpit roles [--json]
//   cockpit route <role> [--policy Preferred|Balanced|Independent|Manual] [--implementer claude|codex|mixed]
//                        [--current claude|codex] [--current-model M] [--parent T] [--access A] [--explain|--json]
//   cockpit run <role> [--task TEXT] [--provider P] [--model M] [--access A] [--policy P]
//                      [--worktree shared|isolated] [--branch B] [--placement worker|tab|space]
//                      [--parent T] [--space ID] [--cwd DIR] [--instructions TEXT] [--task-id ID]
//                      [--no-notify] [--dry-run] [--json]
//                      [--title T] [--no-lock]
//   cockpit task list [--open]|new --title T|show <id>|status <id> <status>|gate <id> <gate> request|approve|reject
//   cockpit task profile <id> quick|standard|thorough
//   cockpit workflows | workflow start <id> --profile auto|quick|standard|thorough --task TEXT [--cwd] [--space]
//   cockpit lock status [<worktree>] | lock recover <worktree>
//   cockpit handover <task-id> --to claude|codex [--role R] [--force] [--wait-seconds N]
//   cockpit guide [section]
//   cockpit usage [--json]
//   cockpit sync-templates [--dir DIR]
//
// Environment: COCKPIT_HOME (task records and locks, default ~/.cockpit), COCKPIT_HC (hc binary),
// COCKPIT_CLAUDE_JSON / COCKPIT_CODEX_SESSIONS (usage sources, for tests), HC_TERMINAL_ID (set by hc
// inside its terminals: the caller becomes the worker's parent).

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, statSync, openSync, readSync, closeSync, unlinkSync, rmSync, realpathSync } from "node:fs";
import { join, dirname, basename, resolve } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseRole, sortRoles } from "../core/roles.js";
import { buildArgv, checkModel, shellJoin, accessOf, capabilities } from "../core/argv.js";
import { taskDir, createTask, loadTask, updateTask, listTasks, event, appendTaskMd, acquireLock, bindLock, releaseLock, readLock, lockStatus, listLocks, normPath, onlyShellLeft } from "./store.mjs";
import { buildPrompt } from "../core/prompt.js";
import { route, eligibility } from "../core/routing.js";
import { parseClaude, parseCodexLine, assess } from "../core/usage.js";
import { parseFrontmatter } from "../core/frontmatter.js";
import { parseWorkflow, gatesFor, gateBlock, workflowInstructions, PROFILES } from "../core/workflows.js";
import { parseGuide } from "../core/guide.js";
import { isClosed, taskActive, taskRepos } from "../core/tasklist.js";

const MOD = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOME = homedir();
const APP = resolve(MOD, "..", "..");
const HC = process.env.COCKPIT_HC || "hc";

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) out[k] = v;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

class CliError extends Error {}
const fail = (msg) => { throw new CliError(msg); };

// ---------------------------------------------------------------- configuration

export function loadConfig(dir = MOD) {
  const providers = JSON.parse(readFileSync(join(dir, "providers.json"), "utf8"));
  delete providers._about;
  const roles = sortRoles(readdirSync(join(dir, "roles")).filter((f) => f.endsWith(".md")).map((f) => parseRole(f, readFileSync(join(dir, "roles", f), "utf8"))));
  let routing = {};
  try { routing = JSON.parse(readFileSync(join(dir, "routing.json"), "utf8")); } catch {}
  let workflows = [];
  try { workflows = readdirSync(join(dir, "workflows")).filter((f) => f.endsWith(".md")).map((f) => parseWorkflow(f, readFileSync(join(dir, "workflows", f), "utf8"))).sort((a, b) => a.order - b.order); } catch {}
  return { providers, roles, routing, workflows };
}

const findRole = (cfg, id) => cfg.roles.find((r) => r.id === id) ?? fail(`unknown role "${id}". Roles: ${cfg.roles.map((r) => r.id).join(", ")}`);

// ---------------------------------------------------------------- usage (local records only)

function tail(file, bytes = 1 << 20) {
  const size = statSync(file).size;
  const fd = openSync(file, "r");
  try { const len = Math.min(size, bytes); const buf = Buffer.alloc(len); readSync(fd, buf, 0, len, size - len); return buf.toString("utf8"); } finally { closeSync(fd); }
}

export function readUsage() {
  const out = {};
  try { const r = parseClaude(readFileSync(process.env.COCKPIT_CLAUDE_JSON || join(HOME, ".claude.json"), "utf8")); if (r) out.claude = r; } catch {}
  try {
    const root = process.env.COCKPIT_CODEX_SESSIONS || join(process.env.CODEX_HOME || join(HOME, ".codex"), "sessions");
    const files = [];
    const walk = (d, depth) => { for (const n of readdirSync(d).sort().reverse().slice(0, depth < 3 ? 3 : 50)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p, depth + 1); else if (/^rollout-.*\.jsonl$/.test(n)) files.push(p); } };
    walk(root, 0);
    files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const f of files.slice(0, 6)) {
      const line = tail(f).split(/\r?\n/).reverse().find((l) => l.includes('"rate_limits":{'));
      if (line) { const r = parseCodexLine(line); if (r) { out.codex = r; break; } }
    }
  } catch {}
  return out;
}

// ---------------------------------------------------------------- git and hc

function git(args, cwd) {
  const r = spawnSync("git", ["--no-optional-locks", ...args], { cwd, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

export function gitInfo(cwd) {
  const top = git(["rev-parse", "--path-format=absolute", "--show-toplevel"], cwd);
  if (top.code !== 0) return null;
  const common = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd).out;
  const mainTop = /[\\/]\.git$/.test(common) ? common.slice(0, -5) : common;
  const branch = git(["symbolic-ref", "-q", "--short", "HEAD"], cwd);
  return { top: top.out, repo: basename(mainTop).replace(/\.git$/, ""), branch: branch.code === 0 ? branch.out : null, linked: common.toLowerCase().replace(/\\/g, "/") !== `${top.out}/.git`.toLowerCase().replace(/\\/g, "/") };
}

function hc(args) {
  const r = spawnSync(HC, args, { encoding: "utf8", maxBuffer: 16 << 20 });
  if (r.error) fail(`cannot run hc: ${r.error.message}`);
  return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

function hcError(r) {
  try { return JSON.parse(r.err || r.out).error.message; } catch { return r.err || r.out || `hc exit ${r.code}`; }
}

function worktreeDir() {
  if (process.env.COCKPIT_WORKTREES) return process.env.COCKPIT_WORKTREES.replace(/\\/g, "/");
  let dir = "~/.herdr/worktrees";
  try { const s = JSON.parse(readFileSync(join(APP, "settings.json"), "utf8")); if (s.worktrees?.directory) dir = s.worktrees.directory; } catch {}
  return dir.replace(/^~(?=$|[\\/])/, HOME).replace(/\\/g, "/");
}

const slug = (s) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };
const randomId = (prefix) => prefix + Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");

// ---------------------------------------------------------------- commands

function cmdRoles(cfg, o) {
  const rows = cfg.roles.map((r) => ({
    id: r.id, label: r.label, policy: r.policy, preferred: r.preferred, access: r.access, worktree: r.worktree, placement: r.placement,
    eligible: eligibility(r, cfg.providers, r.access).filter((e) => e.eligible).map((e) => e.provider),
  }));
  if (o.json) return rows;
  return rows.map((r) => `${r.id.padEnd(10)} ${r.label.padEnd(22)} ${r.access.padEnd(9)} ${r.worktree.padEnd(8)} ${r.policy.padEnd(11)} providers: ${r.eligible.join(", ")}`).join("\n");
}

// Everything the cockpit UI shows: roles (with their eligible providers) and provider access modes.
function cmdDescribe(cfg) {
  return {
    roles: cfg.roles.map((r) => ({ ...r, eligible: Object.fromEntries(["read-only", "edit", "default"].map((acc) => [acc, eligibility(r, cfg.providers, acc).filter((e) => e.eligible).map((e) => e.provider)])) })),
    providers: Object.fromEntries(Object.entries(cfg.providers).map(([k, p]) => [k, { name: p.name, enabled: p.enabled !== false, access: Object.fromEntries(Object.entries(p.access).map(([m, a]) => [m, { enforcement: a.enforcement, enforced: a.enforced, capabilities: a.capabilities }])) }])),
    routing: cfg.routing,
    workflows: cfg.workflows.map((w) => ({ id: w.id, label: w.label, description: w.description, profiles: w.profiles })),
  };
}

function decide(cfg, role, o) {
  const access = o.access ?? role.access;
  const usage = o.usage ?? readUsage();
  const policy = o.policy ?? role.policy;
  let implementer = typeof o.implementer === "string" ? o.implementer : null;
  if (!implementer && policy === "Independent" && !o["dry-run"]) {
    const lead = typeof o.parent === "string" ? o.parent : process.env.HC_TERMINAL_ID;
    if (lead) implementer = inferImplementer(lead);
  }
  return route({ role, providers: cfg.providers, usage, access, override: o.provider ?? null, policy, implementer, current: typeof o.current === "string" ? o.current : null, currentModel: typeof o["current-model"] === "string" ? o["current-model"] : null, config: cfg.routing });
}

// Which provider wrote the code a reviewer will look at: the lead's live write-capable workers,
// else the lead itself. "mixed" when both providers wrote.
const providerOfTerminal = (t) => t.labels?.["cockpit.provider"] ?? (/claude/i.test(t.status?.app ?? t.foreground?.name ?? "") ? "claude" : /codex/i.test(t.status?.app ?? t.foreground?.name ?? "") ? "codex" : null);
export function inferImplementer(lead, list = null) {
  const terms = list ?? (() => {
    try {
      const live = JSON.parse(hc(["ls", "--json"]).out).terminals ?? [];
      return live.slice(0, 40).map((t) => { try { return JSON.parse(hc(["get", t.address, "--json"]).out); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  })();
  const writers = terms.filter((t) => t.parent === lead && ["edit", "default"].includes(t.labels?.["cockpit.access"])).map(providerOfTerminal).filter(Boolean);
  const set = new Set(writers.length ? writers : terms.filter((t) => t.address === lead).map(providerOfTerminal).filter(Boolean));
  return set.size === 1 ? [...set][0] : set.size > 1 ? "mixed" : null;
}

function cmdRoute(cfg, o) {
  const role = findRole(cfg, o._[1]);
  const d = decide(cfg, role, o);
  if (o.json) return d;
  const lines = [`${role.id}: ${d.provider ? `${cfg.providers[d.provider].name}${d.model ? ` (${d.model})` : ""}` : "no eligible provider"}${d.policy ? ` — policy ${d.policy}` : ""}`];
  for (const r of d.reasons) lines.push(`  · ${r}`);
  if (o.explain) for (const c of d.candidates) lines.push(`  ${c.provider}: ${c.eligible ? "eligible" : `not eligible (${c.why.join("; ")})`}${c.score != null ? `, score ${c.score.toFixed(2)}` : ""}${c.notes?.length ? ` — ${c.notes.join("; ")}` : ""}`);
  if (o.explain) lines.push("  (eligibility first: hard constraints; then score = suitability − short-term and weekly usage at their pessimistic bound − uncertainty; see routing.json)");
  return lines.join("\n");
}

// Codex asks "Trust this folder?" for every new folder (each isolated worktree is one), which blocks
// unattended workers. Pre-register the worker's folder as trusted in ~/.codex/config.toml (or
// $CODEX_HOME): the same entry Codex writes when you pick "Trust and continue". Never fatal.
export function codexTrustHeaders(dir, platform = process.platform) {
  if (platform === "win32") { const key = dir.replace(/\//g, "\\").toLowerCase(); return key.includes("'") ? [] : [`[projects.'${key}']`]; }
  // macOS and Linux: the path as it is. Codex quotes it with "; accept an entry written with ' too.
  return /["'\\]/.test(dir) ? [] : [`[projects."${dir}"]`, `[projects.'${dir}']`];
}

function trustCodexFolder(dir) {
  try {
    const headers = codexTrustHeaders(process.platform === "win32" ? resolve(dir) : realpathSync(dir));
    if (!headers.length) return;
    const file = join(process.env.CODEX_HOME || join(HOME, ".codex"), "config.toml");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (headers.some((h) => text.includes(h))) return;
    const sep = text && !text.endsWith("\n") ? "\n" : "";
    writeFileSync(file, `${text}${sep}\n${headers[0]}\ntrust_level = "trusted"\n`);
  } catch (e) { process.stderr.write(`cockpit: could not mark ${dir} as trusted for Codex: ${e.message}\n`); }
}

export function planRun(cfg, o, env = process.env) {
  const role = findRole(cfg, o._[1]);
  const access = o.access ?? role.access;
  const cwd0 = resolve(o.cwd ?? process.cwd());
  const g = gitInfo(cwd0);
  const d = decide(cfg, role, o);
  if (!d.provider) fail(d.reasons.join("; "));
  if (o.model === true) fail("--model needs a value");
  const model = o.model ?? d.model ?? null;
  const mc = checkModel(d.provider, model);
  if (mc.error) fail(mc.error);
  if (mc.warning && o["dry-run"]) process.stderr.write(`cockpit: ${mc.warning}\n`);
  const placement = o.placement ?? (env.HC_TERMINAL_ID && !o["no-parent"] ? "worker" : role.placement);
  const parent = placement === "worker" ? (o.parent ?? env.HC_TERMINAL_ID ?? fail("a worker needs a lead: pass --parent <terminal> or run this from the lead's terminal")) : null;
  const worktree = o.worktree ?? role.worktree;
  let cwd = g?.top ?? cwd0, branch = null, worktreePath = null, branchNote = null;
  if (worktree === "isolated") {
    if (!g) fail("an isolated worktree needs a git repository (use --worktree shared)");
    branch = typeof o.branch === "string" ? o.branch : `${slug(role.role) || "agent"}/${stamp()}`;
    worktreePath = `${worktreeDir()}/${g.repo}/${branch.replace(/[\\/]+/g, "-")}`;
    cwd = worktreePath;
    branchNote = `worktree on new branch ${branch} (from ${g.branch ?? "HEAD"})`;
  }
  const taskId = typeof o["task-id"] === "string" ? o["task-id"] : null;
  const tdir = taskId ? taskDir(taskId, env).replace(/\\/g, "/") : null;
  const homeFwd = HOME.replace(/\\/g, "/");
  const taskDirHome = tdir && tdir.toLowerCase().startsWith(homeFwd.toLowerCase()) ? `~${tdir.slice(homeFwd.length)}` : tdir;
  const argv = buildArgv(cfg.providers, d.provider, { model, access, taskDir: tdir, taskDirHome });
  const prompt = buildPrompt({
    role, roles: cfg.roles, providers: cfg.providers, providerKey: d.provider, access,
    instructions: typeof o.instructions === "string" ? o.instructions : undefined,
    task: typeof o.task === "string" ? o.task : "",
    ctx: { repo: g?.repo, branch: g?.branch, branchNote, cwd, taskDir: tdir, taskId, lead: parent ? { name: typeof o["parent-name"] === "string" ? o["parent-name"] : parent, address: parent } : null },
  });
  const taken = new Set();
  if (!o["dry-run"]) { try { for (const t of JSON.parse(hc(["ls", "--json"]).out).terminals ?? []) if (t.name) taken.add(t.name); } catch {} }
  let name = typeof o.name === "string" ? o.name : null;
  for (let i = 1; !name; i++) if (!taken.has(`${slug(role.role) || "agent"}-${i}`)) name = `${slug(role.role) || "agent"}-${i}`;
  const args = ["run", "--bg", "--json", "--cwd", cwd, "--name", name,
    "--label", `role=${role.role}`, "--label", `cockpit.role=${role.id}`, "--label", `cockpit.provider=${d.provider}`, "--label", `cockpit.access=${access}`];
  if (taskId) args.push("--label", `cockpit.task=${taskId}`);
  if (placement === "worker") { args.push("--parent", parent); if (o["no-notify"]) args.push("--no-notify"); }
  else {
    args.push("--no-parent", "--keep", "--label", `herdr.tab=${randomId("tb")}`);
    args.push("--label", `herdr.space=${placement === "space" || typeof o.space !== "string" ? randomId("sp") : o.space}`);
  }
  args.push("--", ...argv, prompt);
  // Agents that can write take the worktree lock (one writer per checkout).
  const writes = capabilities(cfg.providers, d.provider, access).includes("write");
  return { role: role.id, provider: d.provider, model, access, placement, parent, cwd, branch, worktree: worktreePath, repoTop: g?.top ?? null, repo: g?.repo ?? null, gitBranch: g?.branch ?? null, name, taskId, lockPath: writes && !o["no-lock"] ? cwd : null, route: d, hcArgs: args, argv, prompt, enforcement: accessOf(cfg.providers, d.provider, access).enforcement };
}

// ---------------------------------------------------------------- hc lookups

// hc's record of a terminal; null when hc says it doesn't exist; throws when hc can't be asked.
export function hcGet(address) {
  const r = hc(["get", address, "--json"]);
  if (r.code === 0) return JSON.parse(r.out);
  let kind = null;
  try { kind = JSON.parse(r.err || r.out).error.kind; } catch {}
  if (kind === "not_found") return null;
  throw new Error(hcError(r));
}
let coreIdCache;
function coreId() {
  if (coreIdCache !== undefined) return coreIdCache;
  try { coreIdCache = JSON.parse(hc(["server", "status"]).out).core.id; } catch { coreIdCache = null; }
  return coreIdCache;
}
function lockReport(path, lookup = hcGet) {
  const lock = readLock(path);
  return { lock, ...lockStatus(lock, lookup, coreId()) };
}

// Releases a lock whose holder herdr-core confirms is gone, and records it on the holder's task
// (writer cleared, agent marked ended). An interrupted launch ("pending") is left to `lock recover`.
function recoverLock(path, st, reason) {
  if (st.state !== "stale" || !st.lock) return false;
  if (st.lock.state === "pending" && reason !== "recover") return false;
  releaseLock(path);
  const o = st.lock.owner, taskId = st.lock.task ?? o?.task;
  if (taskId) {
    try {
      updateTask(taskId, (s) => {
        if (s.writer && normPath(s.writer.cwd) === normPath(path)) s.writer = null;
        const a = o && s.agents.find((x) => x.address === o.address && (!o.created_ms || x.created_ms === o.created_ms));
        if (a && !a.ended) { a.ended = Date.now(); a.endReason = "exited"; }
      });
      event(taskId, "lock.recovered", { worktree: path, why: st.why, reason });
    } catch {}
  }
  return true;
}

// ---------------------------------------------------------------- run

function cmdRun(cfg, o) {
  // The task: given, inherited from the lead (its cockpit.task label), or new.
  if (typeof o["task-id"] !== "string" && !o["dry-run"]) {
    const parent = o.placement !== "tab" && o.placement !== "space" ? (typeof o.parent === "string" ? o.parent : process.env.HC_TERMINAL_ID) : null;
    let inherited = null;
    if (parent) { try { inherited = hcGet(parent)?.labels?.["cockpit.task"] ?? null; } catch {} }
    if (inherited) { try { loadTask(inherited); o["task-id"] = inherited; } catch {} }
  }
  const role0 = findRole(cfg, o._[1]);
  // Enforced workflow gates: this role waits until the person approves.
  if (typeof o["task-id"] === "string") {
    let st = null;
    try { st = loadTask(o["task-id"]); } catch {}
    const block = gateBlock(st, role0.id);
    if (block) fail(`not started: ${block}`);
  }
  const preview = planRun(cfg, { ...o, "dry-run": true });
  if (o["dry-run"]) return o.json ? preview : `would run: ${HC} ${preview.hcArgs.slice(0, -1).map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")} "<prompt: ${preview.prompt.length} chars>"`;
  // Check the lock before creating anything.
  if (preview.lockPath) {
    let st = lockReport(preview.lockPath);
    // A holder that herdr-core confirms is gone doesn't block a new launch.
    if (recoverLock(preview.lockPath, st, "auto")) st = lockReport(preview.lockPath);
    if (st.state !== "free") fail(st.state === "stale"
      ? `${preview.lockPath} has a stale write lock (${st.why}). Check, then run: cockpit lock recover "${preview.lockPath}"`
      : `${preview.lockPath} is locked for writing: ${st.why}. Use --worktree isolated, a read-only role, or wait.`);
  }
  let created = null;
  if (typeof o["task-id"] !== "string") {
    created = createTask({ title: (typeof o.title === "string" && o.title) || (typeof o.task === "string" && o.task.split("\n")[0].slice(0, 100)) || `${role0.label}: ${role0.defaultTask || "task"}`, text: typeof o.task === "string" ? o.task : "", repo: preview.repo ? { name: preview.repo, root: preview.repoTop } : null, branch: preview.gitBranch, base: preview.gitBranch, worktree: null });
    o["task-id"] = created.id;
  }
  const plan = planRun(cfg, o);
  let lockTaken = false;
  if (plan.lockPath) {
    const got = acquireLock(plan.lockPath, { task: plan.taskId });
    if (!got.ok) fail(`${plan.lockPath} was locked meanwhile: ${lockStatus(got.held, hcGet, coreId()).why}`);
    lockTaken = true;
  }
  try {
    if (plan.worktree) {
      mkdirSync(dirname(plan.worktree), { recursive: true });
      const r = git(["worktree", "add", "-b", plan.branch, plan.worktree, "HEAD"], plan.repoTop);
      if (r.code !== 0) fail(`git worktree add failed: ${r.err || r.out}`);
    }
    if (plan.provider === "codex") trustCodexFolder(plan.cwd);
    const r = hc(plan.hcArgs);
    let res = null;
    try { res = JSON.parse(r.out); } catch {}
    if (r.code !== 0 || !res?.address) fail(`hc run failed: ${hcError(r)}`);
    let created_ms = null;
    try { created_ms = hcGet(res.address)?.created_ms ?? null; } catch {}
    const owner = { address: res.address, created_ms, core: coreId(), name: plan.name, role: plan.role, provider: plan.provider, task: plan.taskId };
    if (lockTaken) bindLock(plan.lockPath, owner);
    updateTask(plan.taskId, (s) => {
      s.agents.push({ address: res.address, created_ms, name: plan.name, role: plan.role, provider: plan.provider, model: plan.model, access: plan.access, parent: plan.parent, cwd: plan.cwd, repo: plan.repo, started: Date.now(), ended: null, endReason: null });
      if (lockTaken) s.writer = { address: res.address, created_ms, cwd: plan.cwd };
      if (plan.worktree) { s.worktree = plan.worktree; s.branch = plan.branch; }
      if (s.status === "todo") s.status = "in-progress";
    });
    event(plan.taskId, "agent.started", { address: res.address, role: plan.role, provider: plan.provider, model: plan.model, access: plan.access, reasons: plan.route.reasons });
    if (lockTaken) event(plan.taskId, "lock.acquired", { worktree: plan.lockPath, owner: res.address });
    const out = { address: res.address, name: plan.name, role: plan.role, provider: plan.provider, model: plan.model, access: plan.access, placement: plan.placement, parent: plan.parent, cwd: plan.cwd, branch: plan.branch, worktree: plan.worktree, task: plan.taskId, lock: lockTaken ? plan.lockPath : null, reasons: plan.route.reasons };
    return o.json ? out : `started ${out.name} (${out.address}): ${cfg.providers[out.provider].name}${out.model ? ` ${out.model}` : ""}, ${out.access}${out.worktree ? `, worktree ${out.worktree}` : ""}${out.parent ? `, worker of ${out.parent}` : ""}; task ${out.task}${out.lock ? "; holds the write lock" : ""}`;
  } catch (e) {
    if (lockTaken) { try { releaseLock(plan.lockPath, { pid: process.pid }); } catch {} }
    throw e;
  }
}

// ---------------------------------------------------------------- tasks

// Looks terminals up for many agents: one `hc ls` says which still exist, so only those are asked for
// (one `hc get` each, once). Finished agents pile up in task records: asking for each took ~30 s.
function terminalLookup() {
  let exists = null;
  try {
    const r = hc(["ls", "--all", "--json"]);
    if (r.code === 0) exists = new Set(JSON.parse(r.out).terminals.map((t) => t.address));
  } catch {}
  const seen = new Map();
  return (address) => {
    if (exists && !exists.has(address)) return null;
    if (!seen.has(address)) { try { seen.set(address, { t: hcGet(address) }); } catch (e) { seen.set(address, { e }); } }
    const got = seen.get(address);
    if (got.e) throw got.e;
    return got.t;
  };
}

// The repository a linked worktree belongs to, from its .git file ("gitdir: <repo>/.git/worktrees/x"):
// no git process per folder. null: not a linked worktree, or gone.
const wtRepo = new Map();
function worktreeRepo(cwd) {
  if (!wtRepo.has(cwd)) {
    let name = null;
    try { name = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(readFileSync(join(cwd, ".git"), "utf8"))?.[1].split(/[\\/]/).pop() ?? null; } catch {}
    wtRepo.set(cwd, name);
  }
  return wtRepo.get(cwd);
}

// A task with each agent's live state from herdr-core.
function liveTask(s, lookup = hcGet) {
  const agents = s.agents.map((a) => {
    let t = null, known = true;
    try { t = lookup(a.address); } catch { known = false; }
    const same = t && (!a.created_ms || t.created_ms === a.created_ms) && !onlyShellLeft(t);
    return { ...a, live: Boolean(same && t.state === "live"), status: same ? (t.status?.state ?? (t.state === "live" ? "live" : "ended")) : known ? "ended" : "unknown", msg: same ? t.status?.msg ?? null : null };
  });
  const lock = s.writer ? lockReport(s.writer.cwd, lookup) : null;
  const x = { ...s, agents, lock: lock ? { state: lock.state, why: lock.why, path: s.writer.cwd } : null, dir: taskDir(s.id) };
  return { ...x, active: taskActive(x), repos: taskRepos(s, worktreeDir(), worktreeRepo) };
}

function cmdTask(cfg, o) {
  const sub = o._[1];
  if (sub === "list") {
    const lookup = terminalLookup();
    const list = listTasks().map((s) => liveTask(s, lookup)).filter((s) => !o.open || s.active);
    if (o.json) return list;
    return list.map((s) => `${s.id}  ${(s.active || isClosed(s.status) ? s.status : "ended").padEnd(11)} ${s.title}${s.repos.length > 1 ? `  [${s.repos.map((r) => r.name).join(" + ")}]` : ""}${s.gates?.some((g) => g.state === "awaiting") ? "  [awaiting approval]" : ""}  (${s.agents.filter((a) => a.live).length}/${s.agents.length} agents live)`).join("\n") || "no tasks";
  }
  if (sub === "new") {
    const cwd = resolve(typeof o.cwd === "string" ? o.cwd : process.cwd()), g = gitInfo(cwd);
    const title = typeof o.title === "string" ? o.title : fail("--title is required");
    const s = createTask({ title, text: typeof o.task === "string" ? o.task : "", repo: g ? { name: g.repo, root: g.top } : null, branch: g?.branch, base: g?.branch, status: "todo" });
    return o.json ? s : `created task ${s.id} (${taskDir(s.id)})`;
  }
  const id = o._[2] ?? fail(`usage: cockpit task ${sub ?? "<list|new|show|status|gate>"} <id> ...`);
  if (sub === "show") { const s = liveTask(loadTask(id)); return o.json ? s : `${JSON.stringify(s, null, 2)}\n\nTASK.md: ${join(s.dir, "TASK.md")}`; }
  if (sub === "status") {
    const to = o._[3];
    if (!["todo", "in-progress", "review", "done", "cancelled"].includes(to)) fail("status: todo | in-progress | review | done | cancelled");
    const s = updateTask(id, (s) => { s.status = to; });
    event(id, "status.changed", { status: to, by: process.env.HC_TERMINAL_ID ? `agent ${process.env.HC_TERMINAL_ID}` : "person" });
    return o.json ? s : `task ${id}: ${to}`;
  }
  if (sub === "profile") {
    const p = o._[3];
    if (!PROFILES.includes(p)) fail(`profile: ${PROFILES.join(" | ")}`);
    const s0 = loadTask(id);
    if (!s0.workflow) fail("this task has no workflow");
    const wf = cfg.workflows.find((w) => w.id === s0.workflow.name) ?? fail(`workflow "${s0.workflow.name}" not found`);
    if ((s0.gates ?? []).some((g) => g.state !== "pending") && s0.workflow.profile !== p) fail("gates were already requested or decided: the profile can't change now");
    const s = updateTask(id, (s) => { s.workflow.profile = p; s.gates = gatesFor(wf, p); });
    event(id, "workflow.profile", { profile: p, by: process.env.HC_TERMINAL_ID ? `agent ${process.env.HC_TERMINAL_ID}` : "person" });
    return o.json ? s : `task ${id}: profile ${p}; gates: ${s.gates.map((g) => `${g.id}${g.enforced ? " (enforced)" : ""}`).join(", ") || "none"}`;
  }
  if (sub === "gate") {
    const gateId = o._[3] ?? fail("usage: cockpit task gate <id> <gate> request|approve|reject");
    const action = o._[4];
    if (!["request", "approve", "reject"].includes(action)) fail("gate action: request | approve | reject");
    // Approving or rejecting is the person's decision: refused from inside an agent's terminal.
    if (action !== "request" && process.env.HC_TERMINAL_ID && !o.person) fail("gates are approved by the person (the cockpit UI or a terminal outside agents), not by an agent");
    const s = updateTask(id, (s) => {
      const g = s.gates?.find((x) => x.id === gateId) ?? fail(`no gate "${gateId}" in task ${id}: ${(s.gates ?? []).map((x) => x.id).join(", ") || "none"}`);
      g.state = { request: "awaiting", approve: "approved", reject: "rejected" }[action];
      g.at = Date.now();
      if (typeof o.note === "string") g.note = o.note;
    });
    event(id, `gate.${action === "request" ? "requested" : action === "approve" ? "approved" : "rejected"}`, { gate: gateId, note: typeof o.note === "string" ? o.note : undefined });
    return o.json ? s : `gate ${gateId}: ${s.gates.find((x) => x.id === gateId).state}`;
  }
  fail(`unknown: cockpit task ${sub}`);
}

// ---------------------------------------------------------------- guide

// The same GUIDE.md the cockpit shows on F1, for people in a terminal and for agents.
function cmdGuide(_cfg, o) {
  const doc = parseGuide(readFileSync(join(MOD, "GUIDE.md"), "utf8"));
  const want = o._[1];
  if (!want) return o.json ? doc.sections.map(({ id, name }) => ({ id, name })) : [doc.title, ...doc.sections.map((s) => `  ${s.id.padEnd(38)} ${s.name}`), "(cockpit guide <id> prints a section)"].join("\n");
  const s = doc.sections.find((x) => x.id === want || x.id.startsWith(want)) ?? fail(`no section "${want}". Sections: ${doc.sections.map((x) => x.id).join(", ")}`);
  // Action links only work in the cockpit window: keep their text.
  return o.json ? s : `## ${s.name}\n\n${s.body.replace(/\[([^\]]+)\]\(cockpit:[^)]+\)/g, "$1")}`;
}

// ---------------------------------------------------------------- workflows

function cmdWorkflows(cfg, o) {
  const rows = cfg.workflows.map((w) => ({ id: w.id, label: w.label, description: w.description, profiles: w.profiles }));
  if (o.json) return rows;
  return rows.map((w) => `${w.id.padEnd(13)} ${w.label.padEnd(22)} ${w.description}
${PROFILES.map((p) => `    ${p.padEnd(9)} ${w.profiles[p].summary}${w.profiles[p].gates.length ? `  gates: ${w.profiles[p].gates.map((g) => `${g.id}${g.enforced ? "*" : ""}`).join(", ")}` : ""}`).join("\n")}`).join("\n") + "\n(* enforced: cockpit run refuses the gated roles until approved)";
}

// Starts a workflow: a task with the workflow's gates, and an Engineering lead with its instructions.
function cmdWorkflow(cfg, o) {
  if (o._[1] !== "start") fail("usage: cockpit workflow start <id> --profile auto|quick|standard|thorough --task TEXT [--cwd DIR] [--space ID] [--provider P]");
  const wf = cfg.workflows.find((w) => w.id === o._[2]) ?? fail(`unknown workflow "${o._[2]}". Workflows: ${cfg.workflows.map((w) => w.id).join(", ")}`);
  const profile = typeof o.profile === "string" ? o.profile : "auto";
  if (profile !== "auto" && !PROFILES.includes(profile)) fail(`profile: auto | ${PROFILES.join(" | ")}`);
  const task = typeof o.task === "string" && o.task.trim() ? o.task.trim() : fail("--task is required: what should this workflow achieve?");
  const lead = findRole(cfg, "lead");
  const cwd = resolve(typeof o.cwd === "string" ? o.cwd : process.cwd()), g = gitInfo(cwd);
  if (o["dry-run"]) return o.json ? { workflow: wf.id, profile, instructions: workflowInstructions(wf, profile, "<task-id>") } : workflowInstructions(wf, profile, "<task-id>");
  const s = createTask({ title: `${wf.label}: ${task.split("\n")[0].slice(0, 90)}`, text: task, repo: g ? { name: g.repo, root: g.top } : null, branch: g?.branch, base: g?.branch, workflow: { name: wf.id, profile }, gates: profile === "auto" ? [] : gatesFor(wf, profile) });
  const run = { ...o, _: ["run", "lead"], "task-id": s.id, cwd, instructions: `${lead.instructions}\n\n${workflowInstructions(wf, profile, s.id)}`, task, json: true };
  delete run.profile;
  let started;
  // A launch that fails (e.g. the folder is locked) leaves no empty task behind.
  try { started = cmdRun(cfg, run); } catch (e) {
    try { if (!loadTask(s.id).agents.length) rmSync(taskDir(s.id), { recursive: true, force: true }); } catch {}
    throw e;
  }
  return o.json ? { task: s.id, workflow: wf.id, profile, lead: started } : `started ${wf.label} (${profile}) as task ${s.id}: lead ${started.name} (${started.address})`;
}

// ---------------------------------------------------------------- locks

function cmdLock(cfg, o) {
  const sub = o._[1];
  if (sub === "status" || !sub) {
    const list = (typeof o._[2] === "string" ? [readLock(resolve(o._[2]))].filter(Boolean) : listLocks()).map((l) => ({ ...l, ...lockStatus(l, hcGet, coreId()) }));
    if (o.json) return list;
    return list.map((l) => `${l.state.padEnd(7)} ${l.worktree}  ${l.why}`).join("\n") || "no worktree locks";
  }
  const path = resolve(o._[2] ?? fail(`usage: cockpit lock ${sub} <worktree>`));
  const st = lockReport(path);
  if (sub === "recover") {
    // Safe recovery: only when herdr-core confirms the holder is gone.
    if (st.state === "free") return o.json ? { ok: true, state: "free" } : "not locked";
    if (st.state !== "stale") fail(`not stale (${st.state}): ${st.why}. Nothing changed.`);
    recoverLock(path, st, "recover");
    return o.json ? { ok: true, recovered: path, why: st.why } : `recovered ${path} (${st.why})`;
  }
  fail(`unknown: cockpit lock ${sub}`);
}

// ---------------------------------------------------------------- handover

// A snapshot of the working tree, to tell whether anything is still writing to it.
function treeSnapshot(cwd) {
  const st = git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd).out;
  const files = st.split("\0").filter(Boolean).map((e) => e.slice(3));
  const sig = files.map((f) => { try { const s = statSync(join(cwd, f)); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return `${f}:gone`; } }).join("|");
  return `${git(["rev-parse", "HEAD"], cwd).out}|${sig}`;
}

const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function cmdHandover(cfg, o) {
  const id = o._[1] ?? fail("usage: cockpit handover <task-id> --to claude|codex [--role R] [--force] [--wait-seconds N]");
  const to = typeof o.to === "string" ? o.to : fail("--to claude|codex is required");
  const s0 = loadTask(id);
  const log = [];
  const say = (m) => log.push(m);
  // 1. The current writer (the agent holding the worktree), or the latest write-capable agent.
  const prev = (s0.writer && s0.agents.find((a) => a.address === s0.writer.address)) ?? [...s0.agents].reverse().find((a) => ["edit", "default"].includes(a.access));
  if (!prev) fail("this task has no writing agent to hand over");
  if (prev.provider === to && !o.force) fail(`${prev.name} already uses ${to}; nothing to hand over`);
  const role = findRole(cfg, typeof o.role === "string" ? o.role : prev.role);
  const cwd = prev.cwd;
  let t = null;
  try { t = hcGet(prev.address); } catch (e) { fail(`can't ask herdr-core about ${prev.address}: ${e.message}`); }
  const alive = Boolean(t && t.state === "live" && (!prev.created_ms || t.created_ms === prev.created_ms));
  event(id, "handover.started", { from: prev.address, fromProvider: prev.provider, to });
  // 2. Ask it to write its context into TASK.md, then wait until it stops working.
  if (alive) {
    const caps = capabilities(cfg.providers, prev.provider, prev.access);
    if (caps.includes("task-notes")) {
      const msg = `HANDOVER: you are being replaced by another agent. Stop starting new work. Update ${join(taskDir(id), "TASK.md")} now: Plan, Decisions, Findings, Changes, Validation (what you ran and the results) and Remaining work. Then reply "handover notes written" and stop.`;
      const r = hc(["send", prev.address, msg]);
      if (r.code !== 0 && !o.force) fail(`could not ask ${prev.name} for handover notes (${hcError(r)}); answer its prompt first, or use --force to continue without its notes`);
      if (r.code === 0) {
        const secs = Number(o["wait-seconds"] ?? 600);
        hc(["wait", prev.address, "--timeout", String(secs)]);
        say(`asked ${prev.name} for handover notes and waited for it to finish its turn`);
      } else say(`could not reach ${prev.name}; continuing without its notes (--force)`);
    } else say(`${prev.name} (${prev.provider}, ${prev.access}) cannot write TASK.md; its last screen is not stored`);
    // 3. End it and confirm it has ended (same terminal identity).
    hc(["kill", prev.address]);
    let ended = false;
    for (let i = 0; i < 40 && !ended; i++) {
      sleepMs(500);
      try { const x = hcGet(prev.address); ended = !x || x.state !== "live" || (prev.created_ms && x.created_ms !== prev.created_ms); } catch {}
    }
    if (!ended) fail(`${prev.name} did not end; the worktree stays assigned to it`);
    say(`ended ${prev.name} (${prev.address})`);
  } else say(`${prev.name} had already ended`);
  updateTask(id, (s) => { const a = s.agents.find((x) => x.address === prev.address && x.created_ms === prev.created_ms); if (a && !a.ended) { a.ended = Date.now(); a.endReason = "handover"; } });
  event(id, "agent.ended", { address: prev.address, reason: "handover" });
  // 4. Confirm nothing is still writing to the worktree (two identical snapshots).
  if (cwd && existsSync(cwd)) {
    let a = treeSnapshot(cwd), stable = false;
    for (let i = 0; i < 10 && !stable; i++) { sleepMs(1500); const b = treeSnapshot(cwd); stable = a === b; a = b; }
    if (!stable && !o.force) fail(`files in ${cwd} are still changing; not reassigning it (use --force after checking)`);
    say(stable ? "worktree is quiet (no file changes between snapshots)" : "worktree still changing: continued with --force");
  }
  // 5. Record the git facts next to the agent's notes.
  const g = cwd ? gitInfo(cwd) : null;
  const base = s0.base && g?.branch && s0.base !== g.branch ? s0.base : null;
  const commits = base ? git(["log", "--oneline", `${base}..HEAD`], cwd).out : "";
  appendTaskMd(id, [
    `### Handover ${new Date().toISOString().slice(0, 16).replace("T", " ")}: ${cfg.providers[prev.provider]?.name ?? prev.provider} → ${cfg.providers[to]?.name ?? to}`,
    `- From ${prev.name} (${prev.address}, ${prev.role}, ${prev.access}). ${log.join("; ")}.`,
    g ? `- Branch ${g.branch ?? "(detached)"} at ${git(["log", "-1", "--format=%h %s"], cwd).out}` : "",
    commits ? `- Commits since ${base}:\n${commits.split("\n").map((l) => `  - ${l}`).join("\n")}` : "",
    g ? `- Uncommitted:\n\`\`\`\n${git(["status", "--short"], cwd).out || "(none)"}\n${git(["diff", "--stat"], cwd).out}\n\`\`\`` : "",
  ].filter(Boolean).join("\n"));
  // 6. Free the worktree: its holder is confirmed ended.
  if (s0.writer?.cwd) {
    const st = lockReport(s0.writer.cwd);
    if (st.state === "stale" || st.state === "free") { if (st.lock) releaseLock(s0.writer.cwd); event(id, "lock.released", { worktree: s0.writer.cwd, reason: "handover" }); }
    else fail(`the worktree lock is still ${st.state} (${st.why}); not reassigning`);
    updateTask(id, (s) => { s.writer = null; });
  }
  // 7. The replacement, with the same role, place and task, on the other provider.
  const run = {
    _: ["run", role.id], "task-id": id, provider: to, cwd, worktree: "shared", access: prev.access, json: true,
    placement: prev.parent ? "worker" : typeof o.space === "string" ? "tab" : "space", parent: prev.parent ?? undefined, space: typeof o.space === "string" ? o.space : undefined,
    task: `Continue this task. It was handed over from ${cfg.providers[prev.provider]?.name ?? prev.provider}. Read ${join(taskDir(id), "TASK.md")} first (requirements, plan, decisions, findings, changes, validation, remaining work, handover log), check the working tree, then carry on with the remaining work.`,
  };
  const started = cmdRun(cfg, run);
  event(id, "handover.completed", { from: prev.address, to: started.address, provider: to });
  const res = { task: id, from: { address: prev.address, provider: prev.provider }, to: started, steps: log };
  return o.json ? res : `handed over ${id}: ${prev.name} (${prev.provider}) → ${started.name} (${started.address}, ${to})\n  ${log.join("\n  ")}`;
}

function cmdUsage(_cfg, o) {
  const u = readUsage(), now = Date.now();
  const res = Object.fromEntries(Object.entries(u).map(([k, v]) => [k, assess(v, now)]));
  if (o.json) return res;
  return Object.entries(res).map(([k, a]) => `${k}: read ${Math.round(a.age / 60000)} min ago${a.stale ? " (stale)" : ""} — ` + a.windows.map((w) => `${w.label} ${w.reset ? "reset since" : `${w.pct}%${w.high > w.pct ? `–${Math.round(w.high)}%` : ""}`}`).join(", ")).join("\n") || "no local usage records";
}

// Where herdr-core reads its templates.
export const templateDir = (platform = process.platform, env = process.env, home = HOME) => (platform === "win32"
  ? join(env.APPDATA || join(home, "AppData", "Roaming"), "herdr-core", "templates")
  : join(env.XDG_CONFIG_HOME || join(home, ".config"), "herdr-core", "templates"));

// Native hc templates, generated from the roles (one per role, its preferred eligible provider).
export function cmdSyncTemplates(cfg, o) {
  const dir = typeof o.dir === "string" ? o.dir : templateDir();
  mkdirSync(dir, { recursive: true });
  const written = [], skipped = [], removed = [];
  const ids = new Set(cfg.roles.map((r) => r.id));
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
    const meta = parseFrontmatter(readFileSync(join(dir, f), "utf8")).meta;
    if (meta["generated-by"] === "cockpit" && !ids.has(f.replace(/\.md$/, ""))) { unlinkSync(join(dir, f)); removed.push(f); }
  }
  for (const role of cfg.roles) {
    const file = join(dir, `${role.id}.md`);
    if (existsSync(file) && parseFrontmatter(readFileSync(file, "utf8")).meta["generated-by"] !== "cockpit") { skipped.push(`${role.id} (your own template)`); continue; }
    const ok = eligibility(role, cfg.providers, role.access).filter((e) => e.eligible).map((e) => e.provider);
    const provider = ok.includes(role.preferred) ? role.preferred : ok[0];
    if (!provider) { skipped.push(`${role.id} (no eligible provider)`); continue; }
    const command = shellJoin(buildArgv(cfg.providers, provider, { model: role.providers[provider]?.model ?? null, access: role.access }));
    const body = `${role.instructions || "Follow the task below."}\n\n(Started natively with \`hc run ${role.id}\`: ${cfg.providers[provider].name}, ${role.access} access, no routing, worktree, lock or task record. For those, use \`cockpit run ${role.id}\`.)`;
    const text = `---\nname: ${role.id}\ndescription: ${role.label} — ${cfg.providers[provider].name}, ${role.access}. Generated by the cockpit from roles/${role.id}.md; prefer \`cockpit run ${role.id}\`.\ncommand: ${command}\ngenerated-by: cockpit\n---\n${body}\n`;
    writeFileSync(file, text, "utf8");
    written.push(role.id);
  }
  const res = { dir, written, skipped, removed };
  return o.json ? res : `${written.length} templates in ${dir}${skipped.length ? `; skipped: ${skipped.join(", ")}` : ""}${removed.length ? `; removed: ${removed.join(", ")}` : ""}`;
}

// ---------------------------------------------------------------- main

const COMMANDS = { guide: cmdGuide, describe: cmdDescribe, workflows: cmdWorkflows, workflow: cmdWorkflow, roles: cmdRoles, route: cmdRoute, run: cmdRun, task: cmdTask, lock: cmdLock, handover: cmdHandover, usage: cmdUsage, "sync-templates": cmdSyncTemplates };

export function main(argv) {
  const o = parseArgs(argv);
  const cmd = COMMANDS[o._[0]];
  if (!cmd) return { code: 2, out: `usage: cockpit <${Object.keys(COMMANDS).join("|")}> ... (see the header of ${fileURLToPath(import.meta.url)})` };
  try {
    const cfg = loadConfig(typeof o.config === "string" ? o.config : MOD);
    const res = cmd(cfg, o);
    return { code: 0, out: typeof res === "string" ? res : JSON.stringify(res, null, o.json === "pretty" ? 2 : 0) };
  } catch (e) {
    const msg = e instanceof CliError ? e.message : `${e.stack ?? e}`;
    return { code: 1, out: o.json ? JSON.stringify({ error: msg }) : `cockpit: ${msg}` };
  }
}

// Run as a command (not imported). Real paths: node resolves links in its own URL but not in argv.
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const { code, out } = main(process.argv.slice(2));
  // With --json, errors are JSON on stdout too, so callers (the cockpit UI) read one stream.
  (code === 0 || process.argv.includes("--json") ? process.stdout : process.stderr).write(out + "\n");
  process.exitCode = code;
}
