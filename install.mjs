// Installs the Engineering Cockpit into Herdr on macOS (or Linux), or rolls an installation back.
// On Windows use install.ps1, which does the same.
//
//   node install.mjs                    install from this repository
//   node install.mjs --dry-run          list what would change
//   node install.mjs --list-backups
//   node install.mjs --rollback latest  (or a backup's name)
//
// Backs up every file it touches, copies the layout, theme and cockpit mods, merges the key bindings,
// installs the `cockpit` command in ~/.local/bin and regenerates the hc role templates. Never touches
// running terminals, Herdr's own layouts and mods, credentials, or task records.
// For tests: --target, --backup-root, --bin-dir, --template-dir.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, cpSync, rmSync, chmodSync, statSync } from "node:fs";
import { join, dirname, basename, relative, delimiter } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = dirname(fileURLToPath(import.meta.url));
const SRC = join(REPO, "herdr-app");
const MODS = ["cockpit", "cockpit-pane", "cockpit-toast", "cockpit-files", "cockpit-changes"];
const FILES = ["layouts/engineering-cockpit.json", "layouts/engineering-cockpit.svg", "themes/engineering-cockpit.json"];
const HERDR_WRITES = new Set(["gpui-kit.d.ts", "jsconfig.json"]); // in each mod folder: left alone

const opt = {};
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i].replace(/^--/, "");
  if (["dry-run", "list-backups"].includes(k)) opt[k] = true;
  else if (["rollback", "target", "backup-root", "bin-dir", "template-dir"].includes(k) && process.argv[i + 1]) opt[k] = process.argv[++i];
  else die(`Unknown option or missing value: ${process.argv[i]}`);
}
function die(m) { console.error(m); process.exit(1); }
const say = (m) => console.log(`  ${m}`);

if (process.platform === "win32" && !opt.target) die("On Windows, run .\\install.ps1 instead.");
const HOME = homedir();
const CONFIG = process.env.XDG_CONFIG_HOME || join(HOME, ".config");
const TARGET = opt.target ?? process.env.HERDR_APP_HOME ?? join(HOME, ".config", "herdr-app");
const BACKUPS = opt["backup-root"] ?? join(HOME, ".config", "herdr-app-backups");
const BIN = opt["bin-dir"] ?? join(HOME, ".local", "bin");
const TEMPLATES = opt["template-dir"] ?? join(CONFIG, "herdr-core", "templates");
const backups = () => (existsSync(BACKUPS) ? readdirSync(BACKUPS).filter((n) => existsSync(join(BACKUPS, n, "manifest.json"))).sort() : []);

if (opt["list-backups"]) { for (const n of backups()) console.log(n); process.exit(0); }

if (opt.rollback) {
  const name = opt.rollback === "latest" ? backups().pop() : opt.rollback;
  if (!name || !backups().includes(name)) die(`Backup not found: ${opt.rollback}`);
  const m = JSON.parse(readFileSync(join(BACKUPS, name, "manifest.json"), "utf8"));
  console.log(`Rolling back to ${name} (made ${m.created} from ${m.commit})`);
  for (const e of m.entries) {
    if (!opt["dry-run"]) {
      rmSync(e.path, { recursive: true, force: true });
      if (e.existed) { mkdirSync(dirname(e.path), { recursive: true }); cpSync(join(BACKUPS, name, e.saved), e.path, { recursive: true }); }
    }
    say(`${e.existed ? "restore" : "remove "} ${e.path}`);
  }
  console.log("Done. Herdr reloads changed files by itself.");
  process.exit(0);
}

