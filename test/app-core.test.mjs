// Pure parts of the app shell: adapter validation, organise / lens re-sort, search ranking, hash state, browse,
// pretty links and the media clock. Generic SYNTHETIC data only.
import test from "node:test";
import assert from "node:assert/strict";
import { validateAdapter, validateItems, organise, measure, leafOrder, lensStops, tintTable } from "../src/core/adapter.js";
import { radialLayout } from "../src/core/layout.js";
import { search, prepHay, expander, quantise, vectorScorer, attachVectors } from "../src/core/search.js";
import { encode, decode } from "../src/core/hash.js";
import { groupsBy, detail, remember, shuffled } from "../src/core/browse.js";
import { slugIndex, readPath, kebab } from "../src/core/links.js";
import { grid, track, onsets, envAt } from "../src/core/beats.js";
import { neighbours } from "../src/core/similar.js";
import { RAMPS } from "../src/core/color.js";

const G = [{ id: "a", name: "Alpha", color: "#d6453d", night: "#ff6b5f" }, { id: "b", name: "Beta", color: "#2f6fd6", night: "#6ea8ff" }];
const AD = {
  title: "Test", levels: ["Group", "Sub", "Place", "Thing"], groups: G,
  lenses: [{ id: "path", name: "Group" }, { id: "size", name: "Size", key: "size", bands: ["Small", "Mid", "Big"], stops: RAMPS.coolWarm, color: true, none: "Unsized" }, { id: "place", name: "Place", groups: [{ id: "x", name: "X", color: "#111111", night: "#eeeeee" }, { id: "y", name: "Y", color: "#222222", night: "#dddddd" }], of: (t) => t.path[2][0] }],
  meters: [{ key: "size", label: "Size", lo: "small", hi: "big" }],
  radius: (t) => t.m.size ?? null,
};
const mk = (id, g, s, p, size, text = "") => ({ id, name: `Thing ${id}`, sub: `${s} in ${p}`, path: [[g, g], [s, s.toUpperCase()], [p, p.toUpperCase()]], m: { size }, text });
const ITEMS = () => [mk("1", "a", "s1", "x", 3, "quiet vet clinic follow-up"), mk("2", "a", "s1", "y", 9, "loud grocery catering"), mk("3", "a", "s2", "x", null, "garden planner"), mk("4", "b", "s3", "y", 5, "compliance audit enterprise"), mk("5", "b", "s3", "x", 1, "tennis stringing shop")];

test("adapter validation names what is wrong", () => {
  assert.deepEqual(validateAdapter(AD), []);
  const bad = validateAdapter({ title: "", levels: ["x"], groups: [{ id: "a", name: "A", color: "red" }], lenses: [{ id: "z", name: "Z" }] });
  assert.ok(bad.some((e) => /title/.test(e)) && bad.some((e) => /levels/.test(e)) && bad.some((e) => /colours/.test(e)) && bad.some((e) => /first lens/.test(e)), bad.join("|"));
  assert.deepEqual(validateItems(ITEMS(), AD), []);
  const e = validateItems([{ id: "1", name: "x", path: [["zz", "Z"], ["s", "S"], ["p", "P"]] }, { id: "1", name: "y", path: [] }], AD);
  assert.ok(e.some((x) => /not in adapter.groups/.test(x)) && e.some((x) => /repeated/.test(x)) && e.some((x) => /3 \[id, name\]/.test(x)), e.join("|"));
});

test("organise: default lens keeps the taxonomy, a band lens re-sorts with ids stable", () => {
  const items = ITEMS(); measure(items, AD);
  assert.equal(items[0].p.size, 0.25); // 4 measured: 1,3,5,9 -> rank of 3 = 1/4
  assert.equal(items[2].p.size, undefined);
  const P = organise(AD, "path", items), S = organise(AD, "size", items), L = organise(AD, "place", items);
  assert.equal(P.of(items[3]), "b");
  assert.deepEqual(P.path(items[0]).map((x) => x[0]), ["a", "s1", "x"]);
  assert.equal(S.of(items[2]), "none"); assert.equal(S.byId.none.name, "Unsized");
  assert.equal(S.of(items[1]), "big"); assert.equal(S.of(items[4]), "small");
  assert.deepEqual(S.path(items[1]).map((x) => x[0]), ["big", "a", "s1"]); // lens group, then the item's own rings
  assert.ok(S.color(items[1]).startsWith("rgb(")); assert.equal(S.color(items[2]), null);
  assert.equal(L.of(items[0]), "x");
  const g1 = radialLayout(items, { pathOf: P.path, leafOrder: leafOrder(AD) }), g2 = radialLayout(items, { pathOf: S.path, leafOrder: leafOrder(AD) });
  for (const t of items) { assert.ok(g1.byId.get(t.id) && g2.byId.get(t.id), "leaf keeps its id under both lenses"); }
  assert.notEqual(g1.byId.get("2").a, g2.byId.get("2").a, "re-sort moves the dot");
  assert.equal(lensStops(AD, "path").length, 2); assert.equal(lensStops(AD, "size")[0], `rgb(${RAMPS.coolWarm[0]})`);
  const tt = tintTable(items, AD); assert.deepEqual(tt["a|s1"], [-16, 10]); assert.deepEqual(tt["a|s2"], [16, -10]);
});

