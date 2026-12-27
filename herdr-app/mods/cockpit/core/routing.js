// Provider routing. Two separate stages:
//  1. eligibility: hard constraints (enabled, allowed for the role, capabilities for the access mode,
//     a fresh reading showing a limit exhausted, and independence when the policy demands it).
//  2. scoring among eligible providers only: suitability, short-term (5h) and weekly usage at their
//     pessimistic bound, resets that are close, and how uncertain the readings are.
// Policies decide how the score is used. Every decision carries its reasons.
import { capabilities } from "./argv.js";
import { assess } from "./usage.js";

export const POLICIES = ["Preferred", "Balanced", "Independent", "Manual"];
const DEFAULTS = { staleMinutes: 30, exhaustedAt: { short: 98, weekly: 98 }, nearLimit: { short: 90, weekly: 90 }, resetSoonMinutes: 45, weights: { suitability: 1, short: 1.2, weekly: 1, uncertainty: 0.4 } };
const isWeekly = (w) => w.minutes >= 1440;
const fmtPct = (w) => (w.high != null && w.high > w.low + 0.5 ? `${Math.round(w.low)}–${Math.round(w.high)}%` : `${Math.round(w.low)}%`);
const settings = (config = {}) => ({ ...DEFAULTS, ...config, weights: { ...DEFAULTS.weights, ...config.weights }, nearLimit: { ...DEFAULTS.nearLimit, ...config.nearLimit }, exhaustedAt: { ...DEFAULTS.exhaustedAt, ...config.exhaustedAt } });

// The usage picture of one provider: its worst short and weekly windows, with uncertainty.
export function usageView(reading, now, cfg) {
  const a = assess(reading, now, { staleMs: cfg.staleMinutes * 60000 });
  if (!a) return { known: false, stale: true, short: null, weekly: null, age: null };
  const worst = (ws) => ws.reduce((m, w) => (!m || (w.high ?? w.low) > (m.high ?? m.low) ? w : m), null);
  return { known: true, stale: a.stale, age: a.age, short: worst(a.windows.filter((w) => !isWeekly(w))), weekly: worst(a.windows.filter(isWeekly)) };
}

export function eligibility(role, providers, access, { usage = {}, now = Date.now(), config = {}, exclude = null } = {}) {
  const cfg = settings(config);
  return Object.keys(providers).filter((k) => !k.startsWith("_")).map((p) => {
    const why = [];
    if (providers[p].enabled === false) why.push("disabled in providers.json");
    if (!role.providers[p]) why.push(`not allowed for the ${role.id} role`);
    else if (!(role.providers[p].suitability > 0)) why.push("suitability 0");
    const caps = capabilities(providers, p, access);
    for (const need of role.requires) if (!caps.includes(need)) why.push(`cannot ${need} with ${access} access`);
    const u = usageView(usage[p], now, cfg);
    for (const [k, w] of [["short", u.short], ["weekly", u.weekly]]) {
      if (w && !u.stale && !w.reset && w.pct >= cfg.exhaustedAt[k]) why.push(`${w.label} limit exhausted (${w.pct}%, fresh reading)`);
    }
    if (exclude && exclude.provider === p) why.push(exclude.reason);
    return { provider: p, eligible: why.length === 0, why, usage: u };
  });
}

function score(role, c, now, cfg) {
  const W = cfg.weights, notes = [];
  const suit = (role.providers[c.provider]?.suitability ?? 0) / 3;
  const pressure = (w, kind) => {
    if (!w) return 0;
    if (w.reset) { notes.push(`${w.label} reset since the reading`); return 0; }
    const hi = (w.high ?? w.low) / 100;
    let p = hi * hi;
    const mins = w.resets ? (w.resets - now) / 60000 : null;
    if (mins != null && mins >= 0 && mins <= cfg.resetSoonMinutes) { p *= 0.3; notes.push(`${w.label} resets in ${Math.round(mins)} min`); }
    if ((w.high ?? w.low) >= cfg.nearLimit[kind]) notes.push(`${w.label} near its limit (${fmtPct(w)})`);
    else notes.push(`${w.label} ${fmtPct(w)}`);
    return p;
  };
  const u = c.usage;
  let uncertainty = 0;
  if (!u.known) { uncertainty = 0.3; notes.push("no usage data"); }
  else {
    if (u.stale) notes.push(`reading ${Math.round(u.age / 60000)} min old: uncertain`);
    for (const w of [u.short, u.weekly]) if (w?.uncertain) uncertainty = Math.max(uncertainty, w.high == null ? 0.2 : (w.high - w.low) / 100);
  }
  const s = W.suitability * suit - W.short * pressure(u.short, "short") - W.weekly * pressure(u.weekly, "weekly") - W.uncertainty * uncertainty;
  const near = (w, k) => Boolean(w && !w.reset && (w.high ?? w.low) >= cfg.nearLimit[k]);
  return { score: s, notes, near: near(u.short, "short") || near(u.weekly, "weekly") };
}