// ---- install
if (!existsSync(TARGET)) die(`Herdr config folder not found: ${TARGET}. Install Herdr, open it once, then run this again.`);
const git = (...a) => { const r = spawnSync("git", ["-C", REPO, ...a], { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : ""; };
const commit = `${git("rev-parse", "--short", "HEAD") || "uncommitted"}${git("status", "--porcelain") ? "+dirty" : ""}`;
const generated = (f) => /^generated-by: cockpit/m.test(readFileSync(f, "utf8").split("\n").slice(0, 12).join("\n"));
const templates = new Set(readdirSync(join(SRC, "mods/cockpit/roles")).filter((f) => f.endsWith(".md")).map((f) => join(TEMPLATES, f)));
if (existsSync(TEMPLATES)) for (const f of readdirSync(TEMPLATES)) if (f.endsWith(".md") && generated(join(TEMPLATES, f))) templates.add(join(TEMPLATES, f));
const targets = [...FILES.map((f) => join(TARGET, f)), join(TARGET, "keys.json"), ...MODS.map((m) => join(TARGET, "mods", m)), join(BIN, "cockpit"), ...templates];

console.log(`Installing Engineering Cockpit (${commit}) into ${TARGET}`);
if (opt["dry-run"]) { for (const t of targets) say(`would back up and replace ${t}`); process.exit(0); }

const now = new Date(), two = (n) => String(n).padStart(2, "0");
const stamp = `cockpit-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
const dir = join(BACKUPS, stamp);
if (existsSync(dir)) die(`Backup ${stamp} already exists; wait a second and run this again.`);
mkdirSync(dir, { recursive: true });
const entries = targets.map((path, i) => {
  const existed = existsSync(path), saved = `item${i + 1}`;
  if (existed) cpSync(path, join(dir, saved), { recursive: true });
  return { path, saved, existed };
});
writeFileSync(join(dir, "manifest.json"), JSON.stringify({ created: now.toISOString(), commit, target: TARGET, entries }, null, 2));
say(`backup: ${dir}`);

for (const f of FILES) { mkdirSync(dirname(join(TARGET, f)), { recursive: true }); cpSync(join(SRC, f), join(TARGET, f)); say(`copied ${f}`); }

const keep = (p) => HERDR_WRITES.has(basename(p));
const walk = (d) => (existsSync(d) ? readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);
for (const m of MODS) {
  const from = join(SRC, "mods", m), to = join(TARGET, "mods", m);
  cpSync(from, to, { recursive: true, filter: (p) => !keep(p) });
  for (const p of walk(to)) if (!keep(p) && !existsSync(join(from, relative(to, p)))) rmSync(p);
  say(`synced mods/${m}`);
}

const node = (...a) => {
  const r = spawnSync(process.execPath, a, { encoding: "utf8" });
  if (r.status !== 0) die(`${(r.stderr || r.stdout).trim()}\nUndo with: node install.mjs --rollback ${stamp}`);
  return r.stdout.trim();
};
say(`keys: ${node(join(REPO, "tools/merge-keys.mjs"), join(TARGET, "keys.json"), join(SRC, "keys.cockpit.json"))}`);

const cli = join(TARGET, "mods/cockpit/bin/cockpit.mjs");
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, "cockpit"), `#!/bin/sh\nexec node '${cli.replace(/'/g, "'\\''")}' "$@"\n`);
chmodSync(join(BIN, "cockpit"), 0o755);
say(`command: ${join(BIN, "cockpit")}`);
say(`templates: ${node(cli, "sync-templates", "--dir", TEMPLATES)}`);

// What this computer still needs; nothing here is changed for you.
const path = (process.env.PATH ?? "").split(delimiter);
const has = (cmd) => path.some((d) => d && ["", ".exe", ".cmd"].some((x) => existsSync(join(d, cmd + x))));
for (const [cmd, what] of [["git", "Git"], ["hc", "herdr-core's command; open Herdr once"], ["claude", "Claude Code, for the Claude roles"], ["codex", "Codex CLI, for the Codex roles"]]) if (!has(cmd)) say(`missing: ${cmd} (${what})`);
if (!path.includes(BIN)) say(`missing: ${BIN} is not on your PATH, so agents can't run 'cockpit'. On a Mac, add this line to ~/.zprofile, then restart Herdr:\n    export PATH="${BIN.replace(HOME, "$HOME")}:$PATH"`);
console.log(`Installed. In Herdr, press Ctrl+Shift+L until the cockpit shows. Undo with: node install.mjs --rollback ${stamp}`);
