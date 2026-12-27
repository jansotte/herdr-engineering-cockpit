// Which tasks stay in the Tasks view, and which repositories a task or a tab touches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { taskActive, taskRepos } from "../herdr-app/mods/cockpit/core/tasklist.js";
import { buildWork, isMulti, checkoutAt, bestCheckout, placeKey, dirtyOf } from "../herdr-app/mods/cockpit/core/multirepo.js";

const now = 1e12;
const agent = (status, live = status !== "ended" && status !== "unknown") => ({ status, live });
const task = (status, agents = [], more = {}) => ({ status, agents, gates: [], created: now - 86400000, ...more });

test("finished tasks leave the list: done, cancelled, or every agent has ended", () => {
  assert.equal(taskActive(task("done", [agent("idle")]), now), false);
  assert.equal(taskActive(task("cancelled"), now), false);
  assert.equal(taskActive(task("in-progress", [agent("ended"), agent("ended")]), now), false);
  assert.equal(taskActive(task("in-progress"), now), false, "a launch that never started");
});

test("open tasks stay: live agents, review, a waiting gate, planned, just created, unknown", () => {
  assert.equal(taskActive(task("in-progress", [agent("ended"), agent("idle")]), now), true);
  assert.equal(taskActive(task("review", [agent("ended")]), now), true);
  assert.equal(taskActive(task("in-progress", [agent("ended")], { gates: [{ state: "awaiting" }] }), now), true);
  assert.equal(taskActive(task("todo"), now), true);
  assert.equal(taskActive(task("in-progress", [], { created: now - 5000 }), now), true);
  assert.equal(taskActive(task("in-progress", [agent("unknown")]), now), true, "herdr-core not reachable");
});

test("a done task comes back while an agent works on it again", () => {
  assert.equal(taskActive(task("done", [agent("working")]), now), true);
  assert.equal(taskActive(task("done", [agent("blocked")]), now), true);
});

test("a task's repositories: its own first, then its agents', old records from their folder", () => {
  const t = { repo: { name: "app", root: "C:/dev/app" }, agents: [
    { cwd: "C:/dev/app" }, { cwd: "C:\\wt\\app\\developer-1" }, { cwd: "C:/wt/charts/developer-2" }, { cwd: "C:/dev/docs", repo: "documentation" }, { cwd: "C:/dev/lib" }] };
  assert.deepEqual(taskRepos(t, "C:/wt").map((r) => r.name), ["app", "charts", "documentation", "lib"]);
  assert.equal(taskRepos(t, "C:/wt")[1].cwd, "C:/wt/charts/developer-2");
  assert.deepEqual(taskRepos({ repo: null, agents: [] }, "C:/wt"), []);
});

const git = (repo, top, more = {}) => ({ key: repo, repo, top, branch: "main", dirty: 0, ahead: 0, behind: 0, linked: false, ...more });
const info = {
  [placeKey(null, "C:/dev/app")]: git("app", "C:/dev/app"),
  [placeKey(null, "C:/dev/app/src")]: git("app", "C:/dev/app"),
  [placeKey(null, "C:/wt/app/d1")]: git("app", "C:/wt/app/d1", { branch: "d1", linked: true, dirty: 3 }),
  [placeKey(null, "C:/wt/charts/d2")]: git("charts", "C:/wt/charts/d2", { branch: "d2", linked: true }),
  [placeKey(null, "C:/dev")]: null,
};

test("one repository, however many worktrees, is not multi-repo", () => {
  const w = buildWork([{ cwd: "C:\\dev\\app", agent: "t1" }, { cwd: "C:/dev/app/src", agent: "t2" }, { cwd: "C:/wt/app/d1", agent: "t3" }], info);
  assert.equal(isMulti(w), false);
  assert.deepEqual(w.repos[0].checkouts.map((c) => [c.branch, c.agents]), [["main", ["t1", "t2"]], ["d1", ["t3"]]]);
  assert.equal(dirtyOf(w.repos[0]), 3);
  assert.equal(bestCheckout(w.repos[0]).branch, "d1");
});

test("several repositories: stable colors in order, folders outside git ignored", () => {
  const w = buildWork([{ cwd: "C:/dev/app", agent: "t1" }, { cwd: "C:/dev", agent: "t9" }, { cwd: "C:/wt/charts/d2", agent: "t4" }], info);
  assert.equal(isMulti(w), true);
  assert.deepEqual(w.repos.map((r) => [r.repo, r.color, r.agents]), [["app", 0, ["t1"]], ["charts", 1, ["t4"]]]);
});

test("a plain folder holding repositories brings them in", () => {
  const w = buildWork([{ cwd: "C:/dev", agent: "t9" }], info, { [placeKey(null, "C:/dev")]: ["C:/dev/app", "C:/wt/charts/d2"] });
  assert.deepEqual(w.repos.map((r) => r.repo), ["app", "charts"]);
});

test("the checkout of a folder: the deepest match, on the same machine", () => {
  const w = buildWork([{ cwd: "C:/dev/app" }, { cwd: "C:/wt/charts/d2" }], info);
  assert.equal(checkoutAt(w, "c:\\DEV\\app\\src\\x").repo.repo, "app");
  assert.equal(checkoutAt(w, "C:/dev/application"), null);
  assert.equal(checkoutAt(w, "C:/dev/app", "vps"), null);
});
