// "More like this" with a stated reason per pick, and "tune": drag meters, get the item that measures
// like that. Each data set supplies its own list of scorers.
//
// scorer = { id, w, score(a, b) -> 0..1 | null, rescale?, why?(a, b, s) -> string | null }
//   null scores drop out and the remaining weights renormalise (an unmeasured pair still ranks).
//   rescale: stretch this scorer's values across the pool (median -> 0, max -> 1). Embedding cosines
//   bunch in a narrow band; without this they swamp or vanish in the blend.
//   why: a short reason, shown when this scorer is strong for the pair (s >= whyAt, default 0.6).
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function neighbours(seed, pool, scorers, { k = 8, whyAt = 0.6, fallback = "close overall" } = {}) {
  const rows = [];
  for (const u of pool) {
    if (u === seed || u.id === seed.id) continue;
    rows.push({ t: u, s: scorers.map((sc) => sc.score(seed, u)) });
  }
  scorers.forEach((sc, j) => {
    if (!sc.rescale) return;
    const vs = rows.map((r) => r.s[j]).filter((x) => x != null).sort((a, b) => a - b);
    const lo = vs[Math.floor(vs.length * 0.5)] ?? 0, hi = vs[vs.length - 1] ?? 1;
    for (const r of rows) if (r.s[j] != null) r.s[j] = clamp((r.s[j] - lo) / Math.max(1e-6, hi - lo), 0, 1);
  });
  for (const r of rows) {
    let s = 0, w = 0;
    scorers.forEach((sc, j) => { if (r.s[j] != null) { s += sc.w * r.s[j]; w += sc.w; } });
    r.score = w ? s / w : 0;
  }
  rows.sort((a, b) => b.score - a.score);
  return rows.slice(0, k).map((r) => {
    const why = scorers.map((sc, j) => (sc.why && r.s[j] != null && r.s[j] >= whyAt ? sc.why(seed, r.t, r.s[j]) : null)).filter(Boolean);
    return { t: r.t, score: r.score, parts: Object.fromEntries(scorers.map((sc, j) => [sc.id, r.s[j]])), why: why.length ? why.slice(0, 3).join(" · ") : fallback };
  });
}

// target = {meter: percentile 0..1}. Meters moved off the seed weigh 3x, so "this, but older" keeps
// the rest of the seed's character. Items carry percentiles in `p` (measure.js percentiles()).
// words = {meter: [lowWord, highWord]} names why a pick fits ("stalled · big").
export function tuneMatch(seed, target, pool, { k = 6, withSeed = false, words = {}, tiebreak = null } = {}) {
  const keys = Object.keys(target).filter((m) => seed.p?.[m] != null);
  const moved = new Set(keys.filter((m) => Math.abs(target[m] - seed.p[m]) > 0.02));
  const rows = [];
  for (const u of pool) {
    if ((u === seed && !withSeed) || !u.p) continue;
    let s = 0, w = 0;
    for (const m of keys) { if (u.p[m] == null) continue; const wt = moved.has(m) ? 3 : 1, d = Math.abs(u.p[m] - target[m]); s += wt * (1 - d) ** 2; w += wt; }
    if (w) rows.push({ t: u, fit: s / w, tb: tiebreak ? tiebreak(seed, u) ?? 0 : 0 });
  }
  for (const r of rows) r.score = tiebreak ? 0.85 * r.fit + 0.15 * r.tb : r.fit;
  rows.sort((a, b) => b.score - a.score);
  return rows.slice(0, k).map((r) => {
    const near = [...moved].filter((m) => Math.abs(r.t.p[m] - target[m]) < 0.12).map((m) => { const [lo, hi] = words[m] ?? [`less ${m}`, `more ${m}`]; return r.t.p[m] > seed.p[m] ? hi : lo; });
    return { ...r, why: near.length ? near.slice(0, 3).join(" · ") : r.fit > 0.9 ? "close on every meter" : "nearest overall" };
  });
}
