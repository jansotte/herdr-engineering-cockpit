// The command line for a provider, model and access mode, from providers.json.
// Placeholders: {model}, {taskDir} (absolute), {taskDirHome} (~-relative), {readOnlyTools}, {taskTools}.

export function accessOf(providers, providerKey, access) {
  const p = providers[providerKey];
  if (!p) throw new Error(`unknown provider "${providerKey}"`);
  const a = p.access?.[access];
  if (!a) throw new Error(`${providerKey} has no "${access}" access mode`);
  return a;
}

export function capabilities(providers, providerKey, access) {
  try { return accessOf(providers, providerKey, access).capabilities ?? []; } catch { return []; }
}

// Is this model right for this provider? { error } when it belongs to the other one, { warning } when
// it is an exact Claude version (it stays on that version; the aliases follow new releases).
const FAMILY = { claude: /^(claude|opus|sonnet|haiku|fable)\b/i, codex: /^(gpt|codex|o\d)/i };
export function checkModel(providerKey, model) {
  if (!model) return {};
  const owner = Object.keys(FAMILY).find((k) => FAMILY[k].test(model));
  if (FAMILY[providerKey] && owner && owner !== providerKey) return { error: `model "${model}" belongs to ${owner}, not ${providerKey}: pass --provider ${owner}, or leave --model out` };
  const alias = providerKey === "claude" ? /^claude-(opus|sonnet|haiku|fable)-\d/i.exec(model)?.[1].toLowerCase() : null;
  return alias ? { warning: `model "${model}" is an exact version and won't follow new releases: use "${alias}" for the latest` } : {};
}

export function buildArgv(providers, providerKey, { model = null, access = "default", taskDir = null, taskDirHome = null } = {}) {
  const p = providers[providerKey];
  if (!p) throw new Error(`unknown provider "${providerKey}"`);
  const a = accessOf(providers, providerKey, access);
  const fill = (s) => s.replace("{taskDir}", taskDir ?? "").replace("{taskDirHome}", taskDirHome ?? "");
  const taskTools = (taskDir ? (p.taskTools ?? []) : []).map(fill);
  const tools = [...(p.readOnlyTools ?? []), ...taskTools];
  const args = [...(a.args ?? []), ...(taskDir ? (a.taskArgs ?? []) : [])]
    .map((x) => x.replace("{readOnlyTools}", tools.join(",")).replace("{taskTools}", taskTools.join(",")))
    .map(fill);
  const modelArgs = model ? (p.model ?? []).map((x) => x.replace("{model}", model)) : [];
  return [...p.argv, ...modelArgs, ...args];
}

// A command line as one shell string (for hc templates, which run through `sh -c`).
export function shellJoin(argv) {
  return argv.map((a) => (/^[\w./:=@,+-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\''`)}'`)).join(" ");
}
