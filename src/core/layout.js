// Radial atlas layout.
// Any item becomes a leaf on the outer band of its ring-3 group's wedge; rings 1-3 come from `pathOf`.
//
//   pathOf(item) -> [[id, name, rank, tint?], [id, name, rank, tint?], [id, name, rank]]
//     ring 1 (hue), ring 2 (sub-group, carries the tint), ring 3 (the wedge the leaves sit in).
//     Groups are ordered by rank, then id, at each ring.
//   leafOrder(a, b) orders leaves inside a wedge (inner rows first); default: item.sort, then name.
//
// Node ids use a stable scheme ("f:<top>", "a:<top>:<mid>", "s:<top>:<mid>:<leafGroup>") so
// subtree lookups and saved links survive the port. Leaves keep their item id, so re-laying the same
// items under another lens lets every dot morph to its new wedge.
//
// share: how ring-1 groups split the circle.
//   "count" (default, Sound Atlas): by the slots their items fill, so one big group can take half the ring.
//   "sqrt": by the square root of that, so small groups get room for their labels and big ones still read as big.
//   "equal": the same angle each.
// A group squeezed below the natural dot spacing pushes the ring out (never closer than `squeeze` x spacing).
const TAU = Math.PI * 2;
export const LAYOUT = Object.freeze({ rows: 7, spacing: 15, gapTop: 5, gapMid: 1.4, minR: 240, share: "count", squeeze: 0.62 });

const nameOf = (t) => t.name ?? t.title ?? t.id;
const byRank = (x, y) => (x[2] ?? 0) - (y[2] ?? 0) || String(x[0]).localeCompare(String(y[0]));
const defaultOrder = (a, b) => (a.sort ?? 999) - (b.sort ?? 999) || String(nameOf(a)).localeCompare(String(nameOf(b)));

// Shared hierarchy builder so radialLayout, treeLayout and wallLayout produce identical node ids
// ("f:<top>", "a:<top>:<mid>", "s:<top>:<mid>:<group>", leaf <item.id>) and morph smoothly between layouts.
function buildHierarchy(items, { pathOf, leafOrder = defaultOrder, title = "Atlas" } = {}) {
  const root = { id: "root", level: 0, name: title, children: [], a: 0, x: 0, y: 0 };
  const byId = new Map([["root", root]]);
  const node = (id, level, name, parent, extra) => {
    let n = byId.get(id);
    if (!n) { n = { id, level, name, parent, children: [], ...extra }; byId.set(id, n); parent.children.push(n); }
    return n;
  };
  const groups = new Map();
  for (const t of items) {
    const p = pathOf(t), k = p.map((s) => s[0]).join("|");
    if (!groups.has(k)) groups.set(k, { p, list: [] });
    groups.get(k).list.push(t);
  }
  const ordered = [...groups.values()].sort((x, y) => byRank(x.p[0], y.p[0]) || byRank(x.p[1], y.p[1]) || byRank(x.p[2], y.p[2]));
  const wedges = [];
  for (const { p: [a, b, c], list } of ordered) {
    const top = a[0], tint = b[3];
    const fn = node("f:" + top, 1, a[1], root, { top });
    const fa = node(`a:${top}:${b[0]}`, 2, b[1], fn, { top, mid: b[0], tint });
    const st = node(`s:${top}:${b[0]}:${c[0]}`, 3, c[1], fa, { top, mid: b[0], group: c[0], tint });
    list.sort(leafOrder);
    st.items = list; wedges.push(st);
  }
  return { root, byId, wedges };
}

// Relax 1D centres apart so neighbours keep at least `gap` separation while staying close to their targets.
function spread1D(xs, gap) {
  const n = xs.length; if (n <= 1) return xs.slice();
  const out = xs.slice();
  for (let pass = 0; pass < 8; pass++) {
    for (let i = 1; i < n; i++) if (out[i] - out[i - 1] < gap) { const m = (out[i] + out[i - 1]) / 2; out[i - 1] = m - gap / 2; out[i] = m + gap / 2; }
  }
  const mean0 = xs.reduce((a, b) => a + b, 0) / n, mean1 = out.reduce((a, b) => a + b, 0) / n;
  return out.map((v) => v + (mean0 - mean1));
}

