// Browse like any library app: lists by a field (Sound Atlas: artists, albums, genres; a company atlas: cities,
// sectors, stages) and what you opened lately. Built from whatever the search and filters keep. Pure.
//
// modes: [{ id, name, key(item) -> string | string[] | null, label?(key, items) -> string }]
// A page is "<mode>:<key>"; its items are its play order.
export const keyOf = (s) => String(s ?? "").trim().toLowerCase().replace(/^the\s+/, "");
const byName = (a, b) => keyOf(a.name).localeCompare(keyOf(b.name));

export function groupsBy(items, mode) {
  const m = new Map();
  for (const t of items) {
    const ks = [mode.key(t)].flat().filter((x) => x != null && x !== "");
    for (const name of ks) { const k = keyOf(name); const e = m.get(k) ?? { key: k, name: String(name), items: [] }; e.items.push(t); m.set(k, e); }
  }
  return [...m.values()].map((e) => ({ ...e, name: mode.label ? mode.label(e.name, e.items) : e.name })).sort((a, b) => b.items.length - a.items.length || byName(a, b));
}

export function detail(open, items, modes) {
  if (!open) return null;
  const i = open.indexOf(":"), id = open.slice(0, i), k = open.slice(i + 1), mode = modes.find((M) => M.id === id);
  if (!mode) return null;
  const e = groupsBy(items, mode).find((x) => x.key === k);
  return e ? { kind: id, mode, name: e.name, key: e.key, items: e.items } : null;
}

// Recently opened: newest first, no repeats, kept on this device.
export function remember(list, id, max = 60) { return [id, ...list.filter((x) => x !== id)].slice(0, max); }

export function shuffled(ids, rand = Math.random) { const a = [...ids]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
