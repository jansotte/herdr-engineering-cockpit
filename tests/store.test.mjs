// Task records and worktree locks: atomic acquisition, identity, stale detection, concurrent updates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const home = mkdtempSync(join(tmpdir(), "cockpit-store-"));
process.env.COCKPIT_HOME = home;
const store = await import("../herdr-app/mods/cockpit/bin/store.mjs");
const STORE_URL = pathToFileURL(join(import.meta.dirname, "../herdr-app/mods/cockpit/bin/store.mjs")).href;

// Runs `body` (a module source using `s` = store) in N processes at once; resolves with their outputs.
function race(n, body) {
  const script = join(home, `race-${Math.random().toString(16).slice(2)}.mjs`);
  writeFileSync(script, `import * as s from ${JSON.stringify(STORE_URL)};\n${body}\n`);
  return Promise.all(Array.from({ length: n }, () => new Promise((res) => {
    const p = spawn(process.execPath, [script], { env: { ...process.env, COCKPIT_HOME: home } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("close", () => res(out.trim()));
  })));
}

test("a task has TASK.md (human), state.json (machine) and an append-only event log", () => {
  const s = store.createTask({ title: "Fix login", text: "Users can't log in", repo: { name: "r", root: "/r" }, branch: "main" });
  const dir = store.taskDir(s.id);
  assert.match(readFileSync(join(dir, "TASK.md"), "utf8"), /## Requirements\nUsers can't log in[\s\S]*## Remaining work[\s\S]*## Handover log/);
  assert.equal(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).status, "in-progress");
  store.event(s.id, "note", { x: 1 });
  const ev = readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(ev.map((e) => e.type), ["task.created", "note"]);
});

test("lock acquisition is atomic: of 12 simultaneous launches exactly one gets the worktree", async () => {
  const outs = await race(12, `const r = s.acquireLock("C:/repo/wt-race", { task: "t" }); console.log(r.ok ? "WON" : "LOST");`);
  assert.equal(outs.filter((o) => o === "WON").length, 1, outs.join(","));
  assert.equal(outs.filter((o) => o === "LOST").length, 11);
});

test("the lock is bound to the agent identity; others can't bind or release it", () => {
  const wt = "C:/repo/wt-bind";
  assert.ok(store.acquireLock(wt, { task: "t1" }).ok);
  assert.equal(store.acquireLock(wt.toUpperCase().replace(/\//g, "\\"), {}).ok, false, "same path in another spelling is the same lock");
  store.bindLock(wt, { address: "t9", created_ms: 111, core: "c1" });
  assert.throws(() => store.bindLock(wt, { address: "t8" }), /not acquired by this launch/);
  assert.throws(() => store.releaseLock(wt, { address: "t9", created_ms: 222 }), /someone else/);
  assert.equal(store.releaseLock(wt, { address: "t9", created_ms: 111 }), true);
  assert.equal(store.readLock(wt), null);
});

test("stale detection asks herdr-core and never guesses", () => {
  const held = { state: "held", owner: { address: "t9", created_ms: 111, core: "c1" } };
  const st = (lookup, lock = held, core = "c1") => store.lockStatus(lock, lookup, core).state;
  assert.equal(st(() => ({ state: "live", created_ms: 111 })), "held");
  assert.equal(st(() => ({ state: "finished", created_ms: 111 })), "stale");
  assert.equal(st(() => null), "stale", "hc says it doesn't exist");
  assert.equal(st(() => ({ state: "live", created_ms: 999 })), "stale", "address reused by another terminal");
  assert.equal(st(() => { throw new Error("pipe"); }), "unknown", "hc unreachable: not stale");
  assert.equal(st(() => ({ state: "finished" }), held, "c2"), "unknown", "another core");
  assert.equal(store.lockStatus({ state: "pending", at: Date.now() }, () => null, "c1").state, "held");
  assert.equal(store.lockStatus({ state: "pending", at: Date.now() - 300000 }, () => null, "c1").state, "stale");
  assert.equal(store.lockStatus(null, () => null).state, "free");
});

test("an agent that exited inside its wrapper shell no longer holds the lock", () => {
  const held = { state: "held", owner: { address: "t2b", created_ms: 111, core: "c1", name: "lead-2" } };
  const term = (fg, fgPid, argv0 = "powershell.exe") => () => ({ state: "live", created_ms: 111, pid: 6592, argv: [argv0], foreground: { name: fg, pid: fgPid } });
  assert.equal(store.lockStatus(held, term("powershell.exe", 6592), "c1").state, "stale", "agent exited: the shell is back in the foreground");
  assert.equal(store.lockStatus(held, term("claude.exe", 20688), "c1").state, "held", "agent running in the shell");
  assert.equal(store.lockStatus(held, term("bash.exe", 7000), "c1").state, "held", "agent running a command: a child shell, not the wrapper");
  assert.equal(store.lockStatus(held, term("claude.EXE", 6592, "claude"), "c1").state, "held", "agent started directly");
  assert.equal(store.lockStatus(held, () => ({ state: "live", created_ms: 111 }), "c1").state, "held", "no foreground info: not guessed");
});

test("concurrent state updates don't lose writes", async () => {
  const s = store.createTask({ title: "race" });
  await race(10, `s.updateTask(${JSON.stringify(s.id)}, (x) => { x.agents.push({ address: "p" + process.pid }); }); console.log("ok");`);
  assert.equal(store.loadTask(s.id).agents.length, 10);
});
