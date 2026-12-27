// Routing: eligibility vs. scoring, the four policies, stale uncertainty, continuity, implementer inference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { route } from "../herdr-app/mods/cockpit/core/routing.js";
import { loadConfig, inferImplementer } from "../herdr-app/mods/cockpit/bin/cockpit.mjs";

const cfg = loadConfig();
const role = (id, patch = {}) => ({ ...cfg.roles.find((r) => r.id === id), ...patch });
const NOW = Date.UTC(2026, 10, 20, 12, 0);
const H = 3600000;
const reading = (short, weekly, ageMin = 5, shortResetsIn = 3 * H) => ({ at: NOW - ageMin * 60000, windows: [
  { label: "5h", minutes: 300, pct: short, resets: NOW + shortResetsIn },
  { label: "7d", minutes: 10080, pct: weekly, resets: NOW + 72 * H },
] });
const go = (id, usage, extra = {}) => route({ role: role(id), providers: cfg.providers, usage, config: cfg.routing, now: NOW, ...extra });

test("an ineligible provider never becomes eligible by having more usage left", () => {
  const d = go("lead", { claude: reading(89, 89), codex: reading(0, 0) });
  assert.equal(d.provider, "claude");
  assert.equal(d.candidates.find((c) => c.provider === "codex").eligible, false);
  const disabled = structuredClone(cfg.providers); disabled.claude.enabled = false;
  const d2 = route({ role: role("lead"), providers: disabled, usage: {}, config: cfg.routing, now: NOW });
  assert.equal(d2.provider, null, "no eligible provider for a lead without Claude");
});

test("a fresh reading at the exhausted threshold is a hard constraint; a stale one is only uncertain", () => {
  const fresh = go("developer", { claude: reading(99, 10), codex: reading(10, 10) });
  assert.equal(fresh.candidates.find((c) => c.provider === "claude").eligible, false);
  assert.equal(fresh.provider, "codex");
  const stale = go("developer", { claude: reading(99, 10, 120), codex: reading(10, 10) });
  assert.equal(stale.candidates.find((c) => c.provider === "claude").eligible, true);
  assert.ok(stale.candidates.find((c) => c.provider === "claude").notes.some((n) => /uncertain/.test(n)));
});

test("Preferred keeps the role's provider until it is near a limit", () => {
  assert.equal(go("ux", { claude: reading(70, 50), codex: reading(0, 0) }).provider, "claude");
  const near = go("ux", { claude: reading(93, 50), codex: reading(10, 10) });
  assert.equal(near.provider, "codex"); assert.match(near.reasons.join(" "), /near a limit/);
});

test("Balanced picks the best score: suitability against usage pressure", () => {
  assert.equal(go("developer", { claude: reading(20, 20), codex: reading(20, 20) }).provider, "claude", "tie goes to the preferred provider");
  assert.equal(go("developer", { claude: reading(85, 60), codex: reading(10, 10) }).provider, "codex");
});

test("a limit that resets soon weighs less", () => {
  const soon = go("developer", { claude: reading(85, 20, 5, 20 * 60000), codex: reading(60, 20) });
  assert.equal(soon.provider, "claude");
  assert.ok(soon.candidates.find((c) => c.provider === "claude").notes.some((n) => /resets in/.test(n)));
});

test("Independent excludes the implementer's provider when another is eligible, and says when it can't", () => {
  const d = go("reviewer", { claude: reading(10, 10), codex: reading(80, 50) }, { implementer: "claude" });
  assert.equal(d.provider, "codex");
  assert.match(d.candidates.find((c) => c.provider === "claude").why.join(), /not independent/);
  const onlyOne = go("reviewer", { claude: reading(10, 10), codex: reading(99, 10) }, { implementer: "claude" });
  assert.equal(onlyOne.provider, "claude"); assert.match(onlyOne.reasons.join(" "), /NOT independent/);
  assert.match(go("reviewer", {}, {}).reasons.join(" "), /implementer unknown/);
});

test("Manual makes no automatic choice", () => {
  const d = go("custom", { claude: reading(97, 10), codex: reading(0, 0) });
  assert.equal(d.provider, "claude"); assert.match(d.reasons.join(" "), /Manual/);
});

test("continuity: a lead keeps its provider and model unless it must move", () => {
  const keep = go("lead", { claude: reading(70, 40) }, { current: "claude", currentModel: "opus-custom" });
  assert.equal(keep.provider, "claude"); assert.equal(keep.model, "opus-custom");
  const dev = go("developer", { claude: reading(95, 40), codex: reading(10, 10) }, { current: "claude", currentModel: "sonnet" });
  assert.equal(dev.provider, "codex"); assert.match(dev.reasons.join(" "), /near a limit: moving/);
});

test("overrides are accepted only for eligible providers", () => {
  assert.equal(go("lead", {}, { override: "codex" }).provider, null);
  assert.equal(go("developer", {}, { override: "codex" }).provider, "codex");
});

test("implementer inference: write-capable workers of the lead, else the lead itself", () => {
  const t = (address, parent, provider, access) => ({ address, parent, labels: { "cockpit.provider": provider, "cockpit.access": access } });
  assert.equal(inferImplementer("t1", [t("t1", null, "claude", "default"), t("t2", "t1", "codex", "edit"), t("t3", "t1", "claude", "read-only")]), "codex");
  assert.equal(inferImplementer("t1", [t("t1", null, "claude", "default")]), "claude");
  assert.equal(inferImplementer("t1", [t("t2", "t1", "codex", "edit"), t("t3", "t1", "claude", "edit")]), "mixed");
});