export function radialLayout(items, { pathOf, leafOrder = defaultOrder, title = "Atlas", ...o } = {}) {
  const { rows: ROWS, spacing: SPACING, gapTop, gapMid, minR, share, squeeze } = { ...LAYOUT, ...o };
  if (!["count", "sqrt", "equal"].includes(share)) throw new Error(`layout.share must be count, sqrt or equal, not ${share}`);
  const { root, byId, wedges } = buildHierarchy(items, { pathOf, leafOrder, title });
  // slots per ring-1 group (its leading gap included), then each group's angle and its own angular step
  const per = new Map(); let last = null;
  for (const st of wedges) { st.cols = Math.max(1, Math.ceil(st.items.length / ROWS)); per.set(st.top, (per.get(st.top) ?? 0) + st.cols + (st.top !== last ? gapTop : gapMid)); last = st.top; }
  const slots = [...per.values()].reduce((a, b) => a + b, 0);
  const weight = (n) => (share === "equal" ? 1 : share === "sqrt" ? Math.sqrt(n) : n), W = [...per.values()].reduce((a, n) => a + weight(n), 0) || 1;
  const stepOf = new Map([...per].map(([k, n]) => [k, (TAU * weight(n)) / W / n]));
  const step = TAU / Math.max(slots, 1), tight = Math.min(step, ...stepOf.values());
  const R4 = Math.max(minR, (slots * SPACING) / TAU, (SPACING * squeeze) / (tight || step));
  const radii = [0, R4 * 0.3, R4 * 0.55, R4 * 0.8, R4];
  const leaves = [];
  let at = -Math.PI / 2; last = null;
  for (const st of wedges) {
    const sp = stepOf.get(st.top) ?? step;
    at += (st.top !== last ? gapTop : gapMid) * sp; last = st.top;
    st.step = sp; st.a0 = at; st.a1 = st.a0 + (st.cols - 1) * sp;
    st.items.forEach((t, k) => {
      const row = Math.floor(k / st.cols), col = k % st.cols, a = st.a0 + col * sp, r = R4 + 14 + row * SPACING * 0.92;
      const leaf = { id: t.id, level: 4, name: nameOf(t), t, parent: st, children: [], top: st.top, tint: st.tint, a, r, x: Math.cos(a) * r, y: Math.sin(a) * r };
      byId.set(t.id, leaf); st.children.push(leaf); leaves.push(leaf);
    });
    st.rm = R4 + 14 + (Math.ceil(st.items.length / st.cols) - 1) * SPACING * 0.46; // middle row: tufts spread about it
    at += st.cols * sp;
  }
  const angle = (n) => (n.level === 4 ? n.a : n.level === 3 ? (n.a0 + n.a1) / 2 : (angle(n.children[0]) + angle(n.children[n.children.length - 1])) / 2);
  for (const n of byId.values()) if (n.level > 0 && n.level < 4) { n.a = angle(n); n.x = Math.cos(n.a) * radii[n.level]; n.y = Math.sin(n.a) * radii[n.level]; }
  const outer = R4 + 14 + ROWS * SPACING;
  return { mode: "radial", root, byId, leaves, wedges, R4, radii, step, share, outer, bounds: { x0: -outer, y0: -outer, x1: outer, y1: outer } };
}

