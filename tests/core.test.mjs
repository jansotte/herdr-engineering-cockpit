// Shared launching logic: roles, eligibility, command lines, prompts, usage, CLI planning, templates.
// Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseFrontmatter } from "../herdr-app/mods/cockpit/core/frontmatter.js";
import { buildArgv, shellJoin } from "../herdr-app/mods/cockpit/core/argv.js";
import { buildPrompt } from "../herdr-app/mods/cockpit/core/prompt.js";
import { eligibility } from "../herdr-app/mods/cockpit/core/routing.js";
import { parseClaude, parseCodexLine, assess } from "../herdr-app/mods/cockpit/core/usage.js";
import { loadConfig, planRun, cmdSyncTemplates, main } from "../herdr-app/mods/cockpit/bin/cockpit.mjs";

const cfg = loadConfig();
const role = (id) => cfg.roles.find((r) => r.id === id);

test("front matter: JSON values and plain strings", () => {
  const { meta, body } = parseFrontmatter("---\na: 1\nb: {\"x\": [1]}\nc: hello world\nd: null\n---\nBody\n");
  assert.deepEqual(meta, { a: 1, b: { x: [1] }, c: "hello world", d: null });
  assert.equal(body, "Body");
});

test("roles: seven roles with the agreed default policies", () => {
  const policies = Object.fromEntries(cfg.roles.map((r) => [r.id, r.policy]));
  assert.deepEqual(policies, { lead: "Preferred", developer: "Balanced", reviewer: "Independent", qa: "Balanced", security: "Independent", ux: "Preferred", custom: "Manual" });
  for (const r of cfg.roles.filter((r) => r.access === "read-only")) assert.equal(r.worktree, "shared");
  for (const id of ["developer", "qa"]) assert.equal(role(id).worktree, "isolated");
});

test("eligibility: capability constraints are hard; usage never makes a provider eligible", () => {
  const lead = eligibility(role("lead"), cfg.providers, "default");
  assert.equal(lead.find((e) => e.provider === "codex").eligible, false, "codex cannot orchestrate (hc blocked in its sandbox)");
  assert.equal(lead.find((e) => e.provider === "claude").eligible, true);
  const disabled = structuredClone(cfg.providers); disabled.claude.enabled = false;
  assert.equal(eligibility(role("developer"), disabled, "edit").find((e) => e.provider === "claude").eligible, false);
  const notListed = { ...role("ux"), providers: { claude: { suitability: 3 } } };
  assert.equal(eligibility(notListed, cfg.providers, "read-only").find((e) => e.provider === "codex").eligible, false);
});

test("argv: read-only Claude uses an enforced allowlist; task folder only when a task exists", () => {
  const withTask = buildArgv(cfg.providers, "claude", { model: "opus", access: "read-only", taskDir: "C:/u/.cockpit/tasks/t1", taskDirHome: "~/.cockpit/tasks/t1" });
  assert.deepEqual(withTask.slice(0, 5), ["claude", "--model", "opus", "--permission-mode", "dontAsk"]);
  const tools = withTask.find((a) => a.startsWith("--allowedTools="));
  assert.match(tools, /Write\(~\/\.cockpit\/tasks\/t1\/\*\*\)/);
  assert.doesNotMatch(tools, /\bWrite,|\bEdit,/, "no unrestricted Write/Edit");
  const noTask = buildArgv(cfg.providers, "claude", { access: "read-only" });
  assert.doesNotMatch(noTask.join(" "), /cockpit\/tasks/);
  assert.deepEqual(buildArgv(cfg.providers, "codex", { access: "edit", taskDir: "C:/t" }), ["codex", "--no-daemon", "-s", "workspace-write", "-a", "on-request", "--add-dir", "C:/t"]);
  assert.deepEqual(buildArgv(cfg.providers, "codex", { access: "read-only" }), ["codex", "--no-daemon", "-s", "read-only", "-a", "never"]);
  assert.equal(shellJoin(["claude", "--allowedTools=Bash(git diff *)"]), "claude '--allowedTools=Bash(git diff *)'");
});

// The prompt is appended after these arguments. Claude Code's list options (--add-dir, --allowedTools, ...)
// take every following word, so a split "--add-dir <dir>" swallowed the lead's whole prompt.
test("argv: no Claude list option can swallow the prompt that follows", () => {
  const variadic = /^--(add-dir|allowedTools|allowed-tools|disallowedTools|disallowed-tools|tools|mcp-config|betas|file|plugin-dir)$/;
  for (const access of Object.keys(cfg.providers.claude.access)) {
    const argv = buildArgv(cfg.providers, "claude", { access, taskDir: "C:/u/.cockpit/tasks/t1", taskDirHome: "~/.cockpit/tasks/t1" });
    for (const a of argv) assert.doesNotMatch(a, variadic, `${access}: ${a} must use the --flag=value form`);
    assert.ok(!argv.some((a) => a.startsWith("--add-dir")), `${access}: --add-dir asks to trust every new task folder`);
  }
  const edit = buildArgv(cfg.providers, "claude", { access: "edit", taskDir: "C:/u/.cockpit/tasks/t1", taskDirHome: "~/.cockpit/tasks/t1" });
  assert.deepEqual(edit.slice(3), ["--allowedTools=Read(~/.cockpit/tasks/t1/**),Write(~/.cockpit/tasks/t1/**),Edit(~/.cockpit/tasks/t1/**)"]);
});

