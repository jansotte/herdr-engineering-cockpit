// Workflows: structured instructions for a lead agent (workflows/<id>.md), with execution profiles
// and approval gates. Not an execution engine: the lead follows the phases; the cockpit only records
// gates and enforces the ones marked enforced (cockpit run refuses their roles until approved).
import { parseFrontmatter } from "./frontmatter.js";

export const PROFILES = ["quick", "standard", "thorough"];

export function parseWorkflow(fileName, text) {
  const { meta, body } = parseFrontmatter(text);
  const profiles = meta.profiles && typeof meta.profiles === "object" ? meta.profiles : {};
  for (const p of PROFILES) profiles[p] = { summary: "", gates: [], ...profiles[p] };
  return { id: meta.id ?? fileName.replace(/\.md$/, ""), label: meta.label ?? meta.id, order: Number(meta.order ?? 99), description: meta.description ?? "", profiles, body };
}

export const gatesFor = (wf, profile) => (wf.profiles[profile]?.gates ?? []).map((g) => ({ id: g.id, name: g.name, enforced: Boolean(g.enforced), before: g.before ?? [], state: "pending" }));

// Why `role` may not start yet in this task, or null.
export function gateBlock(state, roleId) {
  const wf = state?.workflow;
  if (!wf) return null;
  if (wf.profile === "auto" && roleId !== "lead") return `the workflow's profile isn't chosen yet: the lead runs \`cockpit task profile ${state.id} quick|standard|thorough\` first`;
  const g = (state.gates ?? []).find((x) => x.enforced && x.before.includes(roleId) && x.state !== "approved");
  return g ? `gate "${g.name}" (${g.id}) is ${g.state === "rejected" ? "rejected" : "not approved yet"}; ${roleId} workers wait for it (enforced)` : null;
}

// What the lead is told on top of its role: the profile, the gates and how to handle them, the phases.
export function workflowInstructions(wf, profile, taskId) {
  const lines = [`## Workflow: ${wf.label}`, wf.description, ""];
  if (profile === "auto") {
    lines.push("**Choose the profile** from the task's size and risk, and record it before starting any worker:",
      `\`cockpit task profile ${taskId} quick|standard|thorough\``,
      "- quick: small, low-risk, well-understood change (a few files, no data or security impact). No workers, or one.",
      "- standard: the default for normal features and fixes. One developer per independent piece, tests, one independent review.",
      "- thorough: security-sensitive, cross-cutting, data migrations, public API changes, releases. QA, security and independent review, and human sign-off.");
    for (const p of PROFILES) lines.push(`  - ${p}: ${wf.profiles[p].summary}${wf.profiles[p].gates.length ? ` Gates: ${wf.profiles[p].gates.map((g) => g.name).join(", ")}.` : ""}`);
  } else lines.push(`**Profile: ${profile}.** ${wf.profiles[profile].summary}`);
  lines.push("Delegate only where it saves time or adds independence: every worker spends usage limits. Never start a worker for a few minutes of work.", "");
  const gates = profile === "auto" ? [] : wf.profiles[profile].gates;
  lines.push("## Approval gates");
  if (profile === "auto") lines.push("They depend on the profile you choose; `cockpit task show " + taskId + "` lists them once it is set.");
  else if (!gates.length) lines.push("None for this profile. Still ask the human before anything irreversible.");
  else for (const g of gates) lines.push(`- ${g.id}: ${g.name} — ${g.enforced ? `ENFORCED: cockpit run refuses ${g.before.join(", ")} until it is approved` : "instruction: nothing technical stops you; you must still wait"}`);
  lines.push(`At a gate: put what the human needs to decide into TASK.md, run \`cockpit task gate ${taskId} <gate> request\`, tell the human what to review, then stop and wait. Continue only after they approve (the cockpit's Tasks view shows Approve/Reject; \`cockpit task show ${taskId}\` shows the decision). You cannot approve gates yourself.`, "");
  lines.push(wf.body);
  return lines.join("\n");
}
