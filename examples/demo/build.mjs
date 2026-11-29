// SYNTHETIC demo data for the example adapter: made-up workshops, seeded, so the e2e and the screenshots are stable.
// Usage: node examples/demo/build.mjs   (writes examples/demo/data/atlas.json)
import { mkdirSync, writeFileSync } from "node:fs";
let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const CRAFT = { wood: ["Joinery", "Turning", "Carving"], clay: ["Wheel", "Hand-built", "Glaze lab"], cloth: ["Weaving", "Dye works", "Tailoring"], print: ["Letterpress", "Risograph", "Screen"], metal: ["Forge", "Jewellery", "Casting"] };
const TOWNS = ["Ashford", "Bramley", "Cove", "Dunmore", "Elstow"];
const WORDS = ["small", "family-run", "teaching", "night classes", "commission work", "busy weekends", "new owner", "waitlist", "seasonal", "export"];
const items = [];
let n = 0;
for (const [g, subs] of Object.entries(CRAFT)) for (const sub of subs) for (let k = 0; k < 4 + Math.floor(rnd() * 5); k++) {
  const town = pick(TOWNS), size = Math.round(2 + rnd() * 40), age = Math.round(1 + rnd() * 60), rating = +(2 + rnd() * 3).toFixed(1);
  const w = [pick(WORDS), pick(WORDS)];
  items.push({ id: `w${++n}`, name: `${town} ${sub} ${["Studio", "Works", "Co-op", "Shop"][n % 4]}`, sub: `${sub} · ${town} · SYNTHETIC`, src: "demo",
    path: [[g, g], [sub.toLowerCase().replace(/\W+/g, "-"), sub], [town.toLowerCase(), town]], m: { size, age, rating }, t: `2026-${String(1 + (n % 11)).padStart(2, "0")}-15`,
    text: `${sub} workshop in ${town}; ${w.join(", ")}. SYNTHETIC.`, links: [], actions: [] });
}
mkdirSync(new URL("./data/", import.meta.url), { recursive: true }); // data/ is gitignored: a fresh checkout has none
writeFileSync(new URL("./data/atlas.json", import.meta.url), JSON.stringify({ version: 1, built: "2026-11-26", note: "SYNTHETIC demo data", items }, null, 0));
console.log(items.length, "SYNTHETIC items");
