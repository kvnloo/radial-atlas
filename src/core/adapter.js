// The adapter contract: one data set plugs into the atlas as config + items. Pure (node-tested).
//
// items: [{ id, name, sub?, path: [[id, name], [id, name], [id, name]], m?: {key: number|null}, t?: ISO date,
//           links?: [{label, url}], actions?: [], src?: source id, ...anything the adapter's card reads }]
//   path = ring 1 (hue) -> ring 2 (tint) -> ring 3 (the wedge the dot sits in); the dot is ring 4.
// adapter: {
//   title, levels: [4 names], groups: [{id, name, color (day), night, ask}]  ring-1 palette of the default lens
//   lenses: [{ id: "path", name }                                          the item's own taxonomy (default)
//            | { id, name, legend, groups: [{id, name, color, night, ask}], of: (t) => gid | null }   regroup
//            | { id, name, legend, key, bands: [names low -> high], stops: [[r,g,b]...], color?: true }] band a metric
//   radius?: (t) => number | null       leaf order in a wedge: low inside, high outside (null: innermost)
//   tints?: {ring2Id: [dh, dl]}          optional fixed ring-2 tints; otherwise spread evenly per group
// }
import { lens as mkLens, bandLens, percentiles } from "./measure.js";
import { ramp, quant } from "./color.js";

