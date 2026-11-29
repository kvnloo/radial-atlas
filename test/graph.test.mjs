import { test } from "node:test";
import assert from "node:assert/strict";
import { entityGraph, rollup, chains, lens, route, say } from "../src/core/graph.js";

// A synthetic portfolio, shaped like a real one: a repo holds branches, branches hold client sites and films,
// films descend from earlier launch films, sites implement a plugin, and a film was inspired by a reference.
const N = (id, type) => ({ id, type, label: id.split(":")[1] });
const data = {
  nodes: [
    N("repo:pitches", "repo"), N("branch:main", "branch"), N("branch:feat-b", "branch"),
    N("biz:acme", "business"), N("biz:bolt", "business"),
    N("site:acme", "site"), N("site:bolt", "site"),
    N("video:acme-film", "video"), N("video:bolt-film", "video"),
    N("video:launch-film", "video"), N("video:demo-v1", "video"),
    N("plugin:voice", "plugin"), N("product:agent", "product"),
    N("ref:poster", "inspiration"), N("tool:renderer", "tool"),
    N("biz:lonely", "business"),
  ],
  edges: [
    { from: "repo:pitches", to: "branch:main", type: "contains" },
    { from: "repo:pitches", to: "branch:feat-b", type: "contains" },
    { from: "branch:main", to: "site:acme", type: "contains", evidence: "a1b2c3d" },
    { from: "branch:feat-b", to: "site:bolt", type: "contains" },
    { from: "branch:main", to: "video:acme-film", type: "contains" },
    { from: "branch:feat-b", to: "video:bolt-film", type: "contains" },
    { from: "site:acme", to: "biz:acme", type: "for_business" },
    { from: "site:bolt", to: "biz:bolt", type: "for_business" },
    { from: "video:bolt-film", to: "video:acme-film", type: "descends_from", evidence: "film/README.md:3" },
    { from: "video:acme-film", to: "video:launch-film", type: "descends_from", evidence: "build.sh:2" },
    { from: "video:launch-film", to: "video:demo-v1", type: "descends_from" },
    { from: "site:acme", to: "plugin:voice", type: "implements" },
    { from: "plugin:voice", to: "product:agent", type: "implements" },
    { from: "video:acme-film", to: "ref:poster", type: "inspired_by" },
    { from: "video:acme-film", to: "tool:renderer", type: "built_with" },
    { from: "biz:lonely", to: "commit:none", type: "cites" },
  ],
};
const kinds = {
  contains: { role: "part" }, for_business: { role: "part", reverse: true },
  descends_from: { role: "source" }, implements: { role: "source" }, inspired_by: { role: "source" },
  reuses: { role: "source" }, built_with: { role: "source" }, cites: { role: "link" },
};
const G = entityGraph(data, kinds);

test("graph loads, normalises reversed part edges, and reports bad edges instead of throwing", () => {
  assert.equal(G.byId.size, 16);
  assert.deepEqual(G.errors, ["edge biz:lonely -cites-> commit:none: unknown end"]);
  const fb = G.edges.find((e) => e.type === "for_business" && e.from === "site:acme");
  assert.equal(fb.a, "biz:acme"); assert.equal(fb.b, "site:acme");
  assert.deepEqual(entityGraph({ nodes: [] }, { x: { role: "nope" } }).errors, ["kind x: role must be part, source or link"]);
});

test("rollup: open the repo, see every product inside it and trace each back to where it came from", () => {
  const R = rollup(G, "repo:pitches");
  assert.deepEqual(R.inside.site.sort(), ["site:acme", "site:bolt"]);
  assert.deepEqual(R.inside.video.sort(), ["video:acme-film", "video:bolt-film"]);
  assert.deepEqual(R.upstream.video.sort(), ["video:demo-v1", "video:launch-film"], "earlier films outside the repo");
  assert.deepEqual(R.upstream.plugin, ["plugin:voice"]);
  assert.deepEqual(R.upstream.inspiration, ["ref:poster"]);
  assert.ok(R.upstream.product.includes("product:agent"), "the plugin's product is two hops out");
  assert.ok(R.why.get("plugin:voice").some((w) => w.by === "site:acme"), "each source names the inside item that leads to it");
  assert.equal(R.inside.business, undefined, "businesses are what sites are FOR, not inside the repo");
  assert.equal(rollup(G, "nope"), null);
});

test("rollup of a business holds its site, and its site's plugin is upstream", () => {
  const R = rollup(G, "biz:acme");
  assert.deepEqual(R.inside.site, ["site:acme"]);
  assert.deepEqual(R.upstream.plugin, ["plugin:voice"]);
});

test("chains: a film's lineage reads back to the first demo, longest story first, no prefixes", () => {
  const C = chains(G, "video:bolt-film").map((p) => p.map((s) => s.id));
  assert.deepEqual(C[0], ["video:acme-film", "video:launch-film", "video:demo-v1"]);
  assert.ok(C.some((p) => p.at(-1) === "ref:poster"));
  assert.ok(!C.some((p) => p.length === 1 && p[0] === "video:acme-film"), "a prefix of a longer chain is dropped");
  assert.deepEqual(chains(G, "video:demo-v1"), []);
  const films = chains(G, "video:acme-film", { types: ["descends_from"] }).map((p) => p.map((s) => s.id));
  assert.deepEqual(films, [["video:launch-film", "video:demo-v1"]], "types keeps tools and refs out of a film's lineage");
  assert.equal(chains(G, "video:bolt-film", { max: 1 }).length, 1);
});

test("lens: neighbours grouped by relation, a few greyed second-hop items, the rest hidden", () => {
  const L = lens(G, "video:acme-film", { grey: 1 });
  const rel = Object.fromEntries(L.groups.map((g) => [g.rel, g.ids.sort()]));
  assert.deepEqual(rel["came from"], ["ref:poster", "tool:renderer", "video:launch-film"]);
  assert.deepEqual(rel["led to"], ["video:bolt-film"]);
  assert.deepEqual(rel["part of"], ["branch:main"]);
  for (const g of L.groups) assert.ok(g.ids.every((id) => L.shown.has(id)));
  assert.ok(L.grey.size >= 1 && L.grey.size <= L.groups.length, "at most `grey` per group");
  assert.ok([...L.grey].every((id) => !L.shown.has(id)));
  assert.equal(L.hidden, G.byId.size - L.shown.size - L.grey.size);
});

test("route ties two entities together with evidence, and say() reads it out", () => {
  const P = route(G, "biz:bolt", "product:agent");
  assert.ok(P && P.at(-1).id === "product:agent");
  const lines = say(G, route(G, "video:bolt-film", "video:launch-film"), "video:bolt-film");
  assert.deepEqual(lines, ["bolt-film came from acme-film (film/README.md:3)", "acme-film came from launch-film (build.sh:2)"]);
  assert.deepEqual(say(G, route(G, "site:acme", "biz:acme"), "site:acme"), ["acme is part of acme"]);
  assert.equal(route(G, "biz:lonely", "repo:pitches"), null);
});
