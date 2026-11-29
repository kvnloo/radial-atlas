// Search a vibe: facets, lexical match and semantic similarity, from Sound Atlas search.js with the data set's
// words supplied by the adapter. Items carry `hay` ({title, author, meta, desc}, lower-case) and optionally `v`
// (an Int8Array embedding, all-MiniLM-L6-v2 scaled by 127). Pure: no DOM, no model (the browser embeds the query).
export const DIM = 384;

// How well word w occurs in text: 1 where a word starts with it ("rain" in "quiet rain", "rainbows"), 0.25 inside
// a word ("brain dance": still found, ranked after), 0 absent.
const isWordCh = (c) => /[\p{L}\p{N}]/u.test(c);
export function at(text, w) {
  let i = text.indexOf(w), inner = 0;
  while (i >= 0) { if (i === 0 || !isWordCh(text[i - 1])) return 1; inner = 0.25; i = text.indexOf(w, i + 1); }
  return inner;
}

// hayOf(item) -> {title, author, meta, desc}; strings are lower-cased here.
export function prepHay(t, hayOf) {
  const h = hayOf(t);
  t.hay = { title: String(h.title ?? "").toLowerCase(), author: String(h.author ?? "").toLowerCase(), meta: String(h.meta ?? "").toLowerCase(), desc: String(h.desc ?? "").toLowerCase() };
  return t;
}

export const dot = (a, b) => { let d = 0; const n = Math.min(a.length, b.length); for (let j = 0; j < n; j++) d += a[j] * b[j]; return d / 16129; };

// Float vector(s) -> Int8 (same scaling as the build): the browser embeds a query with this.
export function quantise(data, dim = DIM, k = 0) {
  const v = new Int8Array(dim);
  for (let j = 0; j < dim; j++) v[j] = Math.max(-127, Math.min(127, Math.round(data[k * dim + j] * 127)));
  return v;
}

// opts: { q, qv (Int8Array query vector), like (item), keep: (t) => bool, picks: Set|null, expand: (q) => q }
// Returns { hits: [{t, score}], ranked }. Unranked (no query) keeps the pool's order.
export function search(items, opts = {}) {
  const pool = items.filter((t) => (!opts.picks || opts.picks.has(t.id)) && (!opts.keep || opts.keep(t)));
  const q = (opts.q || "").trim();
  const qv = opts.like?.v ?? opts.qv;
  if (!q && !qv) return { hits: pool.map((t) => ({ t, score: 0 })), ranked: false };
  const ex = opts.expand ? opts.expand(q.toLowerCase()) : q.toLowerCase();
  const toks = q ? [...new Set(ex.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1))] : [];
  const lexOf = (t) => {
    if (!toks.length || !t.hay) return 0;
    let s = 0;
    for (const w of toks) { const h = t.hay; s += 3 * at(h.title, w) + 2 * at(h.author, w) + 1.6 * at(h.meta, w) + 0.8 * at(h.desc, w); }
    const ql = q.toLowerCase(); // an exact phrase in the title or author line wins outright (people search by name)
    if (q.length > 3 && (at(t.hay.title, ql) === 1 || at(t.hay.author, ql) === 1)) s += 8;
    return s;
  };
  const rows = pool.map((t) => ({ t, lex: lexOf(t), sim: qv && t.v ? dot(qv, t.v) : null }));
  const lexMax = Math.max(1e-6, ...rows.map((r) => r.lex));
  const sims = rows.map((r) => r.sim).filter((x) => x !== null).sort((a, b) => b - a);
  const top = sims[0] ?? 0, floor = sims[Math.floor(sims.length * 0.6)] ?? 0;
  for (const r of rows) {
    const lexN = r.lex / lexMax;
    const semN = r.sim === null ? 0 : Math.max(0, (r.sim - floor) / Math.max(1e-6, top - floor));
    r.score = sims.length ? (toks.length ? 0.62 * semN + 0.38 * lexN : semN) + (r.lex >= 8 ? 1 : 0) : lexN;
  }
  if (opts.like) rows.forEach((r) => { if (r.t === opts.like) r.score = 9; });
  rows.sort((a, b) => b.score - a.score);
  const best = rows[0]?.score ?? 0;
  const hits = rows.filter((r, i) => r.score > 0 && (r.score >= best * 0.42 || i < 24)).slice(0, 160);
  return { hits: hits.map((r) => ({ t: r.t, score: r.score, sim: r.sim, lex: r.lex })), ranked: true };
}

// Shorthand -> words the data actually uses: [[RegExp, "extra words"], ...] (semantic search gets both).
export const expander = (rules = []) => (q) => [q, ...rules.filter(([re]) => re.test(q)).map(([, x]) => x)].join(" ");

// Embeddings onto items: `buf` holds int8 vectors, `dim` per item, in item order. A host that appends items the
// build never embedded (live records merged in at request time) sends vectors for the leading items only: those
// get `v`, the rest stay without one (lexical search; the app may embed them in the browser). A buffer that is not
// a whole number of vectors, or holds more vectors than items, is ignored. Returns how many items got a vector.
export function attachVectors(items, buf, dim = DIM) {
  const bytes = buf?.byteLength ?? 0;
  if (!bytes || bytes % dim || bytes / dim > items.length) return 0;
  const vec = buf instanceof Int8Array ? buf : new Int8Array(buf), n = bytes / dim;
  for (let i = 0; i < n; i++) items[i].v = vec.subarray(i * dim, (i + 1) * dim);
  return n;
}

// A neighbours() scorer from the embeddings: cosine of the int8 vectors, rescaled across the pool.
export const vectorScorer = ({ w = 0.3, why = () => "described alike" } = {}) => ({ id: "text", w, rescale: true, score: (a, b) => (a.v && b.v ? dot(a.v, b.v) : null), why });
