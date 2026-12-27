// The first message an agent gets: role instructions, context, what is enforced vs. asked, the task.
import { accessOf, capabilities } from "./argv.js";

export function buildPrompt({ role, roles = [], providers, providerKey, access, instructions, task, ctx = {} }) {
  const a = accessOf(providers, providerKey, access);
  const caps = capabilities(providers, providerKey, access);
  const lines = [];
  const text = (instructions ?? role.instructions ?? "").trim();
  if (text) lines.push(text, "");
  if (caps.includes("orchestrate") && role.requires.includes("orchestrate")) {
    lines.push("## Starting workers");
    lines.push("Use `cockpit run <role> --task \"<exact scope>\"` from your shell. It picks the provider by policy, creates worktrees, takes worktree locks and records the agent in the task. Roles:");
    for (const r of roles.filter((x) => x.id !== role.id && x.id !== "custom")) lines.push(`- ${r.id}: ${r.label} (${r.access}${r.worktree === "isolated" ? ", own worktree" : ""})`);
    lines.push("For work in another repository add `--cwd <its folder>`: the worktree, the lock and the task record follow it, and the cockpit shows the repositories side by side.");
    lines.push("Check a choice first with `cockpit route <role> --explain`. Read workers with `hc read --lines 60 <name>`, wait with `hc wait <name>`.", "");
  }
  lines.push("## Context");
  if (ctx.repo) lines.push(`- Repository: ${ctx.repo}${ctx.branchNote ? `, ${ctx.branchNote}` : ctx.branch ? `, branch ${ctx.branch}` : ""}.`);
  if (ctx.cwd) lines.push(`- Working folder: ${ctx.cwd}`);
  if (ctx.taskId) lines.push(`- Task id: ${ctx.taskId} (\`cockpit task show ${ctx.taskId}\`)`);
  if (ctx.taskDir) lines.push(`- Task record: ${ctx.taskDir} (TASK.md: requirements, plan, decisions, findings, validation, remaining work).${caps.includes("task-notes") ? " Keep TASK.md up to date as you work." : " You cannot write it: put everything in your final message."}`);
  lines.push(`- Enforced by the tooling (${a.enforcement}): ${a.enforced}`);
  lines.push(`- Asked of you (not enforced): stay within your role's scope above${access === "read-only" ? "; do not try to modify files by other means" : ""}.`);
  if (ctx.lead) lines.push(caps.includes("orchestrate")
    ? `- Your lead is ${ctx.lead.name} (terminal ${ctx.lead.address}). When you finish or are blocked, report with: hc send ${ctx.lead.address} "<summary>"`
    : `- Your lead is ${ctx.lead.name} (terminal ${ctx.lead.address}); it reads your terminal. End with a clear final summary.`);
  lines.push("", "## Task", (task ?? "").trim() || role.defaultTask || "Wait for instructions.");
  return lines.join("\n");
}
