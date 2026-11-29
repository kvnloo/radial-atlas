// Measurements as catalogue percentiles ("bright" only means something next to everything else), and
// lenses that RE-SORT the atlas by a measurement: the lens bands become ring 1, the item's own
// taxonomy nests inside, unmeasured items get their own neutral group. From the source app.
import { ramp } from "./color.js";

// items[i].m = raw metrics {key: number}. Writes items[i].p = {key: 0..1 rank} and returns pct(key, v).
export function percentiles(items, keys) {
  const sorted = {};
  for (const k of keys) sorted[k] = items.map((t) => t.m?.[k]).filter((v) => v != null && Number.isFinite(+v)).map(Number).sort((a, b) => a - b);
  const pct = (k, v) => {
    const a = sorted[k]; if (!a?.length || v == null) return null;
    let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; a[m] < v ? (lo = m + 1) : (hi = m); }
    return lo / a.length;
  };
  for (const t of items) { t.p = {}; for (const k of keys) { const v = t.m?.[k]; if (v != null) t.p[k] = pct(k, +v); } }
  return pct;
}

export const UNMEASURED = Object.freeze({ id: "none", name: "Unmeasured", color: "#8a857a", night: "#8f8a80", ask: "no measurement" });

// A lens = { groups, byId, of(item) -> group id, path(item) -> layout path }.
//   groups: [{id, name, color, night, ask}] in ring order; top(item) -> group id or null (unmeasured);
//   inner(item) -> the two inner rings ([[id,name,rank,tint?],[id,name,rank]]) under the lens group.
export function lens(groups, top, inner) {
  const all = [...groups, UNMEASURED], byId = Object.fromEntries(all.map((G, i) => [G.id, { ...G, i }]));
  const of = (t) => top(t) ?? "none";
  const path = (t) => { const G = byId[of(t)]; return [[G.id, G.name, G.i], ...inner(t)]; };
  return { groups: all, byId, of, path };
}

// Quantile bands over a percentile: names low -> high, coloured from a ramp.
export function bandLens(key, names, stops, inner) {
  const n = names.length;
  const groups = names.map((name, i) => {
    const c = ramp(stops, (i + 0.5) / n);
    return { id: name.toLowerCase(), name, color: c, night: c, ask: `${Math.round((i * 100) / n)}–${Math.round(((i + 1) * 100) / n)}th pct` };
  });
  return lens(groups, (t) => (t.p?.[key] == null ? null : groups[Math.min(n - 1, Math.floor(t.p[key] * n))].id), inner);
}
