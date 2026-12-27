// Workflows: profiles, gates (enforced vs. instruction), lead instructions, CLI enforcement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

process.env.COCKPIT_HOME = mkdtempSync(join(tmpdir(), "cockpit-wf-"));
delete process.env.HC_TERMINAL_ID;
const { gatesFor, gateBlock, workflowInstructions, PROFILES } = await import("../herdr-app/mods/cockpit/core/workflows.js");
const { loadConfig, main } = await import("../herdr-app/mods/cockpit/bin/cockpit.mjs");
const store = await import("../herdr-app/mods/cockpit/bin/store.mjs");
const cfg = loadConfig();
const wf = (id) => cfg.workflows.find((w) => w.id === id);

test("five workflows, three profiles each, with gates", () => {
  assert.deepEqual(cfg.workflows.map((w) => w.id), ["feature", "bug", "release", "architecture", "ui-ux"]);
  for (const w of cfg.workflows) for (const p of PROFILES) assert.ok(w.profiles[p].summary, `${w.id}/${p}`);
  assert.deepEqual(gatesFor(wf("feature"), "quick"), []);
  assert.ok(gatesFor(wf("feature"), "thorough").some((g) => g.enforced) && gatesFor(wf("feature"), "thorough").some((g) => !g.enforced));
});

test("enforced gates block their roles until approved; instruction gates block nothing", () => {
  const s = { id: "x", workflow: { name: "feature", profile: "standard" }, gates: gatesFor(wf("feature"), "standard") };
  assert.match(gateBlock(s, "developer"), /Plan approval.*not approved/);
  assert.equal(gateBlock(s, "reviewer"), null, "reviewers aren't gated by the plan gate");
  s.gates.find((g) => g.id === "plan").state = "approved";
  assert.equal(gateBlock(s, "developer"), null);
  assert.equal(gateBlock({ id: "y", workflow: { name: "feature", profile: "auto" }, gates: [] }, "developer").includes("profile"), true);
  assert.equal(gateBlock({ id: "y", workflow: { name: "feature", profile: "auto" }, gates: [] }, "lead"), null);
});

test("the lead's instructions name the gates and whether they are enforced", () => {
  const text = workflowInstructions(wf("feature"), "standard", "T1");
  assert.match(text, /plan: Plan approval — ENFORCED/);
  assert.match(text, /merge: Merge approval — instruction/);
  assert.match(text, /cockpit task gate T1 <gate> request/);
  assert.match(text, /You cannot approve gates yourself/);
  assert.match(workflowInstructions(wf("bug"), "auto", "T2"), /cockpit task profile T2 quick\|standard\|thorough/);
});

test("CLI: choosing a profile sets gates; a gated role is refused; approval is refused inside an agent terminal", () => {
  const s = store.createTask({ title: "wf", workflow: { name: "feature", profile: "auto" }, gates: [] });
  const dev = main(["run", "developer", "--task-id", s.id, "--parent", "t1", "--json"]);
  assert.equal(dev.code, 1); assert.match(JSON.parse(dev.out).error, /profile isn't chosen/);
  assert.equal(main(["task", "profile", s.id, "standard", "--json"]).code, 0);
  assert.deepEqual(store.loadTask(s.id).gates.map((g) => g.id), ["plan", "merge"]);
  const dev2 = main(["run", "developer", "--task-id", s.id, "--parent", "t1", "--json"]);
  assert.match(JSON.parse(dev2.out).error, /Plan approval/);
  assert.equal(main(["task", "gate", s.id, "plan", "request", "--json"]).code, 0);
  process.env.HC_TERMINAL_ID = "t9";
  const self = main(["task", "gate", s.id, "plan", "approve", "--json"]);
  delete process.env.HC_TERMINAL_ID;
  assert.equal(self.code, 1); assert.match(JSON.parse(self.out).error, /approved by the person/);
  assert.equal(main(["task", "gate", s.id, "plan", "approve", "--json"]).code, 0);
  assert.equal(store.loadTask(s.id).gates.find((g) => g.id === "plan").state, "approved");
  assert.equal(main(["task", "profile", s.id, "thorough", "--json"]).code, 1, "profile can't change after gates were decided");
});