// Top-down 4-tier hierarchical waterfall (01 Group -> 02 Sub-group -> 03 Wedge/Technique -> 04 Gallery Cards).
// Preserves all node ids so switching Radial <-> Tree morphs every card and node smoothly.
export function treeLayout(items, { pathOf, leafOrder = defaultOrder, title = "Atlas", cardW = 64, cardH = 80, cardGap = 12 } = {}) {
  const { root, byId, wedges } = buildHierarchy(items, { pathOf, leafOrder, title });
  const leaves = [];
  for (const st of wedges) {
    for (const t of st.items) {
      const leaf = { id: t.id, level: 4, name: nameOf(t), t, parent: st, children: [], top: st.top, tint: st.tint, a: Math.PI / 2, r: 0, x: 0, y: 0, cardW, cardH };
      byId.set(t.id, leaf); st.children.push(leaf); leaves.push(leaf);
    }
  }
  const N = leaves.length;
  const cols = Math.max(4, Math.min(18, Math.ceil(Math.sqrt(Math.max(1, N) * 2.1))));
  const rows = Math.max(1, Math.ceil(N / cols));
  const cellX = cardW + cardGap, cellY = cardH + cardGap;
  const wallW = Math.max(760, (Math.min(N, cols) - 1) * cellX + cardW);
  const staggerWedges = wedges.length > 12;
  const y1 = -300, y2 = -130, y3a = 55, y3b = staggerWedges ? 165 : 55, y4 = staggerWedges ? 330 : 225;
  root.x = 0; root.y = y1 - 120; root.a = -Math.PI / 2;

  // Place leaves column-major by wedge order so threads descend cleanly without excessive crossing.
  leaves.forEach((leaf, i) => {
    const col = Math.floor(i / rows), row = i % rows;
    const actualCols = Math.max(1, Math.ceil(N / rows));
    const spanW = (actualCols - 1) * cellX;
    leaf.x = -spanW / 2 + col * cellX;
    leaf.y = y4 + row * cellY + (col % 2 ? cellY * 0.14 : 0);
    leaf.r = Math.hypot(leaf.x, leaf.y); leaf.a = Math.atan2(leaf.y, leaf.x);
  });

  // Level 3: wedges along 1 or 2 clean horizontal rows above the cards.
  const wSpan = Math.max(wallW, wedges.length * (staggerWedges ? 64 : 112));
  const wTargets = wedges.map((st, i) => {
    const avg = st.children.length ? st.children.reduce((s, c) => s + c.x, 0) / st.children.length : 0;
    const even = wedges.length > 1 ? -wSpan / 2 + (i / (wedges.length - 1)) * wSpan : 0;
    return 0.45 * avg + 0.55 * even;
  });
  const wXs = spread1D(wTargets, staggerWedges ? 62 : 106);
  wedges.forEach((st, i) => {
    st.x = wXs[i]; st.y = staggerWedges && i % 2 ? y3b : y3a;
    st.a = Math.PI / 2; st.a0 = 0; st.a1 = 0; st.step = 0.05; st.rm = st.y;
  });

  // Level 2: sub-groups centred over their wedges, spread apart so chips never overlap.
  const doms = root.children.flatMap((op) => op.children);
  const dTargets = doms.map((d) => d.children.reduce((s, c) => s + c.x, 0) / Math.max(1, d.children.length));
  const dXs = spread1D(dTargets, 114);
  doms.forEach((d, i) => { d.x = dXs[i]; d.y = y2; d.a = Math.PI / 2; });

  // Level 1: top groups centred over their sub-groups.
  const ops = root.children;
  const oTargets = ops.map((op) => op.children.reduce((s, c) => s + c.x, 0) / Math.max(1, op.children.length));
  const oXs = spread1D(oTargets, Math.max(210, wSpan / Math.max(1, ops.length + 0.5)));
  ops.forEach((op, i) => { op.x = oXs[i]; op.y = y1; op.a = -Math.PI / 2; });

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1b = -Infinity;
  for (const n of byId.values()) {
    if (n.level === 0) continue;
    const hw = n.level === 4 ? cardW / 2 + 12 : 64, hh = n.level === 4 ? cardH / 2 + 16 : 44;
    x0 = Math.min(x0, n.x - hw); x1 = Math.max(x1, n.x + hw);
    y0 = Math.min(y0, n.y - hh); y1b = Math.max(y1b, n.y + hh);
  }
  if (!isFinite(x0)) { x0 = -400; x1 = 400; y0 = -300; y1b = 400; }
  const outer = Math.max(Math.abs(x0), Math.abs(x1), Math.abs(y0), Math.abs(y1b), 420);
  const bands = [{ level: 1, y: y1 }, { level: 2, y: y2 }, { level: 3, y: y3a }, { level: 4, y: y4 - cardH / 2 - 22 }];
  return { mode: "tree", root, byId, leaves, wedges, R4: outer * 0.72, radii: [0, 200, 400, 600, outer], step: 0.05, share: "count", outer, cardW, cardH, bands, bounds: { x0, y0, x1, y1: y1b } };
}