test("radius key orders a wedge: unmeasured innermost, low inside, high outside", () => {
  const items = [mk("1", "a", "s", "p", 9), mk("2", "a", "s", "p", null), mk("3", "a", "s", "p", 2), mk("4", "a", "s", "p", 5)];
  assert.deepEqual(items.sort(leafOrder(AD)).map((t) => t.id), ["2", "3", "4", "1"]);
});

test("search: lexical ranks names first, semantic blends in, facets filter", () => {
  const hay = (t) => ({ title: t.name, author: t.sub, meta: t.path.map((p) => p[1]).join(" "), desc: t.text });
  const items = ITEMS().map((t) => prepHay(t, hay));
  const r = search(items, { q: "grocery" });
  assert.ok(r.ranked); assert.equal(r.hits[0].t.id, "2");
  assert.equal(search(items, { q: "Thing 4" }).hits[0].t.id, "4"); // exact name wins
  assert.equal(search(items, {}).ranked, false);
  assert.deepEqual(search(items, { keep: (t) => t.path[0][0] === "b" }).hits.map((h) => h.t.id), ["4", "5"]);
  assert.deepEqual(search(items, { picks: new Set(["3"]) }).hits.map((h) => h.t.id), ["3"]);
  const ex = expander([[/vet/, "veterinary animal clinic"]]);
  assert.match(ex("vet"), /veterinary/);
  // semantic: hand-made unit vectors; the query points at item 4
  const dim = 4, unit = (k) => quantise(Float32Array.from({ length: dim }, (_, j) => (j === k ? 1 : 0)), dim);
  items.forEach((t, i) => (t.v = unit(i % dim))); const qv = unit(3);
  const s = search(items, { qv });
  assert.equal(s.hits[0].t.id, "4");
  const sc = vectorScorer(); assert.equal(sc.score(items[3], items[3]) > sc.score(items[3], items[0]), true);
});

test("neighbours give reasons from the adapter's scorers", () => {
  const items = ITEMS();
  const scorers = [{ id: "sub", w: 0.6, score: (a, b) => (a.path[1][0] === b.path[1][0] ? 1 : 0), why: () => "same sub-group" }, { id: "place", w: 0.4, score: (a, b) => (a.path[2][0] === b.path[2][0] ? 1 : 0), why: (a) => `also in ${a.path[2][1]}` }];
  const n = neighbours(items[0], items, scorers, { k: 3 });
  assert.equal(n[0].t.id, "2"); assert.match(n[0].why, /same sub-group/);
  assert.ok(n.some((x) => /also in X/.test(x.why)));
});

test("hash state round-trips and rejects unknown ids", () => {
  const st = { q: "vet clinic", lens: "size", gs: new Map([["path", new Set(["a"])], ["size", new Set(["big", "small"])]]), picks: new Set(["1", "4"]), pins: new Set(["scored"]), sel: "4", view: "track", browse: "groups" };
  const h = encode(st);
  assert.match(h, /q=vet\+clinic/); assert.match(h, /l=size/); assert.match(h, /v=track/);
  const d = decode("#" + h, { lenses: ["path", "size"], views: ["track", "library"], item: (id) => ["1", "4"].includes(id), pin: (p) => p === "scored" });
  assert.equal(d.q, "vet clinic"); assert.equal(d.lens, "size"); assert.equal(d.view, "track"); assert.equal(d.sel, "4");
  assert.deepEqual([...d.gs.get("size")].sort(), ["big", "small"]); assert.deepEqual([...d.gs.get("path")], ["a"]);
  assert.deepEqual(d.picks, ["1", "4"]); assert.deepEqual([...d.pins], ["scored"]);
  const bad = decode("#l=nope&v=zzz&t=999&g=nope:x&p=1,999", { lenses: ["path"], views: ["library"], item: (id) => id === "1" });
  assert.equal(bad.lens, undefined); assert.equal(bad.view, undefined); assert.equal(bad.sel, undefined); assert.equal(bad.gs.size, 0); assert.deepEqual(bad.picks, ["1"]);
  assert.equal(encode({ lens: "path", view: "library", browse: "groups", gs: new Map(), picks: new Set(), pins: new Set() }), "");
  assert.doesNotMatch(encode({ ...st, sel: "4" }, { selInPath: true }), /t=4/);
  // Extended state: layout mode, cross-cutting facet, dissect set, project lens, library grid mode
  const ext = { ...st, view: "library", layout: "tree", facet: "v:color", dissect: new Set(["1", "4"]), project: "p1", libMode: "grid" };
  const eh = encode(ext);
  assert.match(eh, /m=tree/); assert.match(eh, /fc=v%3Acolor/); assert.match(eh, /dx=1%2C4/); assert.match(eh, /pr=p1/); assert.match(eh, /lm=grid/);
  const ed = decode("#" + eh, {
    lenses: ["path", "size"], views: ["track", "library", "dissect"],
    layouts: ["radial", "tree", "wall"], facet: (id) => id === "v:color", project: (id) => id === "p1",
    item: (id) => ["1", "4"].includes(id), pin: (p) => p === "scored",
  });
  assert.equal(ed.layout, "tree"); assert.equal(ed.facet, "v:color"); assert.deepEqual(ed.dissect, ["1", "4"]); assert.equal(ed.project, "p1"); assert.equal(ed.libMode, "grid");
  const badExt = decode("#m=cube&fc=nope&dx=1,999&pr=nope&lm=table", { layouts: ["radial", "tree"], facet: () => false, project: () => false, item: (id) => id === "1" });
  assert.equal(badExt.layout, undefined); assert.equal(badExt.facet, undefined); assert.deepEqual(badExt.dissect, ["1"]); assert.equal(badExt.project, undefined); assert.equal(badExt.libMode, undefined);
});

