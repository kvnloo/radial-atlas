// Example briefing adapter (SYNTHETIC data, the demo's workshops): nothing to play (media: false), a wide reading
// panel, a briefing page per item, a portfolio table and an ask box. Shows the briefing / portfolio / ask contract.
import { RAMPS } from "./engine/src/core/color.js";

const GROUPS = [
  { id: "wood", name: "Woodwork", color: "#c27c0e", night: "#ffbf4d", ask: "joinery, turning, carving" },
  { id: "clay", name: "Ceramics", color: "#d6453d", night: "#ff6b5f", ask: "wheel, hand-built, glaze" },
  { id: "cloth", name: "Textiles", color: "#c2457a", night: "#ff86b8", ask: "weaving, dye, tailoring" },
  { id: "print", name: "Print", color: "#2f6fd6", night: "#6ea8ff", ask: "letterpress, riso, screen" },
  { id: "metal", name: "Metal", color: "#2b8a93", night: "#5fd3dc", ask: "forge, jewellery, casting" },
];
const STAGES = [["new", "New"], ["young", "Young"], ["settled", "Settled"], ["old", "Old"]];
const stage = (t) => (t.m.age < 10 ? "new" : t.m.age < 25 ? "young" : t.m.age < 45 ? "settled" : "old");
const SRC = (t) => ({ label: `data/atlas.json · ${t.id}`, href: "./data/atlas.json", date: t.t });

export default {
  id: "briefing-demo", title: "Workshop Briefings", noun: ["workshop", "workshops"], caps: false, pretty: "workshop",
  data: "data/atlas.json", media: false, panel: "wide", home: "portfolio",
  tabs: ["track", "portfolio", "library", "ask"], views: { track: "Briefing", library: "List" },
  levels: ["Craft", "Technique", "Town", "Workshop"], groups: GROUPS, radius: (t) => t.m.size,
  lenses: [
    { id: "path", name: "Craft", legend: "craft · technique" },
    { id: "size", name: "Size", legend: "small ↔ big", key: "size", bands: ["Tiny", "Small", "Mid", "Big", "Large"], stops: RAMPS.coolWarm, color: true },
  ],
  scorers: [{ id: "craft", w: 1, score: (a, b) => (a.path[1][0] === b.path[1][0] ? 1 : a.path[0][0] === b.path[0][0] ? 0.5 : 0), why: (a, b, s) => (s === 1 ? "same technique" : "same craft") }],
  activity: (t) => (t.t >= "2026-10-01" ? 0.8 : 0),
  motionLabel: "Map motion: recent activity pulses",
  briefingSub: (t) => `${t.text}`,
  briefing: (t) => [
    { type: "links", id: "links", title: "Links", primary: ["website", "demo"], kinds: [["website", "Website"], ["demo", "Live demo"], ["film", "Films"], ["doc", "Documents"]], limit: 2, links: [
      { kind: "website", label: "Website", href: `https://example.com/${t.id}` },
      { kind: "demo", label: "Live demo", href: "./data/atlas.json", note: "SYNTHETIC" },
      { kind: "film", label: "Walkthrough film", href: "https://video.example.com/a.mp4", badge: "protected" },
      { kind: "doc", label: "Field notes", href: "https://docs.example.com/notes" }, { kind: "doc", label: "Plan", href: "https://docs.example.com/plan" },
      { kind: "doc", label: "Old plan", href: "https://docs.example.com/old", badge: "medium confidence" },
      { kind: "doc", label: "Not a link", href: "javascript:alert(1)" }] },
    { type: "strip", items: [{ k: "Craft", v: t.path[0][1] }, { k: "Technique", v: t.path[1][1] }, { k: "Town", v: t.path[2][1] }, { k: "People", v: String(t.m.size) }, { k: "Years", v: String(t.m.age) }, { k: "Rating", v: String(t.m.rating) }, { k: "Data", v: "SYNTHETIC", tone: "#c38bff" }] },
    { type: "status", title: "Age", steps: STAGES.map(([id, name]) => ({ id, name })), at: stage(t), note: `${t.m.age} years (SYNTHETIC)` },
    { type: "callout", title: "Next", text: `Visit the ${t.path[1][1].toLowerCase()} room in ${t.path[2][1]}`, src: SRC(t) },
    { type: "ask" },
    { type: "rows", title: "Record", rows: [{ k: "Id", v: t.id, src: SRC(t) }, { k: "Last seen", v: t.t }, { k: "Raw data", v: "data/atlas.json", href: "./data/atlas.json" }] },
    { type: "list", title: "Evidence", note: "SYNTHETIC: made up for the demo", items: [
      { tag: "Observed", tone: "#4fd69a", title: t.text, src: SRC(t) },
      { tag: "Hypothesis", tone: "#ffbf4d", title: `A ${t.m.size > 20 ? "big" : "small"} room needs ${t.m.size > 20 ? "a booking system" : "word of mouth"}`, body: "Would be wrong if the waitlist is empty. ".repeat(10).trim(), src: "nobody has checked" },
      { tag: "Question", tone: "#6ea8ff", title: "Who teaches the night classes?" }] },
    { type: "timeline", title: "Timeline", items: [{ date: t.t, title: "Last seen in the data", src: SRC(t) }, { date: "2026-01-15", title: "Added to the demo" }] },
    { type: "meters", title: "Measures", note: "SYNTHETIC", items: [{ title: t.name, value: `${t.m.rating} ★`, meters: [{ k: "size", v: Math.round(t.m.size / 8.4), max: 5 }, { k: "rating", v: t.m.rating, max: 5 }], src: SRC(t) }] },
    { type: "table", title: "Same town", columns: [{ k: "name", name: "Workshop" }, { k: "size", name: "People", num: true }], rows: [{ name: t.name, size: t.m.size }] },
  ],
  portfolio: {
    columns: [
      { id: "name", name: "Workshop", value: (t) => t.name },
      { id: "tech", name: "Technique", value: (t) => t.path[1][1] },
      { id: "town", name: "Town", value: (t) => t.path[2][1] },
      { id: "size", name: "People", value: (t) => t.m.size, num: true },
      { id: "age", name: "Years", value: (t) => t.m.age, num: true },
      { id: "rating", name: "Rating", value: (t) => t.m.rating, num: true, fmt: (v) => (v == null ? "–" : v.toFixed(1)) },
      { id: "seen", name: "Last seen", value: (t) => t.t, mono: true },
    ],
    sort: { col: "size", dir: "desc" },
  },
  ask: { endpoint: "api/ask", title: "Ask about this workshop", note: "SYNTHETIC demo",
    context: (t) => `${t.name}: ${t.text}`, refs: (t) => [`data/atlas.json#${t.id}`], examples: (t) => [`How big is ${t.name}?`, "What is the next step?"],
    global: { title: "Ask about every workshop", note: "Answers come from the data, with sources.", placeholder: "Which towns have the most workshops?",
      context: (items) => items.slice(0, 40).map((t) => `${t.id} ${t.name}`).join("\n"), examples: () => ["Which towns have the most workshops?"] } },
  rowSub: (t) => t.sub, playerSub: (t) => t.sub, playerMeta: (t) => [t.path[0][1], t.path[1][1]],
  sources: { demo: "SYNTHETIC demo" },
  sourcesNote: "SYNTHETIC data, made up for the demo.",
};
