// Quick look: load a bundled atlas at phone and desktop size, print console errors and what loaded.
// Usage: node test/e2e/smoke.mjs <url> <png-prefix>
import { chromium } from "playwright";
const url = process.argv[2], out = process.argv[3];
const b = await chromium.launch();
for (const [w, h, mob] of [[390, 844, true], [1440, 900, false]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: mob, hasTouch: mob });
  const pg = await ctx.newPage(); const errs = [];
  pg.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errs.push(m.type() + ": " + m.text()); });
  pg.on("pageerror", (e) => errs.push("pageerror: " + e.message));
  await pg.goto(url); await pg.waitForTimeout(2500);
  await pg.screenshot({ path: `${out}-${w}.png` });
  console.log(w, JSON.stringify(errs).slice(0, 1500));
  console.log(await pg.evaluate(() => ({ n: window.__atlas?.all.length, hits: window.__atlas?.result.hits.length, count: document.querySelector("#count")?.textContent })));
  await ctx.close();
}
await b.close();