test("browse groups, pages, recent and shuffle", () => {
  const items = ITEMS(), M = { id: "place", name: "Places", key: (t) => t.path[2][1] };
  const g = groupsBy(items, M); assert.deepEqual(g.map((x) => [x.key, x.items.length]), [["x", 3], ["y", 2]]);
  const d = detail("place:y", items, [M]); assert.equal(d.name, "Y"); assert.deepEqual(d.items.map((t) => t.id), ["2", "4"]);
  assert.equal(detail("nope:y", items, [M]), null);
  assert.deepEqual(remember(["a", "b", "c"], "b"), ["b", "a", "c"]);
  let k = 0; const r = () => [0.9, 0.1, 0.5, 0.3][k++ % 4]; assert.deepEqual(shuffled(["1", "2", "3", "4"], r).sort(), ["1", "2", "3", "4"]);
});

test("pretty links: slugs are unique and paths parse for the adapter's noun", () => {
  const s = slugIndex([{ id: "1", name: "Café & Bar" }, { id: "2", name: "Café & Bar" }]);
  assert.equal(kebab("Café & Bar"), "cafe-and-bar"); assert.equal(s.byId.get("2"), "cafe-and-bar-2");
  assert.deepEqual(readPath("/company/cafe-and-bar", "company"), { kind: "item", k: "cafe-and-bar" });
  assert.deepEqual(readPath("/room/abc234", "company"), { kind: "room", k: "abc234" });
  assert.equal(readPath("/song/x", "company"), null); assert.equal(readPath("/", "company"), null);
});

test("media clock: a grid, measured onsets and the loudness envelope", () => {
  const g = grid(0.75, { bpm: 120 }); assert.equal(g.i, 1); assert.ok(Math.abs(g.ph - 0.5) < 1e-9); assert.equal(g.acc, 0.28);
  const env = "0000900050000900000"; // 20 fps: peaks at 0.2 s, 0.4 s, 0.65 s
  const o = onsets(env, 20, { min: 3, gap: 0.1 }); assert.deepEqual(o.at, [0.2, 0.4, 0.65]); assert.ok(o.acc[0] > o.acc[1]);
  const f = track({ ...o, env, fps: 20 }); const b = f(0.5); assert.equal(b.i, 1); assert.ok(b.ph > 0 && b.ph < 1); assert.ok(Math.abs(envAt(env, 20, 0.2) - 1) < 1e-9);
  assert.equal(f(0.2).ph, 0);
});

test("attachVectors: every item, the leading items only (a host merged live records after), or nothing on a bad buffer", () => {
  const dim = 4, mk = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i) })), buf = (n) => new Int8Array(Array.from({ length: n * dim }, (_, i) => i % 100)).buffer;
  const all = mk(3); assert.equal(attachVectors(all, buf(3), dim), 3); assert.deepEqual([...all[2].v], [8, 9, 10, 11]);
  const part = mk(5); assert.equal(attachVectors(part, buf(2), dim), 2); assert.ok(part[1].v && !part[2].v && !part[4].v);
  assert.equal(attachVectors(mk(2), buf(3), dim), 0, "more vectors than items: ignored");
  assert.equal(attachVectors(mk(3), new Int8Array(6).buffer, dim), 0, "not a whole number of vectors: ignored");
  assert.equal(attachVectors(mk(3), null, dim), 0);
  // search ranks items without a vector by their words only, next to the embedded ones
  const items = [{ id: "a", name: "vet clinic", path: [], text: "vet clinic" }, { id: "b", name: "grocer", path: [], text: "grocer" }].map((x) => prepHay(x, (y) => ({ title: y.name, desc: y.text })));
  attachVectors(items, new Int8Array([127, 0, 0, 0]).buffer, dim);
  const r = search(items, { q: "grocer", qv: new Int8Array([127, 0, 0, 0]) });
  assert.ok(r.hits.some((h) => h.t.id === "b"), "the unembedded item is still found by its words");
});
