// Markdown with a small front matter: `key: value` lines between --- markers. Values that look
// like JSON (objects, arrays, numbers, true/false/null, quoted strings) are parsed as JSON.
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text ?? "");
  if (!m) return { meta: {}, body: (text ?? "").trim() };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!k) continue;
    const raw = k[2].trim();
    let v = raw;
    if (/^[{["]|^-?\d+(\.\d+)?$|^(true|false|null)$/.test(raw)) { try { v = JSON.parse(raw); } catch { v = raw; } }
    meta[k[1]] = v;
  }
  return { meta, body: m[2].trim() };
}

export function renderFrontmatter(meta, body) {
  const lines = Object.entries(meta).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return `---\n${lines.join("\n")}\n---\n${body ?? ""}\n`;
}
