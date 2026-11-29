// Typed entity graph: the connections between items (repo -> product -> page/film -> the work and inspiration it
// came from). Pure, no DOM. Any data set plugs in as { nodes, edges } plus a table saying what each edge type means.
//
// nodes: [{ id, type, label, ...anything }]
// edges: [{ from, to, type, evidence? }]          evidence: a file, commit or message id that proves the edge
// kinds: { <edge type>: { role, reverse? } }
//   role "part":   `from` holds `to` (repo contains branch). reverse: true when `to` holds `from` (site for_business business).
//   role "source": `from` came from `to` (film descends_from film, site implements plugin, post inspired_by ref).
//   role "link":   an association with no direction (cites, mentions).
// Edge types missing from `kinds` count as "link".
//
// What the views ask for:
//   rollup(G, id)   everything inside id, then everything that work came from outside it ("open the repo,
//                   see every product inside it and trace each back to its inspiration").
//   lens(G, id)     what to show when one entity is opened: neighbours grouped by relation, 1-2 greyed
//                   second-hop neighbours per group, everything else hidden.
//   chains(G, id)   lineage paths to the roots (film -> earlier film -> launch film -> plugin).
//   route(G, a, b)  the shortest connection between two entities, any direction, with the edges' evidence.

const ROLE = new Set(["part", "source", "link"]);

export function entityGraph({ nodes = [], edges = [] } = {}, kinds = {}) {
  const byId = new Map(), out = new Map(), inn = new Map(), errors = [];
  for (const n of nodes) {
    if (!n?.id) { errors.push("node without id"); continue; }
    if (byId.has(n.id)) errors.push(`node ${n.id} is repeated`);
    byId.set(n.id, n); out.set(n.id, []); inn.set(n.id, []);
  }
  for (const [t, k] of Object.entries(kinds)) if (!ROLE.has(k?.role)) errors.push(`kind ${t}: role must be part, source or link`);
  const E = [];
  for (const e of edges) {
    if (!byId.has(e?.from) || !byId.has(e?.to)) { errors.push(`edge ${e?.from} -${e?.type}-> ${e?.to}: unknown end`); continue; }
    const k = kinds[e.type] ?? { role: "link" };
    // Normalise so a = holder / derived, b = part / source.
    const [a, b] = k.reverse ? [e.to, e.from] : [e.from, e.to];
    const r = { ...e, role: k.role, a, b };
    E.push(r); out.get(a).push(r); inn.get(b).push(r);
  }
  return { byId, edges: E, out, inn, errors, kinds };
}

const label = (G, id) => G.byId.get(id)?.label ?? id;

// Step along one role. dir "down": holder -> part / derived -> source. "up": the other way. "both".
function steps(G, id, role, dir) {
  const res = [];
  if (dir !== "up") for (const e of G.out.get(id) ?? []) if (!role || e.role === role) res.push([e.b, e, "down"]);
  if (dir !== "down") for (const e of G.inn.get(id) ?? []) if (!role || e.role === role) res.push([e.a, e, "up"]);
  return res;
}

// Breadth-first walk. Returns Map id -> { depth, via: edge, from: previous id }.
function walk(G, starts, role, dir, maxDepth = Infinity, keep = () => true) {
  const seen = new Map(starts.map((s) => [s, { depth: 0, via: null, from: null }]));
  let frontier = [...starts];
  for (let d = 1; frontier.length && d <= maxDepth; d++) {
    const next = [];
    for (const id of frontier) for (const [n, e] of steps(G, id, role, dir)) {
      if (seen.has(n) || !keep(G.byId.get(n), e)) continue;
      seen.set(n, { depth: d, via: e, from: id }); next.push(n);
    }
    frontier = next;
  }
  return seen;
}

const groupByType = (G, ids) => {
  const g = {};
  for (const id of ids) { const t = G.byId.get(id)?.type ?? "?"; (g[t] ??= []).push(id); }
  return g;
};