const isColor = (c) => typeof c === "string" && /^(#[0-9a-f]{6}|rgb\(|hsl\()/i.test(c);

export function validateAdapter(A) {
  const err = [];
  if (!A || typeof A !== "object") return ["adapter is not an object"];
  if (!A.title) err.push("title is required");
  if (!Array.isArray(A.levels) || A.levels.length !== 4) err.push("levels must name the 4 rings (group, sub-group, wedge, item)");
  if (!Array.isArray(A.groups) || !A.groups.length) err.push("groups (ring-1 palette) must be a non-empty list");
  const gids = new Set();
  for (const G of A.groups ?? []) {
    if (!G?.id || !G?.name) err.push(`group ${JSON.stringify(G?.id)} needs id and name`);
    if (!isColor(G?.color) || !isColor(G?.night)) err.push(`group ${G?.id} needs day (color) and night colours`);
    if (gids.has(G?.id)) err.push(`group id ${G.id} is repeated`); gids.add(G?.id);
  }
  const lids = new Set();
  for (const L of A.lenses ?? []) {
    if (!L?.id || !L?.name) { err.push("every lens needs id and name"); continue; }
    if (lids.has(L.id)) err.push(`lens id ${L.id} is repeated`); lids.add(L.id);
    if (L.id === "path") continue;
    if (L.groups) { if (typeof L.of !== "function") err.push(`lens ${L.id}: groups need of(item)`); for (const G of L.groups) if (!G?.id || !isColor(G?.night)) err.push(`lens ${L.id}: group ${G?.id} needs id and a night colour`); }
    else if (L.key) { if (!Array.isArray(L.bands) || L.bands.length < 2) err.push(`lens ${L.id}: bands needs 2+ names`); if (!Array.isArray(L.stops) || L.stops.length < 2) err.push(`lens ${L.id}: stops needs 2+ colours`); }
    else err.push(`lens ${L.id}: needs groups+of or key+bands+stops`);
  }
  if (A.lenses?.length && A.lenses[0].id !== "path") err.push('the first lens must be { id: "path" } (the default taxonomy)');
  return err;
}

export function validateItems(items, A) {
  const err = [], ids = new Set(), gids = new Set((A.groups ?? []).map((G) => G.id));
  if (!Array.isArray(items)) return ["items must be a list"];
  items.forEach((t, i) => {
    const at = `item ${i} (${t?.id ?? "?"})`;
    if (typeof t?.id !== "string" || !t.id) { err.push(`${at}: id must be a non-empty string`); return; }
    if (ids.has(t.id)) err.push(`${at}: id is repeated`); ids.add(t.id);
    if (!t.name) err.push(`${at}: name is required`);
    if (!Array.isArray(t.path) || t.path.length !== 3 || t.path.some((p) => !Array.isArray(p) || !p[0] || !p[1])) err.push(`${at}: path must be 3 [id, name] pairs`);
    else if (!gids.has(t.path[0][0])) err.push(`${at}: ring-1 group ${t.path[0][0]} is not in adapter.groups`);
    for (const [k, v] of Object.entries(t.m ?? {})) if (v != null && !Number.isFinite(+v)) err.push(`${at}: m.${k} is not a number`);
  });
  return err;
}

// Keys any lens or meter measures: these get percentiles (t.p) once the items load.
export const measuredKeys = (A) => [...new Set([...(A.lenses ?? []).filter((L) => L.key).map((L) => L.key), ...(A.meters ?? []).map((M) => M.key)])];
export function measure(items, A) { return percentiles(items, measuredKeys(A)); }

// Ring-2 tints, spread evenly over each group's sub-groups (same rule everywhere: first = warmer and lighter).
export function tintTable(items, A) {
  const fixed = A.tints ?? {}, by = new Map();
  for (const t of items) { const g = t.path[0][0], s = t.path[1][0]; if (!by.has(g)) by.set(g, new Set()); by.get(g).add(s); }
  const out = {};
  for (const [g, set] of by) {
    const subs = [...set].sort(), n = subs.length;
    subs.forEach((s, i) => { const k = n > 1 ? i / (n - 1) : 0.5; out[g + "|" + s] = fixed[s] ?? [Math.round(-16 + 32 * k), Math.round(10 - 20 * k)]; });
  }
  return out;
}

// One organisation of the atlas: { id, groups, byId, of(t), path(t), color?(t) } for radialLayout's pathOf.
// The default lens keeps the item's taxonomy; any other lens becomes ring 1 with the item's own rings 1-2 inside.
export function organise(A, lensId, items) {
  const L = (A.lenses ?? [{ id: "path", name: A.levels?.[0] ?? "Group" }]).find((x) => x.id === lensId) ?? { id: "path" };
  const tints = tintTable(items, A), gIx = Object.fromEntries(A.groups.map((G, i) => [G.id, i])), n = A.groups.length;
  const light = (i) => Math.round(12 - (26 * (i ?? 0)) / Math.max(1, n - 1)); // ring-2 tint under a lens: group index -> lightness
  const rank2 = (t) => t.path[1][2] ?? 0, rank3 = (t) => t.path[2][2] ?? 0;
  if (L.id === "path") {
    const byId = Object.fromEntries(A.groups.map((G, i) => [G.id, { ...G, i }]));
    return {
      id: "path", lens: L, groups: A.groups.map((G, i) => ({ ...G, i })), byId,
      of: (t) => t.path[0][0],
      path: (t) => [[t.path[0][0], byId[t.path[0][0]]?.name ?? t.path[0][1], gIx[t.path[0][0]] ?? 99], [t.path[1][0], t.path[1][1], rank2(t), tints[t.path[0][0] + "|" + t.path[1][0]]], [t.path[2][0], t.path[2][1], rank3(t)]],
      color: null,
    };
  }
  const inner = (t) => [[t.path[0][0], A.groups[gIx[t.path[0][0]]]?.name ?? t.path[0][1], gIx[t.path[0][0]] ?? 99, [0, light(gIx[t.path[0][0]])]], [t.path[1][0], t.path[1][1], rank2(t)]];
  let o;
  if (L.groups) o = mkLens(L.groups, (t) => L.of(t) ?? null, inner);
  else {
    o = bandLens(L.key, L.bands, L.stops, inner);
    o.groups.forEach((G, i) => { if (L.asks?.[i]) G.ask = L.asks[i]; }); for (const G of o.groups) if (L.asks) o.byId[G.id].ask = G.ask;
  }
  if (L.none) { o.groups = o.groups.map((G) => (G.id === "none" ? { ...G, name: L.none, ask: L.noneAsk ?? G.ask } : G)); o.byId.none.name = L.none; if (L.noneAsk) o.byId.none.ask = L.noneAsk; } // e.g. "Unscored"
  const color = L.key && L.color ? (t) => (t.p?.[L.key] == null ? null : ramp(L.stops, quant(t.p[L.key]))) : null;
  return { id: L.id, lens: L, groups: o.groups, byId: o.byId, of: o.of, path: o.path, color };
}

// A lens's colour key in ring order (night tones): labels that name a lens wear these.
export function lensStops(A, lensId) {
  const L = (A.lenses ?? []).find((x) => x.id === lensId);
  if (!L || L.id === "path") return A.groups.map((G) => G.night);
  if (L.groups) return L.groups.map((G) => G.night);
  return L.stops.map((s) => `rgb(${s})`);
}

// Leaf order inside a wedge from adapter.radius: low inside, high outside, unmeasured innermost, then by name.
export const leafOrder = (A) => {
  const r = A.radius ?? (() => null);
  return (a, b) => { const x = r(a), y = r(b); return (x == null ? -1 : 0) - (y == null ? -1 : 0) || (x ?? 0) - (y ?? 0) || String(a.name).localeCompare(String(b.name)); };
};
