// The Changes panel's git parsing and graph layout. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseDecorations, parseLog, layoutGraph, parseRefs, parseTrack, parseNumstat, parseNameStatus, ago, badBranchName, logArgs, refArgs } from "../herdr-app/mods/cockpit-changes/gitdata.js";

const c = (hash, ...parents) => ({ hash, parents });

test("decorations: head branch first, remote HEAD dropped, tags", () => {
  const refs = parseDecorations("refs/remotes/origin/main, HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/HEAD, refs/heads/dev");
  assert.deepEqual(refs.map((r) => [r.kind, r.name, Boolean(r.head)]), [["local", "main", true], ["local", "dev", false], ["remote", "origin/main", false], ["tag", "v1", false]]);
  assert.deepEqual(parseDecorations("HEAD"), [{ kind: "head", name: "HEAD" }]);
  assert.deepEqual(parseDecorations(""), []);
});

test("graph: a straight line stays in lane 0", () => {
  const { rows, width } = layoutGraph([c("c", "b"), c("b", "a"), c("a")]);
  assert.equal(width, 1);
  assert.deepEqual(rows.map((r) => r.col), [0, 0, 0]);
  assert.equal(rows[0].tip, true);
  assert.deepEqual(rows[1].top, [{ from: 0, to: 0 }]);
  assert.deepEqual(rows[2].bottom, []);
});

test("graph: a merge opens a lane for its second parent and closes it at the fork", () => {
  // m merges f into b; f and b both come from a.
  const { rows, width } = layoutGraph([c("m", "b", "f"), c("f", "a"), c("b", "a"), c("a")]);
  assert.equal(width, 2);
  const [m, f, b, a] = rows;
  assert.deepEqual(m.bottom, [{ from: 0, to: 0 }, { from: 0, to: 1 }]);
  assert.equal(f.col, 1);
  assert.deepEqual(f.through, [0]);
  assert.equal(b.col, 0);
  assert.deepEqual(b.through, [1]);
  // Both lanes wait for a: they join at its node.
  assert.deepEqual(a.top, [{ from: 0, to: 0 }, { from: 1, to: 0 }]);
  assert.equal(a.col, 0);
});

test("graph: two branch tips side by side, a freed lane is reused", () => {
  const { rows } = layoutGraph([c("x", "a"), c("y", "a"), c("a"), c("z")]);
  assert.equal(rows[0].col, 0);
  assert.equal(rows[1].col, 1);
  assert.equal(rows[1].tip, true);
  assert.equal(rows[2].col, 0);
  assert.equal(rows[3].col, 0); // a ended both lanes
});

test("graph: a parent outside the list keeps its lane to the end", () => {
  const { rows } = layoutGraph([c("b", "a"), c("q", "p")]);
  assert.deepEqual(rows[1].through, [0]);
  assert.equal(rows[1].col, 1);
});

test("refs and tracking", () => {
  assert.deepEqual(parseTrack("ahead 2, behind 3"), { ahead: 2, behind: 3, gone: false });
  assert.deepEqual(parseTrack("gone"), { ahead: 0, behind: 0, gone: true });
  assert.deepEqual(parseTrack(""), { ahead: 0, behind: 0, gone: false });
  const US = "\x1f";
  const out = [
    ["refs/heads/main", "aaa", "origin/main", "ahead 1", "100", "subj", "*", "Me", ""].join(US),
    ["refs/heads/dev", "bbb", "", "", "90", "dev work", " ", "Me", ""].join(US),
    ["refs/remotes/origin/HEAD", "aaa", "", "", "100", "subj", " ", "Me", ""].join(US),
    ["refs/remotes/origin/feature/x", "ccc", "", "", "80", "fx", " ", "You", ""].join(US),
    ["refs/tags/v1", "tagobj", "", "", "70", "v1", " ", "Me", "ddd"].join(US),
  ].join("\n");
  const r = parseRefs(out);
  assert.equal(r.current.name, "main");
  assert.equal(r.current.ahead, 1);
  assert.deepEqual(r.local.map((b) => b.name), ["main", "dev"]);
  assert.deepEqual(r.remote.map((b) => [b.remote, b.short]), [["origin", "feature/x"]]);
  assert.equal(r.tags[0].hash, "ddd"); // annotated tag: the commit, not the tag object
});

test("numstat and name-status (-z)", () => {
  assert.deepEqual(parseNumstat("3\t1\ta.txt\0-\t-\tbin.png\0"), { "a.txt": { add: 3, del: 1, binary: false }, "bin.png": { add: 0, del: 0, binary: true } });
  assert.deepEqual(parseNameStatus("M\0a.txt\0A\0dir/b.txt\0"), [{ status: "M", path: "a.txt" }, { status: "A", path: "dir/b.txt" }]);
});

test("ago and branch names", () => {
  const now = Date.UTC(2026, 0, 31);
  assert.equal(ago(now - 30 * 1000, now), "now");
  assert.equal(ago(now - 5 * 60000, now), "5m");
  assert.equal(ago(now - 3 * 86400000, now), "3d");
  assert.equal(ago(now - 400 * 86400000, now), "1y");
  assert.equal(badBranchName("feature/login"), null);
  for (const bad of ["", "a b", "a..b", "-x", "x/", "x.lock", "a~1", "a:b"]) assert.ok(badBranchName(bad), bad);
});

test("against real git: log and refs parse, the graph lays out", () => {
  const dir = mkdtempSync(join(tmpdir(), "cockpit-gitdata-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  const commit = (msg) => { writeFileSync(join(dir, "f.txt"), msg); git("add", "-A"); git("commit", "-q", "-m", msg); };
  commit("one");
  git("switch", "-q", "-c", "topic");
  commit("two on topic");
  git("switch", "-q", "main");
  commit("three on main");
  git("merge", "-q", "--no-ff", "-X", "theirs", "-m", "merge topic", "topic");
  git("tag", "-a", "v1", "-m", "v1");
  const commits = parseLog(git(...logArgs()));
  assert.equal(commits.length, 4);
  assert.equal(commits[0].subject, "merge topic");
  assert.equal(commits[0].parents.length, 2);
  assert.ok(commits[0].refs.some((r) => r.kind === "local" && r.name === "main" && r.head));
  assert.ok(commits[0].refs.some((r) => r.kind === "tag" && r.name === "v1"));
  const { width, rows } = layoutGraph(commits);
  assert.equal(width, 2);
  assert.equal(rows.at(-1).commit.subject, "one");
  const refs = parseRefs(git(...refArgs()));
  assert.equal(refs.current.name, "main");
  assert.deepEqual(refs.local.map((b) => b.name).sort(), ["main", "topic"]);
  assert.equal(refs.tags[0].hash, commits[0].hash);
});
