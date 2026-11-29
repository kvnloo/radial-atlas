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

export function radialLayout(items, { pathOf, leafOrder = defaultOrder, title = "Atlas", ...o } = {}) {
  const { rows: ROWS, spacing: SPACING, gapTop, gapMid, minR, share, squeeze } = { ...LAYOUT, ...o };
  if (!["count", "sqrt", "equal"].includes(share)) throw new Error(`layout.share must be count, sqrt or equal, not ${share}`);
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
  return { root, byId, leaves, wedges, R4, radii, step, share, outer: R4 + 14 + ROWS * SPACING };
}

// Every node under `id` (inclusive), e.g. to light a whole group.
export function subtree(g, id) {
  const out = [], walk = (n) => { out.push(n); n.children.forEach(walk); };
  const n = g.byId.get(id); if (n) walk(n);
  return out;
}

// The path from a node back to the hub: leaf -> wedge -> sub-group -> group -> root.
export function lineage(n) { const out = []; for (; n; n = n.parent) out.push(n); return out; }
