import { test } from "node:test";
import assert from "node:assert/strict";
import { radialLayout, subtree, lineage } from "../src/core/layout.js";
import { percentiles, bandLens } from "../src/core/measure.js";
import { neighbours, tuneMatch } from "../src/core/similar.js";
import { RAMPS, ramp, quant } from "../src/core/color.js";
import { att, springOf } from "../src/core/motion.js";

// A home-repo-shaped data set: repos with an area, a kind and two metrics.
const repos = Array.from({ length: 60 }, (_, i) => ({
  id: "r" + i, name: "repo-" + i, area: ["z0", "hermes", "products"][i % 3], kind: i % 4 ? "clone" : "worktree",
  m: { age: i * 3, dirty: i % 5 === 0 ? null : (i * 7) % 11 },
}));
const inner = (r) => [[r.area, r.area, 0], [r.kind, r.kind, 0]];

test("generic items lay out under any path; leaves keep ids so lenses morph", () => {
  const g = radialLayout(repos, { pathOf: (r) => [[r.area, r.area, 0], [r.kind, r.kind, 0], ["all", "all", 0]] });
  assert.equal(g.leaves.length, repos.length);
  assert.ok(g.byId.has("f:z0") && g.byId.has("a:z0:clone"));
  assert.equal(subtree(g, "f:z0").filter((n) => n.level === 4).length, 20);
  assert.deepEqual(lineage(g.byId.get("r0")).map((n) => n.level), [4, 3, 2, 1, 0]);
  percentiles(repos, ["age", "dirty"]);
  const L = bandLens("dirty", ["Clean", "Some", "Messy"], RAMPS.quietLoud, inner);
  const g2 = radialLayout(repos, { pathOf: L.path });
  assert.deepEqual(new Set(g2.leaves.map((n) => n.id)), new Set(g.leaves.map((n) => n.id)));
  assert.equal(g2.byId.get("r0").top, "none", "unmeasured items get their own group");
  assert.ok(g2.byId.get("r1").top !== "none");
});

test("percentiles rank within the catalogue", () => {
  const xs = [{ m: { v: 10 } }, { m: { v: 20 } }, { m: { v: 30 } }, { m: {} }];
  percentiles(xs, ["v"]);
  assert.deepEqual(xs.map((x) => x.p.v), [0, 1 / 3, 2 / 3, undefined]);
});

test("neighbours blend scorers, renormalise nulls, and state reasons", () => {
  const pool = [{ id: "a", area: "z0", n: 1 }, { id: "b", area: "z0", n: 9 }, { id: "c", area: "x", n: 1.2 }, { id: "d", area: "x", n: null }];
  const scorers = [
    { id: "area", w: 1, score: (a, b) => (a.area === b.area ? 1 : 0), why: (a, b) => `same area ${b.area}` },
    { id: "n", w: 2, score: (a, b) => (a.n == null || b.n == null ? null : Math.exp(-Math.abs(a.n - b.n))), why: () => "similar size" },
  ];
  const r = neighbours(pool[0], pool, scorers, { k: 3 });
  assert.equal(r[0].t.id, "c"); assert.equal(r[0].why, "similar size");
  assert.ok(r.some((x) => x.t.id === "d" && x.score === 0), "null metric drops out instead of failing");
  assert.ok(!r.some((x) => x.t.id === "a"));
});

test("tuneMatch steers toward moved meters and names why", () => {
  percentiles(repos, ["age", "dirty"]);
  const seed = repos[1], target = { ...seed.p, age: 1 };
  const [best] = tuneMatch(seed, target, repos, { words: { age: ["newer", "older"] } });
  assert.ok(best.t.p.age > 0.85); assert.match(best.why, /older/);
});

test("colour ramps quantise and motion envelopes peak on the event", () => {
  assert.equal(ramp(RAMPS.coolWarm, 0), "rgb(64,120,220)"); assert.equal(quant(0.44), 0.4);
  assert.ok(att(0, 0.1, 6) > 0.99 && att(0.5, 0.1, 6) < 0.1);
  const calm = springOf(0), hot = springOf(1); assert.ok(hot.hz > calm.hz && hot.zeta < calm.zeta);
});

test("layout.share: count keeps Sound Atlas's split; sqrt and equal give small groups room without overlapping dots", () => {
  // SYNTHETIC: one group of 180 items in 4 wedges, six groups of 3 items in 1 wedge each
  const items = [];
  for (let i = 0; i < 180; i++) items.push({ id: `big${i}`, g: "big", w: `w${i % 4}` });
  for (let k = 0; k < 6; k++) for (let i = 0; i < 3; i++) items.push({ id: `s${k}-${i}`, g: `small${k}`, w: "w" });
  const pathOf = (t) => [[t.g, t.g, t.g === "big" ? 9 : 0], [t.w, t.w, 0], [t.w, t.w, 0]];
  const span = (g, top) => { const ws = g.wedges.filter((w) => w.top === top); return ws.at(-1).a1 - ws[0].a0 + ws[0].step; };
  const share = (g) => span(g, "big") / (Math.PI * 2);
  const def = radialLayout(items, { pathOf }), count = radialLayout(items, { pathOf, share: "count" });
  assert.deepEqual(def.leaves.map((l) => [l.id, l.a, l.r]), count.leaves.map((l) => [l.id, l.a, l.r]), "count is the default, unchanged");
  assert.ok(def.wedges.every((w) => w.step === def.step), "count: one angular step for every group");
  const sq = radialLayout(items, { pathOf, share: "sqrt" }), eq = radialLayout(items, { pathOf, share: "equal" });
  assert.ok(share(def) > 0.4 && share(sq) < share(def) && share(eq) < share(sq), `big group share: count ${share(def).toFixed(2)} sqrt ${share(sq).toFixed(2)} equal ${share(eq).toFixed(2)}`);
  assert.ok(share(eq) > 0.1 && share(eq) < 1 / 7, "equal: a seventh each, less its leading gap");
  for (const g of [sq, eq]) {
    for (const w of g.wedges) assert.ok(w.step * g.R4 >= 15 * 0.62 - 1e-9, "a squeezed group pushes the ring out instead of overlapping dots");
    const as = g.wedges.map((w) => [w.a0, w.a1]); for (let i = 1; i < as.length; i++) assert.ok(as[i][0] > as[i - 1][1], "wedges stay in order, no overlap");
    assert.ok(g.wedges.at(-1).a1 < -Math.PI / 2 + Math.PI * 2, "the ring closes within one turn");
  }
  assert.throws(() => radialLayout(items, { pathOf, share: "area" }), /share/);
});