test("prompt: separates enforced constraints from instructions; codex workers can't use hc", () => {
  const p = buildPrompt({ role: role("reviewer"), roles: cfg.roles, providers: cfg.providers, providerKey: "codex", access: "read-only", task: "Check x", ctx: { repo: "r", branch: "b", cwd: "/w", taskDir: "/t", lead: { name: "lead", address: "t9" } } });
  assert.match(p, /Enforced by the tooling \(os-sandbox\)/);
  assert.match(p, /Asked of you \(not enforced\)/);
  assert.match(p, /You cannot write it/);
  assert.doesNotMatch(p, /hc send t9/);
  assert.match(p, /## Task\nCheck x$/);
  const lead = buildPrompt({ role: role("lead"), roles: cfg.roles, providers: cfg.providers, providerKey: "claude", access: "default", ctx: {} });
  assert.match(lead, /cockpit run <role>/);
});

test("usage: parsing and uncertainty of stale or reset readings", () => {
  const claude = parseClaude(JSON.stringify({ cachedUsageUtilization: { fetchedAtMs: 1000, utilization: { five_hour: { utilization: 40, resets_at: "1970-01-01T05:00:00Z" }, seven_day: { utilization: 10, resets_at: "1970-01-08T00:00:00Z" } } } }));
  assert.equal(claude.windows.length, 2);
  const codex = parseCodexLine(JSON.stringify({ timestamp: "1970-01-01T00:00:01Z", payload: { rate_limits: { primary: { used_percent: 92, window_minutes: 300, resets_at: 18000 }, secondary: { used_percent: 15, window_minutes: 10080, resets_at: 600000 } } } }));
  assert.deepEqual(codex.windows.map((w) => w.label), ["5h", "7d"]);
  const fresh = assess(codex, 1000 + 60000);
  assert.equal(fresh.stale, false); assert.equal(fresh.windows[0].high, 92);
  const stale = assess(codex, 1000 + 3600000);
  assert.equal(stale.stale, true); assert.ok(stale.windows[0].high > 92 && stale.windows[0].high <= 100);
  const reset = assess(codex, 18000 * 1000 + 1);
  assert.equal(reset.windows[0].reset, true); assert.equal(reset.windows[0].low, 0);
});

test("cockpit run planning: worker parent from HC_TERMINAL_ID, explicit placement, isolated needs git", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-plan-"));
  const p = planRun(cfg, { _: ["run", "reviewer"], cwd: dir, "dry-run": true, provider: "claude" }, { HC_TERMINAL_ID: "t42" });
  assert.equal(p.placement, "worker"); assert.equal(p.parent, "t42");
  assert.ok(p.hcArgs.includes("--parent") && p.hcArgs.includes("t42"));
  assert.throws(() => planRun(cfg, { _: ["run", "reviewer"], cwd: dir, "dry-run": true }, {}), /needs a lead/);
  const tab = planRun(cfg, { _: ["run", "lead"], cwd: dir, "dry-run": true, space: "spX" }, {});
  assert.equal(tab.placement, "tab"); assert.ok(tab.hcArgs.includes("herdr.space=spX"));
  assert.throws(() => planRun(cfg, { _: ["run", "developer"], cwd: dir, "dry-run": true, parent: "t1" }, {}), /needs a git repository/);
  assert.throws(() => planRun(cfg, { _: ["run", "lead"], cwd: dir, "dry-run": true, provider: "codex" }, {}), /not eligible/);
});

test("sync-templates: generates one per role, keeps your own templates, removes stale generated ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-tpl-"));
  writeFileSync(join(dir, "reviewer.md"), "---\nname: reviewer\ndescription: mine\ncommand: echo\n---\nmine\n");
  writeFileSync(join(dir, "old-role.md"), "---\nname: old-role\ncommand: x\ngenerated-by: cockpit\n---\n");
  const res = cmdSyncTemplates(cfg, { _: [], dir, json: true });
  assert.ok(res.skipped.some((s) => s.startsWith("reviewer")));
  assert.deepEqual(res.removed, ["old-role.md"]);
  assert.match(readFileSync(join(dir, "reviewer.md"), "utf8"), /mine/);
  const lead = parseFrontmatter(readFileSync(join(dir, "lead.md"), "utf8")).meta;
  assert.equal(lead.name, "lead"); assert.match(lead.command, /^claude --model opus/); assert.equal(lead["generated-by"], "cockpit");
});

test("CLI: unknown role and JSON errors", () => {
  const r = main(["route", "nope", "--json"]);
  assert.equal(r.code, 1); assert.match(JSON.parse(r.out).error, /unknown role/);
});