// route(): { provider, model, policy, reasons[], candidates[] }
//   implementer: the provider that wrote the code under review (for Independent); "mixed" if both
//   current / currentModel: provider and model already serving this role in the task (continuity)
export function route({ role, providers, usage = {}, access = role.access, policy = role.policy, override = null, implementer = null, current = null, currentModel = null, config = {}, now = Date.now() }) {
  const cfg = settings(config);
  policy = POLICIES.includes(policy) ? policy : "Manual";
  const reasons = [];
  let exclude = null;
  if (policy === "Independent") {
    if (!implementer) reasons.push("implementer unknown: independence not checked");
    else if (implementer === "mixed") reasons.push("the implementation used both providers: no provider is independent");
    else {
      const others = eligibility(role, providers, access, { usage, now, config: cfg }).filter((e) => e.eligible && e.provider !== implementer);
      if (others.length) exclude = { provider: implementer, reason: `implemented with ${providers[implementer]?.name ?? implementer}: not independent` };
      else reasons.push(`only ${implementer} is eligible: this review is NOT independent of the implementation`);
    }
  }
  const candidates = eligibility(role, providers, access, { usage, now, config: cfg, exclude }).map((c) => (c.eligible ? { ...c, ...score(role, c, now, cfg) } : { ...c, score: null, notes: [] }));
  const ok = candidates.filter((c) => c.eligible);
  const by = (p) => candidates.find((c) => c.provider === p);
  const model = (p) => (p && p === current && currentModel ? currentModel : role.providers[p]?.model ?? null);
  const done = (p, why) => { if (why) reasons.push(why); return { provider: p, model: model(p), policy, reasons, candidates }; };
  if (!ok.length) return { provider: null, model: null, policy, reasons: [...reasons, "no eligible provider: " + candidates.map((c) => `${c.provider}: ${c.why.join(", ")}`).join("; ")], candidates };
  if (override) {
    const c = by(override);
    if (!c?.eligible) return { provider: null, model: null, policy, reasons: [`${override} is not eligible: ${c?.why.join(", ") ?? "unknown provider"}`], candidates };
    return done(override, `chosen by hand: ${providers[override].name}`);
  }
  // Continuity: an agent that already serves this role in the task keeps its provider and model
  // unless it can't continue or is near a limit.
  if (current) {
    const c = by(current);
    if (c?.eligible && !c.near) return done(current, `keeps ${providers[current].name}${currentModel ? ` (${currentModel})` : ""}: continuity`);
    reasons.push(c?.eligible ? `${current} is near a limit: moving` : `${current} can't continue: ${c?.why.join(", ") ?? "unknown"}`);
  }
  const best = [...ok].sort((a, b) => b.score - a.score || (a.provider === role.preferred ? -1 : 1))[0];
  if (policy === "Manual") {
    const p = by(role.preferred)?.eligible ? role.preferred : ok[0].provider;
    return done(p, `Manual: no automatic choice; the role's default (${providers[p].name}). Change it if you like`);
  }
  if (policy === "Preferred") {
    const pref = by(role.preferred);
    if (pref?.eligible && !pref.near) return done(role.preferred, `Preferred: ${providers[role.preferred].name} is the role's provider and isn't near a limit`);
    const alt = ok.filter((c) => c.provider !== role.preferred && !c.near).sort((a, b) => b.score - a.score)[0];
    if (alt) return done(alt.provider, `Preferred ${role.preferred} ${pref?.eligible ? "is near a limit" : `isn't eligible (${pref?.why.join(", ")})`}: using ${providers[alt.provider].name}`);
    return done(pref?.eligible ? role.preferred : best.provider, "every eligible provider is near a limit: keeping the role's choice");
  }
  return done(best.provider, `${policy}: highest score among eligible providers (${ok.map((c) => `${c.provider} ${c.score.toFixed(2)}`).join(", ")})`);
}
