// Merges the cockpit's key fragment into a Herdr keys.json.
// - Replaces the whole "layout:engineering-cockpit" section (it belongs to the cockpit).
// - Adds the fragment's global keys; a global key the person bound to something else is kept
//   and reported, never overwritten.
// Usage: node merge-keys.mjs <keys.json> <keys.cockpit.json>
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";

const [keysPath, fragPath] = process.argv.slice(2);
if (!keysPath || !fragPath) { console.error("usage: merge-keys.mjs <keys.json> <fragment.json>"); process.exit(2); }
const keys = existsSync(keysPath) ? JSON.parse(readFileSync(keysPath, "utf8")) : {};
const frag = JSON.parse(readFileSync(fragPath, "utf8"));
const kept = [];
keys.global ??= {};
for (const [k, v] of Object.entries(frag.global ?? {})) {
  if (k in keys.global && keys.global[k] !== v) kept.push(`${k} stays "${keys.global[k]}" (cockpit wanted "${v}")`);
  else keys.global[k] = v;
}
for (const [section, map] of Object.entries(frag)) if (section !== "global") keys[section] = map;
const tmp = `${keysPath}.cockpit-tmp`;
writeFileSync(tmp, JSON.stringify(keys, null, 2) + "\n", "utf8");
renameSync(tmp, keysPath);
console.log(JSON.stringify({ merged: Object.keys(frag), kept }));
