// The repositories one piece of work (a tab: its lead, workers and what they left behind) touches.
// Pure: the sidebar feeds it folders and git facts, every part of the cockpit reads the result.

// Folders come with either slash; one spelling, so the same folder is read once.
export const normDir = (p) => (p && /^([A-Za-z]:|\\\\)/.test(p) ? p.replace(/\\/g, "/") : p ?? "").replace(/(.)\/+$/, "$1");
export const placeKey = (on, cwd) => JSON.stringify([on ?? null, normDir(cwd)]);
const low = (p) => normDir(p).toLowerCase();

// places: [{ on, cwd, agent? }] in display order (the lead first).
// info: placeKey -> git facts (lib.js gitInfo) | null (not a repository).
// nested: placeKey -> [folders] for a plain folder that holds repositories.
// Returns { repos: [{ key, repo, color, agents, checkouts: [{ cwd, on, top, branch, linked, dirty, ahead, behind, agents }] }] }.
export function buildWork(places, info, nested = {}) {
  const repos = [], byKey = new Map();
  const add = (on, cwd, agent) => {
    const g = info[placeKey(on, cwd)];
    if (!g) return false;
    let r = byKey.get(g.key);
    if (!r) { r = { key: g.key, repo: g.repo, color: repos.length, agents: [], checkouts: [] }; byKey.set(g.key, r); repos.push(r); }
    let c = r.checkouts.find((x) => low(x.top) === low(g.top));
    if (!c) { c = { cwd: g.top, on: on ?? null, top: g.top, branch: g.branch ?? g.detached ?? null, linked: g.linked, dirty: g.dirty, ahead: g.ahead, behind: g.behind, agents: [] }; r.checkouts.push(c); }
    if (agent && !c.agents.includes(agent)) c.agents.push(agent);
    if (agent && !r.agents.includes(agent)) r.agents.push(agent);
    return true;
  };
  for (const p of places) if (p.cwd && !add(p.on, p.cwd, p.agent)) for (const d of nested[placeKey(p.on, p.cwd)] ?? []) add(p.on, d, null);
  return { repos };
}

export const isMulti = (work) => (work?.repos.length ?? 0) > 1;
export const dirtyOf = (r) => r.checkouts.reduce((n, c) => n + (c.dirty ?? 0), 0);

// The checkout a folder is in: the deepest one that contains it.
export function checkoutAt(work, cwd, on = null) {
  const at = low(cwd);
  let best = null;
  for (const repo of work?.repos ?? []) for (const checkout of repo.checkouts) {
    const top = low(checkout.top);
    if ((checkout.on ?? null) !== (on ?? null) || !(at === top || at.startsWith(`${top}/`))) continue;
    if (!best || top.length > low(best.checkout.top).length) best = { repo, checkout };
  }
  return best;
}

// Which checkout to show when a repository is picked: one with changes, else the first.
export const bestCheckout = (r) => r.checkouts.find((c) => c.dirty > 0) ?? r.checkouts[0];
