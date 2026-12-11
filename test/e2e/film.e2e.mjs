// Headless frame-stability e2e on the SYNTHETIC demo with ?film=1: the checks a captured film (or a TV) depends on.
// Measures live, per animation frame: the Tree switch never draws an un-fitted frame, a filter toggle never re-fades
// rows that were already on screen, and window.__atlasWaitSettled() reports a quiet page. Usage: npm run e2e
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "atlas-film-e2e-"));
execFileSync("node", [join(root, "examples/demo/build.mjs")]);
execFileSync("node", [join(root, "tools/bundle.mjs"), join(root, "examples/demo"), out]);
const port = 8900 + Math.floor(Math.random() * 90);
const srv = spawn("node", [join(root, "tools/serve.mjs"), out, String(port)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "ok" : "FAIL"} - ${name}${extra ? " · " + extra : ""}`); ok ? pass++ : fail++; };
const b = await chromium.launch();
try {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" });
  const pg = await ctx.newPage(), errs = [];
  pg.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  pg.on("pageerror", (e) => errs.push(e.message));
  await pg.goto(`http://127.0.0.1:${port}/?film=1`);
  await pg.waitForFunction(() => window.__atlas?.all?.length > 0, null, { timeout: 15000 });
  check("film mode marks the page", await pg.evaluate(() => document.documentElement.classList.contains("film")));
  const s0 = await pg.evaluate(() => window.__atlasWaitSettled());
  check("__atlasWaitSettled resolves once the intro settles", !s0.timedOut && s0.animating === false && s0.frames > 0, JSON.stringify(s0));
  check("film probe reports layout and hover", "layoutMode" in s0 && "hoverId" in s0 && s0.layoutMode === "radial", s0.layoutMode);

  // Tree switch: on every frame, sample the leaves' on-screen extent and the canvas ink (share of lit pixels and
  // their bounding width, read from a 160x100 downscale). A fitted morph never grows past its two ends; the old
  // un-fitted switch drew the new layout at the old zoom, so ink spread to the full viewport and grew mid-tween.
  const tr = await pg.evaluate(() => new Promise((done) => {
    const A = window.__atlas.A, W = innerWidth, H = innerHeight;
    const cv = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const off = document.createElement("canvas"); off.width = 160; off.height = 100;
    const o = off.getContext("2d", { willReadFrequently: true });
    const ext = () => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const n of A.graph.leaves) { const p = A.screenOf(n.id); if (!p) continue; x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
      return Math.max((x1 - x0) / W, (y1 - y0) / H);
    };
    const ink = () => {
      o.clearRect(0, 0, 160, 100); o.drawImage(cv, 0, 0, 160, 100);
      const d = o.getImageData(0, 0, 160, 100).data;
      let x0 = 160, x1 = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40 && d[i] + d[i + 1] + d[i + 2] > 60) { n++; const x = (i / 4) % 160; if (x < x0) x0 = x; if (x > x1) x1 = x; }
      return { n: n / 16000, w: n ? (x1 - x0) / 160 : 0 };
    };
    const xs = [ext()], inks = [];
    A.setLayoutMode("tree", true); // the demo adapter offers radial only, so drive the renderer directly
    let i = 0;
    const tick = () => { xs.push(ext()); inks.push(ink()); if (++i < 70) requestAnimationFrame(tick); else done({ xs, inks }); };
    requestAnimationFrame(tick);
  }));
  const ex = tr.xs, a = ex[0], z = ex[ex.length - 1], hi = Math.max(a, z) * 1.02;
  const worst = Math.max(...ex), jumps = ex.slice(1).map((v, i) => Math.abs(v - ex[i]));
  check("Tree switch: no frame places leaves wider than the fitted start or end", worst <= hi, `start ${a.toFixed(3)} end ${z.toFixed(3)} worst ${worst.toFixed(3)}`);
  check("Tree switch: no 1-frame jump in leaf extent", Math.max(...jumps) < 0.12, `max step ${Math.max(...jumps).toFixed(3)}`);
  const ink0 = tr.inks[0].n, inkMax = Math.max(...tr.inks.map((x) => x.n)), wMax = Math.max(...tr.inks.map((x) => x.w));
  check("Tree switch: drawn ink never grows after the first frame", inkMax <= ink0 * 1.05, `first ${ink0.toFixed(3)} max ${inkMax.toFixed(3)}`);
  check("Tree switch: drawing never spills to the full viewport width", wMax < 0.95, `widest ${wMax.toFixed(2)}`);
  const s1 = await pg.evaluate(() => window.__atlasWaitSettled());
  check("settles in Tree", !s1.timedOut && s1.layoutMode === "tree", JSON.stringify(s1));
  await pg.evaluate(() => window.__atlas.A.setLayoutMode("radial", true));
  await pg.evaluate(() => window.__atlasWaitSettled());

  // Filter toggle: rows already listed when the chip is pressed keep still (no re-run of the rise entrance, never
  // below full opacity); only rows that join the list rise, at most 14 of them. Clicked in-page so no frame is missed.
  const g = await pg.$eval("#chips .chip.feel", (e) => e.dataset.g);
  for (const step of ["on", "off"]) {
    const r = await pg.evaluate((g) => new Promise((done) => {
      const kept = new Set([...document.querySelectorAll("#body .trk[data-id]")].map((e) => e.dataset.id)), lows = [];
      document.querySelector(`#chips .chip.feel[data-g="${g}"]`).click();
      let f = 0;
      const tick = () => {
        for (const el of document.querySelectorAll("#body .trk[data-id]")) {
          if (!kept.has(el.dataset.id)) continue;
          const op = +getComputedStyle(el).opacity;
          if (op < 0.99) lows.push({ f, id: el.dataset.id, op: +op.toFixed(3), q: el.classList.contains("q") });
        }
        if (++f < 30) requestAnimationFrame(tick);
        else {
          const all = [...document.querySelectorAll("#body .trk[data-id]")];
          done({ lows, n: all.length, kept: all.filter((e) => kept.has(e.dataset.id)).length, rising: all.filter((e) => !e.classList.contains("q") && !kept.has(e.dataset.id)).length });
        }
      };
      tick();
    }), g);
    check(`filter ${step}: rows already on screen never fade`, r.lows.length === 0 && r.kept > 0, `${r.n} rows, ${r.kept} kept, ${r.lows.length} faded samples ${JSON.stringify(r.lows.slice(0, 3))}`);
    check(`filter ${step}: only entering rows rise, capped`, r.rising <= 14, `${r.rising} rising`);
    await pg.evaluate(() => window.__atlasWaitSettled());
  }
  const s2 = await pg.evaluate(() => window.__atlasWaitSettled());
  check("settles after the filter toggle", !s2.timedOut, JSON.stringify(s2));

  // Inspect: the drawer title is the anchor the eye lands on when a node opens. It used to restart its entrance
  // from opacity 0, so the first frame after a select showed an empty header. Sample it on every frame.
  const ins = await pg.evaluate(() => new Promise((done) => {
    const api = window.__atlas, ids = api.all.slice(0, 2).map((t) => t.id), pt = document.querySelector("#pt"), ops = [];
    let f = 0, k = 0;
    const tick = () => {
      if (f === 0 || f === 25) api.select(ids[k++], { fly: true });
      ops.push(+getComputedStyle(pt).opacity);
      if (++f < 50) requestAnimationFrame(tick); else done({ ops, text: pt.textContent });
    };
    tick();
  }));
  const ptMin = Math.min(...ins.ops);
  check("inspect: the drawer title never drops to blank", ptMin >= 0.3 && ins.text.length > 0, `min opacity ${ptMin.toFixed(3)}`);
  await pg.evaluate(() => window.__atlasWaitSettled());
  const loops = await pg.evaluate(() => document.getAnimations().filter((x) => x.playState === "running" && x.effect?.getComputedTiming?.().endTime === Infinity).length);
  check("film mode holds looping decorations still", loops === 0, `${loops} running loops`);
  check("no console errors", errs.length === 0, errs.slice(0, 3).join(" | "));
  await ctx.close();
} finally { await b.close(); srv.kill(); }
console.log(`# film e2e pass ${pass} fail ${fail}`);
process.exit(fail ? 1 : 0);
