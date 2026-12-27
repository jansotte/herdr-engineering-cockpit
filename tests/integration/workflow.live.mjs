// Live workflow test against the running herdr-core with fake agents (no model calls, invisible in
// Herdr): start a Standard feature workflow, check an enforced gate blocks the developer, approve it,
// check the developer then starts in its own worktree with the write lock.
// Run: node tests/integration/workflow.live.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";

const ROOT = resolve(import.meta.dirname, "..", "..");
const CLI = join(ROOT, "herdr-app/mods/cockpit/bin/cockpit.mjs");
const FAKE = join(ROOT, "tests/fixtures/fakeagent.ps1");
const tmp = mkdtempSync(join(tmpdir(), "cockpit-wf-live-"));
const env = { ...process.env, COCKPIT_HOME: join(tmp, "home"), COCKPIT_WORKTREES: join(tmp, "worktrees") };
delete env.HC_TERMINAL_ID;
const sh = (cmd, args, cwd) => { const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8" }); return { code: r.status, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const cfgDir = join(tmp, "cfg");
const cockpit = (...args) => { const r = sh("node", [CLI, ...args, "--config", cfgDir, "--json"]); try { return { code: r.code, ...JSON.parse(r.out) }; } catch { return { code: r.code, error: r.out || r.err }; } };
const step = (m) => console.log(`- ${m}`);
const kill = [];

mkdirSync(cfgDir);
for (const d of ["roles", "workflows"]) cpSync(join(ROOT, "herdr-app/mods/cockpit", d), join(cfgDir, d), { recursive: true });
const fake = (p) => ({ name: `Fake ${p}`, argv: ["powershell", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", FAKE, "-Provider", p], model: [],
  access: Object.fromEntries(["default", "edit", "read-only"].map((m) => [m, { args: [], taskArgs: ["-TaskDir", "{taskDir}"], enforcement: "none", capabilities: ["read", "write", "task-notes", "orchestrate", "commit"], enforced: "test" }])) });
writeFileSync(join(cfgDir, "providers.json"), JSON.stringify({ claude: fake("claude"), codex: fake("codex") }));
const repo = join(tmp, "repo");
mkdirSync(repo);
sh("git", ["init", "-q", "-b", "main"], repo);
writeFileSync(join(repo, "README.md"), "# demo\n");
sh("git", ["add", "-A"], repo);
sh("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"], repo);

try {
  const root = JSON.parse(sh("hc", ["run", "--bg", "--json", "--no-parent", "--cwd", tmp, "--name", `itroot-${process.pid}`, "--", "powershell", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", FAKE, "-Provider", "root"]).out);
  kill.push(root.address);
  const w = cockpit("workflow", "start", "feature", "--profile", "standard", "--task", "Add CSV export", "--cwd", repo, "--placement", "worker", "--parent", root.address, "--no-lock");
  assert.equal(w.code, 0, w.error);
  kill.push(w.lead.address);
  step(`workflow started: task ${w.task}, lead ${w.lead.address} (${w.lead.provider})`);
  const st = JSON.parse(readFileSync(join(env.COCKPIT_HOME, "tasks", w.task, "state.json"), "utf8"));
  assert.deepEqual(st.workflow, { name: "feature", profile: "standard" });
  assert.deepEqual(st.gates.map((g) => `${g.id}:${g.enforced}:${g.state}`), ["plan:true:pending", "merge:false:pending"]);

  const blocked = cockpit("run", "developer", "--task-id", w.task, "--cwd", repo, "--parent", w.lead.address, "--provider", "claude");
  assert.notEqual(blocked.code, 0); assert.match(blocked.error, /Plan approval/);
  step(`developer refused before approval: ${blocked.error}`);
  const review = cockpit("run", "reviewer", "--task-id", w.task, "--cwd", repo, "--parent", w.lead.address, "--provider", "codex", "--access", "read-only", "--no-lock");
  assert.equal(review.code, 0, `reviewers aren't gated by the plan gate: ${review.error}`);
  kill.push(review.address);
  step(`reviewer allowed (not gated): ${review.address}`);

  assert.equal(cockpit("task", "gate", w.task, "plan", "request").code, 0);
  assert.equal(cockpit("task", "gate", w.task, "plan", "approve").code, 0);
  step("plan gate requested and approved (as the person)");
  const dev = cockpit("run", "developer", "--task-id", w.task, "--cwd", repo, "--parent", w.lead.address, "--provider", "claude", "--branch", `dev/wf-${process.pid}`);
  assert.equal(dev.code, 0, dev.error);
  kill.push(dev.address);
  assert.ok(dev.lock && dev.worktree);
  step(`developer started after approval: ${dev.address}, worktree ${dev.worktree}, lock held`);
  const events = readFileSync(join(env.COCKPIT_HOME, "tasks", w.task, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).type);
  step(`events: ${events.join(", ")}`);
  assert.ok(events.includes("gate.requested") && events.includes("gate.approved"));
  console.log("PASS");
} finally {
  for (const a of kill.reverse()) sh("hc", ["kill", a]);
  sh("git", ["worktree", "prune"], repo);
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
