// Usage readings from the providers' own local records, normalised to
// { at, windows: [{ label, minutes, pct, resets }] } (times in ms).

const label = (min) => (min === 300 ? "5h" : min === 10080 ? "7d" : min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`);

// ~/.claude.json: Claude Code's cached /usage answer.
export function parseClaude(text) {
  const u = JSON.parse(text).cachedUsageUtilization;
  if (!u?.utilization) return null;
  const w = (k, minutes, lbl) => u.utilization[k] ? { label: lbl, minutes, pct: Number(u.utilization[k].utilization), resets: Date.parse(u.utilization[k].resets_at) } : null;
  const windows = [w("five_hour", 300, "5h"), w("seven_day", 10080, "7d"), w("seven_day_opus", 10080, "7d Opus"), w("seven_day_sonnet", 10080, "7d Sonnet")].filter(Boolean);
  return windows.length ? { at: u.fetchedAtMs, windows } : null;
}

// One line of a Codex session rollout carrying payload.rate_limits.
export function parseCodexLine(line) {
  const ev = JSON.parse(line);
  const rl = ev.payload?.rate_limits;
  if (!rl) return null;
  const w = (x) => (x ? { label: label(x.window_minutes), minutes: x.window_minutes, pct: Number(x.used_percent), resets: x.resets_at * 1000 } : null);
  const windows = [w(rl.primary), w(rl.secondary)].filter(Boolean);
  return windows.length ? { at: Date.parse(ev.timestamp), windows } : null;
}

// How sure a reading is, now. A window that reset after the reading restarts near 0 (but unknown);
// a stale reading may have grown since: the pessimistic bound adds up to the window's own pace.
export function assess(reading, now = Date.now(), { staleMs = 30 * 60000 } = {}) {
  if (!reading?.windows?.length) return null;
  const age = Math.max(0, now - reading.at);
  const stale = age > staleMs;
  const windows = reading.windows.map((w) => {
    const reset = Boolean(w.resets && w.resets < now);
    // Upper bound on growth since the reading: using the whole window in its own length.
    const growth = stale && !reset ? Math.min(100, (age / (w.minutes * 60000)) * 100) : 0;
    const low = reset ? 0 : w.pct;
    const high = reset ? (stale ? null : 0) : Math.min(100, w.pct + growth);
    return { ...w, reset, low, high, uncertain: stale || reset };
  });
  return { at: reading.at, age, stale, windows };
}
