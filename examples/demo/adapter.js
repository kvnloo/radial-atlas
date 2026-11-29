// Example adapter (SYNTHETIC data): made-up workshops filed craft -> technique -> town. Shows the whole contract.
import { RAMPS } from "./engine/src/core/color.js";

const GROUPS = [
  { id: "wood", name: "Woodwork", color: "#c27c0e", night: "#ffbf4d", ask: "joinery, turning, carving" },
  { id: "clay", name: "Ceramics", color: "#d6453d", night: "#ff6b5f", ask: "wheel, hand-built, glaze" },
  { id: "cloth", name: "Textiles", color: "#c2457a", night: "#ff86b8", ask: "weaving, dye, tailoring" },
  { id: "print", name: "Print", color: "#2f6fd6", night: "#6ea8ff", ask: "letterpress, riso, screen" },
  { id: "metal", name: "Metal", color: "#2b8a93", night: "#5fd3dc", ask: "forge, jewellery, casting" },
];
export default {
  id: "demo-atlas", title: "Workshop Atlas", noun: ["workshop", "workshops"], caps: false,
  data: "data/atlas.json",
  levels: ["Craft", "Technique", "Town", "Workshop"],
  groups: GROUPS,
  radius: (t) => t.m.size,
  lenses: [
    { id: "path", name: "Craft", legend: "craft · technique" },
    { id: "size", name: "Size", legend: "small ↔ big", key: "size", bands: ["Tiny", "Small", "Mid", "Big", "Large"], stops: RAMPS.coolWarm, color: true },
    { id: "age", name: "Age", legend: "new ↔ old", key: "age", bands: ["New", "Young", "Settled", "Old", "Ancient"], stops: RAMPS.darkLight, color: true },
    { id: "town", name: "Town", legend: "where it is", groups: ["Ashford", "Bramley", "Cove", "Dunmore", "Elstow"].map((n, i) => ({ id: n.toLowerCase(), name: n, color: `hsl(${i * 70},55%,46%)`, night: `hsl(${i * 70},62%,62%)`, ask: "town" })), of: (t) => t.path[2][0] },
  ],
  meters: [
    { key: "size", label: "Size", lo: "small", hi: "big", stops: RAMPS.coolWarm, fmt: (t) => `${t.m.size} people (SYNTHETIC)` },
    { key: "age", label: "Age", lo: "new", hi: "old", stops: RAMPS.darkLight, fmt: (t) => `${t.m.age} years (SYNTHETIC)` },
  ],
  scorers: [
    { id: "craft", w: 0.4, score: (a, b) => (a.path[1][0] === b.path[1][0] ? 1 : a.path[0][0] === b.path[0][0] ? 0.5 : 0), why: (a, b, s) => (s === 1 ? `same technique` : "same craft") },
    { id: "town", w: 0.3, score: (a, b) => (a.path[2][0] === b.path[2][0] ? 1 : 0), why: (a) => `also in ${a.path[2][1]}` },
    { id: "size", w: 0.3, score: (a, b) => 1 - Math.abs(a.p.size - b.p.size), why: () => "similar size" },
  ],
  hay: (t) => ({ title: t.name, author: t.sub, meta: t.path.map((p) => p[1]).join(" "), desc: t.text }),
  browse: [{ id: "town", name: "Towns", key: (t) => t.path[2][1] }, { id: "tech", name: "Techniques", key: (t) => t.path[1][1] }],
  pins: [{ id: "big", label: "20+ people", test: (t) => t.m.size >= 20 }],
  activity: (t) => (t.t >= "2026-10-01" ? 0.8 : 0),
  card: (t, { esc }) => `<div class="cbody"><h4>About<small>SYNTHETIC</small></h4><ul><li><span class="kind syn">SYNTHETIC</span>${esc(t.text)}</li></ul></div>`,
  rowSub: (t) => t.sub,
  playerSub: (t) => t.sub,
  playerMeta: (t) => [t.path[0][1], t.path[1][1]],
  importer: { title: "Add workshops", hint: "Paste one name per line. They stay in this browser.", placeholder: "Cove Glass Studio", cta: "Bring your own list",
    parse: (text, all) => { const names = text.split(/\n+/).map((s) => s.trim()).filter(Boolean), matched = [], added = [];
      for (const n of names) { const hit = all.find((t) => t.name.toLowerCase() === n.toLowerCase()); if (hit) matched.push(hit.id); else added.push({ id: "mine-" + n.toLowerCase().replace(/\W+/g, "-"), name: n, sub: "added by you", path: [["wood", "Woodwork"], ["yours", "Yours"], ["unknown", "Unknown"]], m: {}, links: [], actions: [] }); }
      return { matched, added }; } },
  sources: { demo: "SYNTHETIC demo" },
};