// Gallery Wall layout: dense visual cards in a responsive masonry grid with a vertical schematic taxonomy index
// along the left edge so selecting/hovering any card traces silk threads leftward to its mechanisms.
export function wallLayout(items, { pathOf, leafOrder = defaultOrder, title = "Atlas", cardW = 86, cardH = 108, cardGap = 16 } = {}) {
  const { root, byId, wedges } = buildHierarchy(items, { pathOf, leafOrder, title });
  const leaves = [];
  for (const st of wedges) {
    for (const t of st.items) {
      const leaf = { id: t.id, level: 4, name: nameOf(t), t, parent: st, children: [], top: st.top, tint: st.tint, a: 0, r: 0, x: 0, y: 0, cardW, cardH };
      byId.set(t.id, leaf); st.children.push(leaf); leaves.push(leaf);
    }
  }
  const N = leaves.length;
  const cols = Math.max(3, Math.min(12, Math.round(Math.sqrt(Math.max(1, N) * 1.45))));
  const rows = Math.max(1, Math.ceil(N / cols));
  const cellX = cardW + cardGap, cellY = cardH + cardGap;
  const gridW = (Math.min(Math.max(1, N), cols) - 1) * cellX;
  const gridH = (rows - 1) * cellY;
  leaves.forEach((leaf, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    leaf.x = -gridW / 2 + col * cellX + 120;
    leaf.y = -gridH / 2 + row * cellY + (col % 2 ? 18 : 0);
    leaf.r = Math.hypot(leaf.x, leaf.y); leaf.a = Math.atan2(leaf.y, leaf.x);
  });

  // Structural rail along the left margin of the gallery wall.
  const wallLeft = leaves.length ? Math.min(...leaves.map((l) => l.x)) - cardW / 2 : -300;
  const x3 = wallLeft - 115, x2 = wallLeft - 245, x1 = wallLeft - 385;
  const railH = Math.max(gridH, wedges.length * 42, 480);
  root.x = x1 - 110; root.y = 0; root.a = Math.PI;
  wedges.forEach((st, i) => {
    st.x = x3; st.y = wedges.length > 1 ? -railH / 2 + (i / (wedges.length - 1)) * railH : 0;
    st.a = Math.PI; st.a0 = 0; st.a1 = 0; st.step = 0.05; st.rm = st.y;
  });
  const doms = root.children.flatMap((op) => op.children);
  const dYs = spread1D(doms.map((d) => d.children.reduce((s, c) => s + c.y, 0) / Math.max(1, d.children.length)), 48);
  doms.forEach((d, i) => { d.x = x2; d.y = dYs[i]; d.a = Math.PI; });
  const ops = root.children;
  const oYs = spread1D(ops.map((op) => op.children.reduce((s, c) => s + c.y, 0) / Math.max(1, op.children.length)), 96);
  ops.forEach((op, i) => { op.x = x1; op.y = oYs[i]; op.a = Math.PI; });

  let x0 = Infinity, y0 = Infinity, x1b = -Infinity, y1b = -Infinity;
  for (const n of byId.values()) {
    if (n.level === 0) continue;
    const hw = n.level === 4 ? cardW / 2 + 12 : n.level === 1 ? 160 : 88, hh = n.level === 4 ? cardH / 2 + 16 : 36;
    x0 = Math.min(x0, n.x - hw); x1b = Math.max(x1b, n.x + hw);
    y0 = Math.min(y0, n.y - hh); y1b = Math.max(y1b, n.y + hh);
  }
  if (!isFinite(x0)) { x0 = -400; x1b = 400; y0 = -300; y1b = 300; }
  const outer = Math.max(Math.abs(x0), Math.abs(x1b), Math.abs(y0), Math.abs(y1b), 420);
  return { mode: "wall", root, byId, leaves, wedges, R4: outer * 0.72, radii: [0, 200, 400, 600, outer], step: 0.05, share: "count", outer, cardW, cardH, bounds: { x0, y0, x1: x1b, y1: y1b } };
}

export function atlasLayout(items, { mode = "radial", ...opts } = {}) {
  if (mode === "tree") return treeLayout(items, opts);
  if (mode === "wall") return wallLayout(items, opts);
  return radialLayout(items, opts);
}

// Every node under `id` (inclusive), e.g. to light a whole group.
export function subtree(g, id) {
  const out = [], walk = (n) => { out.push(n); n.children.forEach(walk); };
  const n = g.byId.get(id); if (n) walk(n);
  return out;
}

// The path from a node back to the hub: leaf -> wedge -> sub-group -> group -> root.
export function lineage(n) { const out = []; for (; n; n = n.parent) out.push(n); return out; }
