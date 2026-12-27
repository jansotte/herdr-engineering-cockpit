// GUIDE.md: one "## " section per topic. Shared by the guide dialog and `cockpit guide`.
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export function parseGuide(text) {
  const parts = text.split(/^## /m);
  const title = (/^# (.+)$/m.exec(parts[0])?.[1] ?? "Guide").trim();
  const sections = parts.slice(1).map((p) => {
    const nl = p.indexOf("\n");
    const name = (nl < 0 ? p : p.slice(0, nl)).trim();
    return { id: slugify(name), name, body: (nl < 0 ? "" : p.slice(nl + 1)).trim() };
  });
  return { title, sections };
}

