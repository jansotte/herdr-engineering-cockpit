// The guide: sections parse, every action link points at a real section or dialog, and the
// sections the cockpit opens in context exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseGuide } from "../herdr-app/mods/cockpit/core/guide.js";
import { main } from "../herdr-app/mods/cockpit/bin/cockpit.mjs";

const MOD = join(import.meta.dirname, "../herdr-app/mods/cockpit");
const text = readFileSync(join(MOD, "GUIDE.md"), "utf8");
const doc = parseGuide(text);
const ids = new Set(doc.sections.map((s) => s.id));

test("the guide has a title and unique sections", () => {
  assert.equal(doc.title, "Engineering Cockpit guide");
  assert.ok(doc.sections.length >= 10);
  assert.equal(ids.size, doc.sections.length);
});

test("every cockpit: link resolves", () => {
  const dialogs = new Set(["launch", "workflow", "scripts", "keys", "overview"]);
  for (const [, kind, target] of text.matchAll(/\(cockpit:(section|open)\/([\w-]+)\)/g)) {
    if (kind === "open") assert.ok(dialogs.has(target), `open/${target}`);
    else assert.ok([...ids].some((id) => id === target || id.startsWith(target)), `section/${target}`);
  }
});

test("contextual help targets exist", () => {
  const src = ["sidebar.js", "launch.js", "workflow.js"].map((f) => readFileSync(join(MOD, f), "utf8")).join("\n");
  const calls = [...src.matchAll(/openGuide\(([^)]*)\)/g)].map((m) => m[1]);
  const targets = calls.flatMap((c) => [...c.matchAll(/"([\w-]+)"/g)].map((m) => m[1])).filter((x) => x !== "tasks");
  assert.ok(targets.length >= 4);
  for (const t of targets) assert.ok(ids.has(t), t);
});

test("cockpit guide lists and prints sections without link syntax", () => {
  const list = JSON.parse(main(["guide", "--json"]).out);
  assert.equal(list.length, doc.sections.length);
  const out = main(["guide", "workflows"]).out;
  assert.match(out, /^## Workflows/);
  assert.doesNotMatch(out, /cockpit:open/);
});