// Everything held by id (transitively, through "part" edges), then every source that work leans on outside
// it. Sources found through a part are attributed to that part, so a view can draw "keyes-fox site <- glide film".
export function rollup(G, id, { depth = Infinity, sourceDepth = Infinity } = {}) {
  if (!G.byId.has(id)) return null;
  const inside = walk(G, [id], "part", "down", depth);
  const insideIds = [...inside.keys()];
  const upstream = new Map(); // source id -> [{ by, edge }]
  for (const p of insideIds) {
    const srcs = walk(G, [p], "source", "down", sourceDepth);
    for (const [s, w] of srcs) {
      if (s === p || inside.has(s)) continue;
      const list = upstream.get(s) ?? []; list.push({ by: p, edge: w.via, depth: w.depth }); upstream.set(s, list);
    }
  }
  return {
    id,
    inside: groupByType(G, insideIds.filter((x) => x !== id)),
    upstream: groupByType(G, [...upstream.keys()]),
    why: upstream,                               // source -> which inside items lead to it, and the edge
    parent: Object.fromEntries([...inside].filter(([, w]) => w.from).map(([k, w]) => [k, w.from])),
  };
}

// Lineage paths from id to its roots through "source" edges. Each path is a list of { id, edge } steps.
// types: only follow these edge types (e.g. ["descends_from", "implements"] for "which film did this come from",
// leaving out built_with tools). Paths are all collected (up to a hard cap) before ranking, so a long story is
// never cut off by a short one found first.
export function chains(G, id, { max = 12, depth = 8, types = null, cap = 2000 } = {}) {
  const out = [], ok = types ? new Set(types) : null;
  const go = (cur, path, seen) => {
    if (out.length >= cap) return;
    const nx = steps(G, cur, "source", "down").filter(([n, e]) => !seen.has(n) && (!ok || ok.has(e.type)));
    if (!nx.length || path.length >= depth) { if (path.length) out.push(path); return; }
    for (const [n, e] of nx) go(n, [...path, { id: n, edge: e }], new Set([...seen, n]));
  };
  go(id, [], new Set([id]));
  // Longest first: the full story reads best; shorter paths that are prefixes of a longer one are dropped.
  out.sort((a, b) => b.length - a.length);
  const key = (p) => p.map((s) => s.id).join(">");
  const kept = [];
  for (const p of out) if (!kept.some((k) => key(k).startsWith(key(p) + ">") || key(k) === key(p))) kept.push(p);
  return kept.slice(0, max);
}

// What one entity shows when opened. groups: one per (role, direction) relation, e.g. "holds", "part of",
// "came from", "led to", "linked". grey: up to `grey` second-hop neighbours per group, shown dimmed.
const REL = { "part:down": "holds", "part:up": "part of", "source:down": "came from", "source:up": "led to", "link:down": "linked", "link:up": "linked" };
export function lens(G, id, { grey = 2, perGroup = 24 } = {}) {
  if (!G.byId.has(id)) return null;
  const groups = new Map(), shown = new Set([id]);
  for (const [n, e, dir] of steps(G, id, null, "both")) {
    const rel = REL[`${e.role}:${dir}`];
    const g = groups.get(rel) ?? { rel, ids: [], edges: [] };
    if (!g.ids.includes(n) && g.ids.length < perGroup) { g.ids.push(n); g.edges.push(e); shown.add(n); }
    groups.set(rel, g);
  }
  const greyed = new Set();
  for (const g of groups.values()) {
    let k = 0;
    for (const n of g.ids) for (const [m] of steps(G, n, null, "both")) {
      if (k >= grey) break;
      if (!shown.has(m) && !greyed.has(m)) { greyed.add(m); k++; }
    }
  }
  const hidden = G.byId.size - shown.size - greyed.size;
  return { id, groups: [...groups.values()], shown, grey: greyed, hidden };
}

// Shortest connection between two entities in any direction. Returns [{ id, edge }] from a (exclusive) to b.
export function route(G, a, b, { maxDepth = 8 } = {}) {
  if (!G.byId.has(a) || !G.byId.has(b)) return null;
  const seen = walk(G, [a], null, "both", maxDepth);
  if (!seen.has(b)) return null;
  const path = [];
  for (let cur = b; cur !== a; cur = seen.get(cur).from) path.unshift({ id: cur, edge: seen.get(cur).via });
  return path;
}

// One line a person can read: "kf-canvas  came from  glide-meta launch film  (evidence)".
export function say(G, path, start) {
  let prev = start;
  return path.map(({ id, edge }) => {
    const fwd = edge.a === prev;
    const verb = edge.role === "part" ? (fwd ? "holds" : "is part of") : edge.role === "source" ? (fwd ? "came from" : "led to") : "is linked to";
    const s = `${label(G, prev)} ${verb} ${label(G, id)}${edge.evidence ? ` (${edge.evidence})` : ""}`;
    prev = id; return s;
  });
}
