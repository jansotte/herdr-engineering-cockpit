// Roles: one Markdown file each (roles/<id>.md). The front matter says who may run it and how;
// the body is the role's instructions. This is the only definition of a role.
import { parseFrontmatter } from "./frontmatter.js";

const POLICIES = ["Preferred", "Balanced", "Independent", "Manual"];
const ACCESS = ["read-only", "edit", "default"];

export function parseRole(fileName, text) {
  const { meta, body } = parseFrontmatter(text);
  const id = meta.id ?? fileName.replace(/\.md$/, "");
  const role = {
    id,
    label: meta.label ?? id,
    role: meta.role ?? id,
    order: Number(meta.order ?? 99),
    policy: POLICIES.includes(meta.policy) ? meta.policy : "Manual",
    preferred: meta.preferred ?? null,
    access: ACCESS.includes(meta.access) ? meta.access : "default",
    worktree: meta.worktree === "isolated" ? "isolated" : "shared",
    placement: ["worker", "tab", "space"].includes(meta.placement) ? meta.placement : "tab",
    requires: Array.isArray(meta.requires) ? meta.requires : [],
    providers: meta.providers && typeof meta.providers === "object" ? meta.providers : {},
    defaultTask: typeof meta.defaultTask === "string" ? meta.defaultTask : "",
    instructions: body,
  };
  return role;
}

export function sortRoles(roles) {
  return [...roles].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}
