// Live integration test against the running herdr-core: run, worktree lock, refusal of a second
// writer, handover between providers, stale-lock recovery. Uses fake agents (tests/fixtures/
// fakeagent.ps1, no model calls), a scratch git repo and a temporary COCKPIT_HOME. The agents
// carry no herdr labels, so they never show in the Herdr window. Run: node tests/integration/handover.live.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = join(ROOT, "herdr-app/mods/cockpit/bin/cockpit.mjs");
const FAKE = join(ROOT, "tests/fixtures/fakeagent.ps1");
const tmp = mkdtempSync(join(tmpdir(), "cockpit-live-"));
const env = { ...process.env, COCKPIT_HOME: join(tmp, "home"), COCKPIT_WORKTREES: join(tmp, "worktrees") };
delete env.HC_TERMINAL_ID;
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const cockpit = (...args) => { const r = sh("node", [CLI, ...args, "--config", cfgDir, "--json"]); try { return { code: r.code, ...JSON.parse(r.out) }; } catch { return { code: r.code, error: r.out || r.err }; } };
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const step = (m) => console.log(`- ${m}`);
const cleanup = [];

// Config: the real roles, fake providers that run the stand-in agent.
const cfgDir = join(tmp, "cfg");
mkdirSync(cfgDir);
cpSync(join(ROOT, "herdr-app/mods/cockpit/roles"), join(cfgDir, "roles"), { recursive: true });
const fake = (p) => ({ name: `Fake ${p}`, argv: ["powershell", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", FAKE, "-Provider", p], model: [],
  access: { edit: { args: [], taskArgs: ["-TaskDir", "{taskDir}"], enforcement: "none", capabilities: ["read", "write", "task-notes"], enforced: "test" } } });
writeFileSync(join(cfgDir, "providers.json"), JSON.stringify({ claude: fake("claude"), codex: fake("codex") }));

// A scratch repository.
const repo = join(tmp, "repo");
mkdirSync(repo);
sh("git", ["init", "-q", "-b", "main"], repo);
writeFileSync(join(repo, "README.md"), "# demo\n");
sh("git", ["add", "-A"], repo);
sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], repo);

try {
  const lead = JSON.parse(sh("hc", ["run", "--bg", "--json", "--no-parent", "--cwd", tmp, "--name", `itlead-${process.pid}`, "--", "powershell", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", FAKE, "-Provider", "lead"]).out);
  cleanup.push(() => sh("hc", ["kill", lead.address]));
  step(`fake lead ${lead.address}`);

  const r1 = cockpit("run", "developer", "--cwd", repo, "--parent", lead.address, "--provider", "claude", "--task", "Build feature X", "--branch", `dev/it-${process.pid}`);
  assert.equal(r1.code, 0, r1.error);
  cleanup.push(() => sh("hc", ["kill", r1.address]));
  step(`developer on fake claude: ${r1.address}, task ${r1.task}, worktree ${r1.worktree}, lock ${r1.lock}`);
  assert.ok(r1.lock && r1.worktree);
  sleep(4000);
  assert.ok(existsSync(join(r1.worktree, "work-claude.txt")), "the first agent worked in its worktree");

  const r2 = cockpit("run", "developer", "--cwd", r1.worktree, "--worktree", "shared", "--parent", lead.address, "--provider", "codex", "--task-id", r1.task);
  assert.notEqual(r2.code, 0); assert.match(r2.error, /locked for writing/);
  step(`second writer refused: ${r2.error}`);

  const h = cockpit("handover", r1.task, "--to", "codex", "--wait-seconds", "30");
  assert.equal(h.code, 0, h.error);
  cleanup.push(() => sh("hc", ["kill", h.to.address]));
  step(`handover: ${h.from.address} (claude) -> ${h.to.address} (codex); ${h.steps.join("; ")}`);

  const old = JSON.parse(sh("hc", ["get", r1.address, "--json"]).out);
  assert.notEqual(old.state, "live", "previous writer ended");
  const md = readFileSync(join(env.COCKPIT_HOME, "tasks", r1.task, "TASK.md"), "utf8");
  assert.match(md, /### Notes from fake claude/, "previous agent's notes preserved");
  assert.match(md, /### Handover .*Fake claude → Fake codex/);
  const st = JSON.parse(readFileSync(join(env.COCKPIT_HOME, "tasks", r1.task, "state.json"), "utf8"));
  assert.equal(st.writer.address, h.to.address);
  assert.equal(st.agents.find((a) => a.address === r1.address).endReason, "handover");
  const events = readFileSync(join(env.COCKPIT_HOME, "tasks", r1.task, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).type);
  step(`events: ${events.join(", ")}`);
  for (const e of ["task.created", "agent.started", "lock.acquired", "handover.started", "agent.ended", "lock.released", "handover.completed"]) assert.ok(events.includes(e), e);
  sleep(3000);
  assert.ok(existsSync(join(r1.worktree, "work-codex.txt")), "the replacement works in the same worktree");

  const ls = cockpit("lock", "status", r1.worktree);
  assert.equal(ls.code, 0); step(`lock now: ${JSON.stringify(ls.slice?.(0, 1) ?? ls)}`);
  const early = cockpit("lock", "recover", r1.worktree);
  assert.notEqual(early.code, 0, "a live holder's lock can't be recovered"); step(`recover refused while held: ${early.error}`);
  sh("hc", ["kill", h.to.address]);
  sleep(1500);
  const rec = cockpit("lock", "recover", r1.worktree);
  assert.equal(rec.code, 0, rec.error); step(`recovered after the holder ended: ${rec.why}`);
  console.log("PASS");
} finally {
  for (const f of cleanup.reverse()) { try { f(); } catch {} }
  sh("git", ["worktree", "prune"], repo);
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
