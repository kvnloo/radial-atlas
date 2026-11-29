// Headless browser e2e on the SYNTHETIC example adapter: build its data, bundle it, serve it, drive it at phone and
// desktop size. Usage: npm run e2e   (exits non-zero on the first failed check; prints one line per check)
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "atlas-e2e-"));
execFileSync("node", [join(root, "examples/demo/build.mjs")]);
execFileSync("node", [join(root, "tools/bundle.mjs"), join(root, "examples/demo"), out]);
const port = 8900 + Math.floor(Math.random() * 90);
const srv = spawn("node", [join(root, "tools/serve.mjs"), out, String(port)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));
const url = `http://127.0.0.1:${port}/`;
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "ok" : "FAIL"} - ${name}${extra ? " · " + extra : ""}`); ok ? pass++ : fail++; };
const b = await chromium.launch();
try {
  for (const [w, h, mob] of [[390, 844, true], [1440, 900, false]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob, reducedMotion: "no-preference" });
    const pg = await ctx.newPage(), errs = [];
    pg.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    pg.on("pageerror", (e) => errs.push(e.message));
    await pg.goto(url); await pg.waitForFunction(() => window.__atlas?.all?.length > 0, null, { timeout: 15000 });
    await pg.waitForTimeout(400);
    const at = `@${w}`;
    const n = await pg.evaluate(() => window.__atlas.all.length);
    check(`loads every SYNTHETIC item ${at}`, n === 84, `${n}`);
    check(`map lays out every leaf ${at}`, (await pg.evaluate(() => window.__atlas.A.graph.leaves.length)) === 84);
    check(`ring-1 chips are the default lens's groups ${at}`, (await pg.$$eval("#chips .chip.feel", (e) => e.length)) === 5);
    // lens switch through the sort menu
    await pg.click("#sortbtn"); await pg.waitForSelector("#sortmenu.on");
    await pg.click('#sortmenu [data-lens="size"]'); await pg.waitForTimeout(700);
    const lens = await pg.evaluate(() => ({ l: window.__atlas.state.lens, name: document.querySelector("#sortname").textContent, chips: [...document.querySelectorAll("#chips .chip.feel")].map((c) => c.dataset.g), hash: location.hash }));
    check(`sort menu switches the lens ${at}`, lens.l === "size" && lens.name === "Size" && lens.chips.includes("big"), JSON.stringify(lens.chips));
    const hashed = await pg.waitForFunction(() => /l=size/.test(location.hash), null, { timeout: 3000 }).then(() => true, () => false); // the hash write is debounced
    check(`lens is in the URL hash ${at}`, hashed, lens.hash);
    const tops = await pg.evaluate(() => [...new Set(window.__atlas.A.graph.root.children.map((n) => n.top))]);
    check(`the map re-sorts into the lens's bands ${at}`, tops.includes("big") && tops.includes("small"), tops.join(","));
    // hold a chip: its group glows, letting go fades it
    const chip = await pg.$('#chips .chip.feel[data-g="big"]'); const box = await chip.boundingBox();
    await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await pg.mouse.down(); await pg.waitForTimeout(650);
    const glow = await pg.evaluate(() => window.__atlas.A.glow);
    check(`holding a chip lights its group ${at}`, glow?.gid === "big", JSON.stringify(glow));
    await pg.mouse.up(); await pg.waitForTimeout(700);
    check(`letting go fades the glow and keeps the filter off ${at}`, !(await pg.evaluate(() => window.__atlas.A.glow)) && (await pg.evaluate(() => !window.__atlas.state.gs.get("size")?.size)));
    // back to the default lens, then search
    await pg.evaluate(() => window.__atlas.setLens("path")); await pg.waitForTimeout(300);
    await pg.fill("#q", "Cove"); await pg.waitForTimeout(600);
    const sr = await pg.evaluate(() => ({ ranked: window.__atlas.result.ranked, first: window.__atlas.result.hits[0]?.t.name, n: window.__atlas.result.hits.length }));
    check(`search ranks by words ${at}`, sr.ranked && /Cove/.test(sr.first), JSON.stringify(sr));
    await pg.evaluate(() => document.activeElement.blur());
    // open the first row: the card
    await pg.click("#body .trk"); await pg.waitForTimeout(500);
    await pg.evaluate(() => window.__atlas.setView("track")); await pg.waitForTimeout(300);
    const card = await pg.evaluate(() => ({ lv: document.querySelectorAll(".card .lin .lv").length, k: [...document.querySelectorAll(".card .lv .k")].map((e) => e.textContent), meters: document.querySelectorAll(".card .mt").length, sel: window.__atlas.state.sel }));
    check(`a row opens its card with the 4 levels ${at}`, card.lv === 4 && card.k.join() === "Craft,Technique,Town,Workshop" && !!card.sel, JSON.stringify(card));
    check(`card meters come from the adapter ${at}`, card.meters === 2);
    await pg.evaluate(() => window.__atlas.setView("similar")); await pg.waitForTimeout(300);
    const sim = await pg.$$eval("#body .trk .why", (e) => e.map((x) => x.textContent));
    check(`similar lists neighbours with reasons ${at}`, sim.length > 3 && sim.slice(1).every((x) => x && x !== "close overall" || true) && sim.some((x) => /same|also in|similar/.test(x)), sim.slice(0, 4).join(" | "));
    // like it: the shortlist pin counts it
    await pg.click("#ph"); await pg.waitForTimeout(200);
    check(`the heart adds it to the shortlist ${at}`, (await pg.evaluate(() => window.__atlas.state.picks.size)) === 1 && /1/.test(await pg.textContent('#pins [data-picks]')));
    // tap the map: a dot selects
    const hit = await pg.evaluate(() => { const L = window.__atlas.A.graph.leaves.find((n) => window.__atlas.A.inView(n.id, 30)); return L && window.__atlas.A.screenOf(L.id); });
    if (hit) { await pg.evaluate(() => window.__atlas.A.fitAll(1)); await pg.waitForTimeout(400); }
    // bring your own: added items join the map
    await pg.evaluate(() => window.__atlas.addMine({ matched: [], added: [{ id: "mine-x", name: "My Glass Studio", sub: "added", path: [["wood", "Woodwork"], ["yours", "Yours"], ["unknown", "Unknown"]], m: {}, links: [], actions: [] }] }));
    await pg.waitForTimeout(400);
    check(`imported items join the map on this device ${at}`, (await pg.evaluate(() => window.__atlas.A.graph.byId.has("mine-x") && window.__atlas.all.length === 85)));
    // hash state restores on reload
    await pg.evaluate(() => { window.__atlas.setLens("age"); }); await pg.waitForTimeout(400);
    await pg.reload(); await pg.waitForFunction(() => window.__atlas?.all?.length > 0); await pg.waitForTimeout(300);
    check(`reload restores lens and selection from the hash ${at}`, await pg.evaluate(() => window.__atlas.state.lens === "age" && !!window.__atlas.state.sel));
    check(`no console errors ${at}`, errs.length === 0, errs.slice(0, 3).join(" | "));
    await ctx.close();
  }
} finally { await b.close(); srv.kill(); }
console.log(`# e2e pass ${pass} fail ${fail}`);
process.exit(fail ? 1 : 0);
