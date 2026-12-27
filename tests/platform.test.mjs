// Installing on a computer that never had the cockpit, and what differs on macOS.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { templateDir, codexTrustHeaders } from "../herdr-app/mods/cockpit/bin/cockpit.mjs";

const REPO = resolve(import.meta.dirname, "..");
const read = (f) => readFileSync(join(REPO, f), "utf8");
const scratch = (t) => { const d = mkdtempSync(join(tmpdir(), "cockpit it's-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const posix = { skip: process.platform === "win32" && "needs a Unix shell" };

test("install.mjs: fresh install, own files kept, rollback", (t) => {
  const d = scratch(t), app = join(d, "herdr-app");
  const run = (...a) => spawnSync(process.execPath, [join(REPO, "install.mjs"), "--target", app, "--backup-root", join(d, "backups"), "--bin-dir", join(d, "bin"), "--template-dir", join(d, "templates"), ...a], { encoding: "utf8" });
  assert.match(run().stderr, /open it once/);
  mkdirSync(join(app, "mods/cockpit"), { recursive: true });
  writeFileSync(join(app, "keys.json"), JSON.stringify({ global: { "ctrl-f2": "mine" } }));
  writeFileSync(join(app, "mods/cockpit/gpui-kit.d.ts"), "herdr's");
  writeFileSync(join(app, "mods/cockpit/old.js"), "stale");
  mkdirSync(join(d, "templates")); writeFileSync(join(d, "templates/lead.md"), "---\nname: lead\n---\nmy own\n");

  assert.match(run("--dry-run").stdout, /would back up/);
  assert.ok(!existsSync(join(app, "layouts")));
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  for (const f of ["layouts/engineering-cockpit.json", "themes/engineering-cockpit.json", "mods/cockpit/main.js", "mods/cockpit-files/main.js"]) assert.ok(existsSync(join(app, f)), f);
  const keys = JSON.parse(readFileSync(join(app, "keys.json"), "utf8"));
  assert.equal(keys.global["ctrl-f2"], "mine");
  assert.equal(keys["layout:engineering-cockpit"].f1, "cockpit.guide");
  assert.equal(readFileSync(join(app, "mods/cockpit/gpui-kit.d.ts"), "utf8"), "herdr's");
  assert.ok(!existsSync(join(app, "mods/cockpit/old.js")));
  assert.match(readFileSync(join(d, "templates/lead.md"), "utf8"), /my own/);
  assert.ok(existsSync(join(d, "templates/reviewer.md")));
  if (process.platform !== "win32") assert.match(spawnSync(join(d, "bin/cockpit"), ["roles"], { encoding: "utf8" }).stdout, /^lead/m);

  assert.equal(run("--rollback", "latest").status, 0);
  assert.ok(!existsSync(join(app, "layouts/engineering-cockpit.json")) && existsSync(join(app, "mods/cockpit/old.js")));
  assert.deepEqual(JSON.parse(readFileSync(join(app, "keys.json"), "utf8")), { global: { "ctrl-f2": "mine" } });
});

test("hc templates and Codex trust entries follow the platform", () => {
  const p = (s) => s.replace(/\\/g, "/");
  assert.equal(p(templateDir("darwin", {}, "/Users/me")), "/Users/me/.config/herdr-core/templates");
  assert.equal(p(templateDir("win32", { APPDATA: "C:/A" }, "C:/u")), "C:/A/herdr-core/templates");
  assert.equal(codexTrustHeaders("/Users/Me/Dev/App", "darwin")[0], '[projects."/Users/Me/Dev/App"]');
  assert.deepEqual(codexTrustHeaders("C:/Dev/App", "win32"), ["[projects.'c:\\dev\\app']"]);
});

test("the Files panel's shell listing", posix, (t) => {
  const d = scratch(t); mkdirSync(join(d, "a dir")); mkdirSync(join(d, ".git")); writeFileSync(join(d, ".env"), ""); writeFileSync(join(d, "b.txt"), "");
  const script = JSON.parse(`"${/const script = '(.+)';/.exec(read("herdr-app/mods/cockpit-files/main.js"))[1].replace(/"/g, '\\"')}"`);
  const f = spawnSync("sh", ["-c", script, "files", d], { encoding: "utf8" }).stdout.split("\0");
  const got = []; for (let i = 0; i + 1 < f.length; i += 2) got.push(f[i] + f[i + 1]);
  assert.deepEqual(got.sort(), ["da dir", "f.env", "fb.txt"]);
});

test("the Codex usage reader's shell script", posix, (t) => {
  const d = mkdtempSync(join(tmpdir(), "cockpit-codex-")); t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, "sessions/2026"), { recursive: true });
  writeFileSync(join(d, "sessions/2026/rollout-1.jsonl"), '{"a":1}\n{"rate_limits":{"old":1}}\n{"rate_limits":{"new":1}}\n');
  const script = JSON.parse(/const CODEX_SH = (".+");/.exec(read("herdr-app/mods/cockpit/sidebar.js"))[1]);
  assert.equal(spawnSync("sh", ["-c", script], { encoding: "utf8", env: { ...process.env, CODEX_HOME: d } }).stdout.trim(), '{"rate_limits":{"new":1}}');
});

test("the cockpit command works through a linked folder", (t) => {
  const d = scratch(t), link = join(d, "link");
  symlinkSync(join(REPO, "herdr-app/mods/cockpit"), link, "junction");
  assert.match(spawnSync(process.execPath, [join(link, "bin/cockpit.mjs"), "roles"], { encoding: "utf8" }).stdout, /^lead/m);
  rmSync(link, { recursive: false, force: true });
});
