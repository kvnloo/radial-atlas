// Portfolio: every item as a table row with adapter-declared columns, sorted, grouped by the active lens's ring-1
// group. Pure (node-tested); app.js renders it with the same filtered hits as the map (chips, pins, search, lens).
//
// adapter.portfolio = { columns: [{ id, name, value(t) -> string | number | null, sort?(t) -> comparable,
//                       num?: true, mono?: true, wide?: true }], sort?: { col, dir: "asc" | "desc" } }
// The first column is the item's name (the row's link). Empty values sort last in both directions.

const empty = (v) => v == null || v === "" || (typeof v === "number" && !Number.isFinite(v));
export const cellValue = (col, t) => { try { const v = col.value ? col.value(t) : t[col.id]; return empty(v) ? null : v; } catch { return null; } };
const sortValue = (col, t) => { try { const v = col.sort ? col.sort(t) : cellValue(col, t); return empty(v) ? null : v; } catch { return null; } };

// Natural compare: numbers as numbers, ISO dates and text case-insensitively with digits in order.
const coll = typeof Intl !== "undefined" ? new Intl.Collator("en", { numeric: true, sensitivity: "base" }) : null;
export function compare(a, b) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = String(a), y = String(b);
  return coll ? coll.compare(x, y) : x < y ? -1 : x > y ? 1 : 0;
}

// Stable sort by one column; ties keep input order (the map's order), nulls last either way.
export function sortItems(items, col, dir = "asc") {
  if (!col) return [...items];
  const k = dir === "desc" ? -1 : 1;
  return items.map((t, i) => [t, sortValue(col, t), i]).sort((A, B) => {
    const a = A[1], b = B[1];
    if (a === null && b === null) return A[2] - B[2];
    if (a === null) return 1; if (b === null) return -1;
    return compare(a, b) * k || A[2] - B[2];
  }).map((x) => x[0]);
}

// Groups in the order given (ring-1 order), each with its sorted rows and a count. Unknown groups go last.
export function groupItems(items, groupOf, order = []) {
  const by = new Map();
  for (const t of items) { const g = groupOf(t) ?? "_"; if (!by.has(g)) by.set(g, []); by.get(g).push(t); }
  const rank = new Map(order.map((g, i) => [g, i]));
  return [...by.entries()].sort((a, b) => (rank.get(a[0]) ?? 1e9) - (rank.get(b[0]) ?? 1e9)).map(([id, rows]) => ({ id, rows, n: rows.length }));
}

// Next sort state after tapping a column header: same column flips, a new one starts at its natural direction.
export function nextSort(cur, col) {
  if (cur?.col === col.id) return { col: col.id, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { col: col.id, dir: col.num ? "desc" : "asc" };
}

// The whole table model: { columns, sort, groups: [{ id, n, rows: [{ id, cells: [text] }] }], total }.
export function portfolioModel(items, { columns, sort, groupOf, order, fmt = (v) => (v == null ? "" : String(v)) }) {
  const col = columns.find((c) => c.id === sort?.col) ?? null, sorted = sortItems(items, col, sort?.dir);
  const groups = groupItems(sorted, groupOf, order).map((g) => ({ ...g, rows: g.rows.map((t) => ({ id: t.id, t, cells: columns.map((c) => fmt(cellValue(c, t), c, t)) })) }));
  return { columns, sort: col ? { col: col.id, dir: sort.dir === "desc" ? "desc" : "asc" } : null, groups, total: items.length };
}
