// Portfolio table model (src/core/portfolio.js): sorting, grouping, counts, header toggles.
import test from "node:test";
import assert from "node:assert/strict";
import { sortItems, groupItems, nextSort, portfolioModel, compare, cellValue } from "../src/core/portfolio.js";

const items = [
  { id: "a", name: "Acme 10", g: "x", score: 4, seen: "2026-11-02" },
  { id: "b", name: "acme 9", g: "y", score: null, seen: "2026-10-30" },
  { id: "c", name: "Bolt", g: "x", score: 12.5, seen: "" },
  { id: "d", name: "Crate", g: "z", score: 4, seen: "2026-11-20" },
  { id: "e", name: "Delta", g: "y", score: 0, seen: "2026-09-01" },
];
const cols = [{ id: "name", name: "Name", value: (t) => t.name }, { id: "score", name: "Score", value: (t) => t.score, num: true }, { id: "seen", name: "Last verified", value: (t) => t.seen }];

test("compare is natural and case-insensitive", () => {
  assert.ok(compare("acme 9", "Acme 10") < 0);
  assert.ok(compare(2, 10) < 0);
  assert.ok(compare("2026-10-30", "2026-11-02") < 0);
});

test("sortItems: nulls last both ways, stable ties, zero is a value", () => {
  assert.deepEqual(sortItems(items, cols[1], "desc").map((t) => t.id), ["c", "a", "d", "e", "b"]);
  assert.deepEqual(sortItems(items, cols[1], "asc").map((t) => t.id), ["e", "a", "d", "c", "b"]);
  assert.deepEqual(sortItems(items, cols[2], "desc").map((t) => t.id), ["d", "a", "b", "e", "c"]);
  assert.deepEqual(sortItems(items, cols[0], "asc").map((t) => t.id), ["b", "a", "c", "d", "e"]);
  assert.deepEqual(sortItems(items, null).map((t) => t.id), ["a", "b", "c", "d", "e"], "no column keeps the given order");
});

test("a throwing value() reads as empty instead of breaking the table", () => {
  assert.equal(cellValue({ id: "x", value: () => { throw new Error("boom"); } }, items[0]), null);
  assert.equal(cellValue({ id: "name" }, items[0]), "Acme 10");
});

test("groupItems keeps the ring order, counts rows, sends unknown groups last", () => {
  const G = groupItems(items, (t) => t.g, ["y", "x"]);
  assert.deepEqual(G.map((g) => [g.id, g.n]), [["y", 2], ["x", 2], ["z", 1]]);
  assert.deepEqual(G[0].rows.map((t) => t.id), ["b", "e"]);
});

test("nextSort flips the same column, numbers start high", () => {
  assert.deepEqual(nextSort(null, cols[1]), { col: "score", dir: "desc" });
  assert.deepEqual(nextSort({ col: "score", dir: "desc" }, cols[1]), { col: "score", dir: "asc" });
  assert.deepEqual(nextSort({ col: "score", dir: "asc" }, cols[0]), { col: "name", dir: "asc" });
});

test("portfolioModel: filtered items in, grouped sorted cells out", () => {
  const kept = items.filter((t) => t.id !== "d"); // the map's filters already ran
  const M = portfolioModel(kept, { columns: cols, sort: { col: "score", dir: "desc" }, groupOf: (t) => t.g, order: ["x", "y", "z"], fmt: (v) => (v == null ? "–" : String(v)) });
  assert.equal(M.total, 4);
  assert.deepEqual(M.groups.map((g) => g.id), ["x", "y"]);
  assert.deepEqual(M.groups[0].rows.map((r) => r.cells), [["Bolt", "12.5", "–"], ["Acme 10", "4", "2026-11-02"]]);
  assert.deepEqual(M.groups[1].rows.map((r) => r.id), ["e", "b"]);
  assert.deepEqual(M.sort, { col: "score", dir: "desc" });
  assert.equal(portfolioModel(kept, { columns: cols, sort: { col: "gone", dir: "asc" }, groupOf: (t) => t.g }).sort, null);
});
