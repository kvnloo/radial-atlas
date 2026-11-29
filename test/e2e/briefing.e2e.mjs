// Headless e2e for the briefing contract on the SYNTHETIC briefing example: no media transport, the portfolio table
// (sort, filter, row -> briefing), the briefing page and its deep link, and the ask panel streaming from a FAKE
// z0bridge through tools/serve.mjs --ask-upstream (mid-stream, done, stop, global ask, offline).
// Usage: node test/e2e/briefing.e2e.mjs [--shots <dir>]   (exits non-zero on the first failed check)
import { chromium } from "playwright";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : null;
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "atlas-brief-e2e-")), out = join(tmp, "site");
execFileSync("node", [join(root, "examples/demo/build.mjs")]);
execFileSync("node", [join(root, "tools/bundle.mjs"), join(root, "examples/briefing"), out]);
mkdirSync(join(out, "data"), { recursive: true }); cpSync(join(root, "examples/demo/data/atlas.json"), join(out, "data/atlas.json"));
const TOKEN = "fake-z0bridge-token-" + Math.random().toString(16).slice(2);
const tok = join(tmp, "token"); writeFileSync(tok, TOKEN + "\n"); chmodSync(tok, 0o600);

// FAKE z0bridge: a session per POST, an answer streamed in slow chunks; cancel ends the stream.
const seen = { sessions: 0, turns: [], cancels: 0, badAuth: 0 }, live = new Map();
const ANSWER = ["**Short answer:** ", "it is a SYNTHETIC workshop.\n\n", "- size and age come from `data/atlas.json`\n", "- nothing else is in the data"];
const fake = createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const j = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  if (req.url === "/v1/health") return j(200, { ok: true });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) { seen.badAuth++; return j(401, { error: { code: "unauthorized", message: "no" } }); }
  if (req.url === "/v1/sessions") { seen.sessions++; return j(201, { id: "local-" + seen.sessions }); }
  if (/\/turns$/.test(req.url)) { seen.turns.push(JSON.parse(raw).text); return j(202, { turnId: "t" + seen.turns.length }); }
  const ev = req.url.match(/^\/v1\/turns\/(t\d+)\/events$/);
  if (ev) {
    res.writeHead(200, { "content-type": "text/event-stream" }); live.set(ev[1], res);
    const send = (type, d) => !res.writableEnded && res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    send("status", { text: "running" }); send("tool", { title: "read data/atlas.json" });
    for (const [i, s] of ANSWER.entries()) { await new Promise((ok) => setTimeout(ok, 700)); if (res.writableEnded) return; send("delta", { text: s }); if (i === 0) send("status", { text: "thinking" }); }
    send("done", { stopReason: "end_turn" }); return res.end();
  }
  if (/\/cancel$/.test(req.url)) { seen.cancels++; const r = live.get(req.url.split("/")[3]); if (r && !r.writableEnded) { r.write(`event: done\ndata: {"type":"done","stopReason":"cancelled"}\n\n`); r.end(); } return j(202, {}); }
  j(404, { error: { code: "not_found", message: "nope" } });
});
await new Promise((ok) => fake.listen(0, "127.0.0.1", ok));
const up = `http://127.0.0.1:${fake.address().port}`;
const port = 8700 + Math.floor(Math.random() * 90), offPort = port + 100;
const srv = spawn("node", [join(root, "tools/serve.mjs"), out, String(port), "--noun", "workshop", "--ask-upstream", up, "--ask-token-file", tok, "--ask-profile", "fake", "--ask-title", "Workshop Briefings", "--ask-log", join(tmp, "ask.log")], { stdio: "ignore" });
const off = spawn("node", [join(root, "tools/serve.mjs"), out, String(offPort), "--noun", "workshop"], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 700));
const url = `http://127.0.0.1:${port}/`;
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "ok" : "FAIL"} - ${name}${extra ? " · " + extra : ""}`); ok ? pass++ : fail++; };
const shot = async (pg, name) => { if (shots) { mkdirSync(shots, { recursive: true }); await pg.screenshot({ path: join(shots, name + ".png") }); } };
const b = await chromium.launch();
try {
  for (const [w, h, mob] of [[390, 844, true], [1440, 900, false]]) {
    const at = `@${w}`, ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mob, hasTouch: mob });
    const pg = await ctx.newPage(), errs = [], media = [];
    pg.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
    pg.on("pageerror", (e) => errs.push(e.message));
    pg.on("request", (r) => { if (r.resourceType() === "media" || /\.(mp3|m4a|wav)(\?|$)/.test(r.url())) media.push(r.url()); });
    await pg.goto(url); await pg.waitForFunction(() => window.__atlas?.all?.length > 0, null, { timeout: 15000 }); await pg.waitForTimeout(500);
    // no transport at all
    const tr = await pg.evaluate(() => ["#pp", "#pv", "#pn", "#pr", "#pc", ".scrub", "#tc"].filter((s) => document.querySelector(s)));
    check(`no play/pause, prev/next, radio, cast or scrub ${at}`, tr.length === 0, tr.join(","));
    check(`tabs are the adapter's ${at}`, (await pg.$$eval("#views [data-view]", (e) => e.map((x) => x.dataset.view).join())) === "track,portfolio,library,ask");
    // portfolio is home
    const pf = await pg.evaluate(() => ({ view: window.__atlas.state.view, rows: document.querySelectorAll(".pft .pfr").length, groups: [...document.querySelectorAll(".pft .pfh small")].map((e) => +e.textContent) }));
    check(`portfolio lists every item, grouped by ring 1 with counts ${at}`, pf.view === "portfolio" && pf.rows === 84 && pf.groups.length === 5 && pf.groups.reduce((a, b) => a + b, 0) === 84, JSON.stringify(pf));
    const col = async (i) => pg.$$eval(`.pft tbody.pfg:first-of-type .pfr`, (rs, i) => rs.map((r) => +r.children[i].textContent), i);
    const desc = await col(3);
    check(`default sort: People, high first ${at}`, desc.every((v, i) => !i || desc[i - 1] >= v), desc.slice(0, 6).join(","));
    await shot(pg, `home-${w}`);
    // tap a dot on the map: its briefing opens in the sheet (side panel on desktop) with the links block on top
    // at the overview zoom a tap lands on a group label; zoom in (as a person would) until a dot itself is tappable
    const findDot = () => pg.evaluate(() => { const A = window.__atlas.A, top = document.querySelector("#sheet").getBoundingClientRect(), bar = document.querySelector(".top").getBoundingClientRect().bottom;
      const ok = (p) => p && p.y > bar + 24 && p.x > 12 && p.x < innerWidth - 12 && (innerWidth >= 900 ? p.x < top.left - 12 : p.y < top.top - 24);
      const c = document.querySelector("#atlas").getBoundingClientRect();
      for (const n of A.graph.leaves) { const p = A.screenOf(n.id); if (ok(p && { x: p.x + c.left, y: p.y + c.top }) && A.hitAt(p.x, p.y)?.id === n.id) return { id: n.id, x: p.x + c.left, y: p.y + c.top }; } return null; });
    let dot = await findDot();
    for (let i = 0; !dot && i < 5; i++) {
      await pg.evaluate(() => { const A = window.__atlas.A, n = A.graph.leaves[0]; A.flyCam({ x: n.vx, y: n.vy, s: A.cam.s * 2 }, 200); }); await pg.waitForTimeout(500); dot = await findDot();
    }
    if (dot) { await pg.mouse.click(dot.x, dot.y); await pg.waitForTimeout(900); }
    const dt = await pg.evaluate(() => ({ view: window.__atlas.state.view, sel: window.__atlas.state.sel, snap: document.querySelector("#sheet").dataset.snap, path: location.pathname,
      first: document.querySelector(".bpage .bsec")?.className, prim: [...document.querySelectorAll(".bpage .b-links .lprim .lbtn")].map((a) => [a.textContent, a.target, a.rel].join("|")),
      linksTop: document.querySelector(".bpage .b-links")?.getBoundingClientRect().top, vh: innerHeight }));
    check(`tapping a dot opens its briefing in the sheet, links block first ${at}`, !!dot && dt.view === "track" && dt.sel === dot.id && /b-links/.test(dt.first ?? "") && (mob ? dt.snap === "half" : dt.snap === "side"), JSON.stringify(dt).slice(0, 300));
    check(`primary link buttons: website and demo open in a new tab ${at}`, dt.prim.length === 2 && /^Website ↗.*\|_blank\|noopener$/.test(dt.prim[0]) && /^Live demo ↗.*\|_blank\|noopener$/.test(dt.prim[1]), dt.prim.join(" ; "));
    check(`the links block is visible without scrolling ${at}`, dt.linksTop != null && dt.linksTop < dt.vh - 60, `${dt.linksTop} of ${dt.vh}`);
    await shot(pg, `dot-${w}`);
    const grp = await pg.evaluate(() => ({ groups: [...document.querySelectorAll(".bpage .b-links .lgrp h4")].map((h) => h.textContent), badges: [...document.querySelectorAll(".bpage .b-links .lbadge")].map((e) => e.textContent), more: document.querySelectorAll(".bpage .b-links details.bmore").length, bad: document.querySelectorAll('.bpage a[href^="javascript"]').length }));
    check(`grouped artifacts with kind labels, badges, fold and no unsafe links ${at}`, grp.groups.join() === "Films1,Documents4" && grp.badges.join() === "protected,medium confidence" && grp.more === 1 && grp.bad === 0, JSON.stringify(grp));
    // back home for the portfolio checks
    await pg.evaluate(() => window.__atlas.setView("portfolio")); await pg.waitForTimeout(300);
    if (mob) { await pg.evaluate(() => window.__atlas.sheetTo("full")); await pg.waitForTimeout(700); }
    await shot(pg, `portfolio-${w}`);
    await pg.click('.pft [data-pfsort="size"]'); await pg.waitForTimeout(200);
    const asc = await col(3), sorted = await pg.$eval('.pft th[aria-sort="ascending"]', (e) => !!e).catch(() => false);
    check(`tapping the header flips the sort ${at}`, sorted && asc.every((v, i) => !i || asc[i - 1] <= v), asc.slice(0, 6).join(","));
    await pg.evaluate(() => document.querySelector("#chips .chip.feel").click()); await pg.waitForTimeout(500);
    const fr = await pg.evaluate(() => ({ rows: document.querySelectorAll(".pft .pfr").length, groups: document.querySelectorAll(".pft .pfh").length, view: window.__atlas.state.view, map: window.__atlas.A.graph.leaves.length }));
    check(`a chip filters the portfolio like the map ${at}`, fr.view === "portfolio" && fr.groups === 1 && fr.rows === fr.map && fr.rows < 84, JSON.stringify(fr));
    await pg.evaluate(() => document.querySelector("#chips .chip.feel.on").click()); await pg.waitForTimeout(400);
    // a row opens the briefing and flies the map
    const first = await pg.$eval(".pft .pfr", (r) => r.dataset.pf);
    await pg.click(".pft .pfr"); await pg.waitForTimeout(700);
    const br = await pg.evaluate(() => ({ view: window.__atlas.state.view, sel: window.__atlas.state.sel, h2: document.querySelector(".bpage .bhd h2")?.textContent, secs: [...document.querySelectorAll(".bpage .bsec")].map((s) => [...s.classList].find((c) => c.startsWith("b-")) ?? "ask"), path: location.pathname, focus: window.__atlas.A.focusId }));
    check(`a row opens its briefing page ${at}`, br.view === "track" && br.sel === first && !!br.h2 && br.focus === first, JSON.stringify(br).slice(0, 200));
    check(`briefing sections in the adapter's order, ask placed ${at}`, br.secs.join() === "b-links,b-strip,b-status,b-callout,ask,b-rows,b-list,b-timeline,b-meters,b-table", br.secs.join());
    const pathOk = await pg.waitForFunction(() => /^\/workshop\/[a-z0-9-]+$/.test(location.pathname), null, { timeout: 3000 }).then(() => true, () => false);
    check(`the URL is the pretty /workshop/<slug> link ${at}`, pathOk, await pg.evaluate(() => location.pathname));
    const deep = await pg.evaluate(() => location.pathname);
    const ov = await pg.evaluate(() => { const B = document.querySelector("#body"); return { sw: B.scrollWidth, cw: B.clientWidth, sheet: document.querySelector("#sheet").getBoundingClientRect().width }; });
    check(`the briefing never scrolls sideways ${at}`, ov.sw <= ov.cw + 1, JSON.stringify(ov));
    if (!mob) check(`desktop: the briefing panel is reading width ${at}`, ov.sheet >= 640, String(ov.sheet));
    await shot(pg, `briefing-${w}`);
    // ask: mid-stream, then done
    await pg.fill(".bpage .aform textarea", "What is it?"); await pg.press(".bpage .aform textarea", "Enter");
    await pg.waitForSelector(".bpage .qa.asking .aa b", { timeout: 6000 });
    const mid = await pg.evaluate(() => { const B = document.querySelector("#body"), q = document.querySelector(".bpage .qa"); return { stop: !!document.querySelector(".bpage [data-askstop]"), ta: document.querySelector(".bpage .aform textarea").disabled, txt: q.querySelector(".aa").textContent,
      fits: B.scrollWidth <= B.clientWidth + 1 && q.getBoundingClientRect().right <= B.getBoundingClientRect().right + 1, stacked: q.querySelector(".aq").getBoundingClientRect().bottom <= q.querySelector(".aa").getBoundingClientRect().top + 1 }; });
    check(`mid-stream: partial answer, Stop shown, box locked ${at}`, mid.stop && mid.ta && /Short answer/.test(mid.txt), JSON.stringify(mid));
    check(`mid-stream: the answer stacks under the question and never widens the panel ${at}`, mid.fits && mid.stacked, JSON.stringify(mid));
    await pg.evaluate(() => document.querySelector(".bpage .ask").scrollIntoView({ block: "start" })); await shot(pg, `ask-mid-${w}`);
    await pg.waitForSelector(".bpage .qa:not(.asking) .as", { timeout: 8000 });
    const done = await pg.evaluate(() => ({ meta: document.querySelector(".bpage .qa .as").textContent, li: document.querySelectorAll(".bpage .qa .aa li").length, code: document.querySelector(".bpage .qa .aa code")?.textContent }));
    check(`done: formatted answer with timing ${at}`, /answered in \d+ s/.test(done.meta) && done.li === 2 && done.code === "data/atlas.json", JSON.stringify(done));
    await shot(pg, `ask-done-${w}`);
    // stop
    const c0 = seen.cancels;
    await pg.fill(".bpage .aform textarea", "And again?"); await pg.press(".bpage .aform textarea", "Enter");
    await pg.waitForSelector(".bpage [data-askstop]"); await pg.waitForTimeout(900); await pg.click(".bpage [data-askstop]");
    await pg.waitForFunction(() => /stopped/.test(document.querySelectorAll(".bpage .qa .as")[1]?.textContent ?? ""), null, { timeout: 4000 }).catch(() => {});
    for (let i = 0; i < 40 && seen.cancels === c0; i++) await pg.waitForTimeout(50);
    const st = await pg.evaluate(() => ({ s: document.querySelectorAll(".bpage .qa .as")[1]?.textContent, ta: document.querySelector(".bpage .aform textarea").disabled }));
    check(`Stop ends the answer and cancels upstream ${at}`, /stopped/.test(st.s ?? "") && !st.ta && seen.cancels > c0, JSON.stringify(st));
    // global ask
    await pg.click('#views [data-view="ask"]'); await pg.waitForTimeout(300);
    await pg.fill(".gask .aform textarea", "Which towns?"); await pg.press(".gask .aform textarea", "Enter");
    await pg.waitForSelector(".gask .qa:not(.asking) .as", { timeout: 9000 });
    check(`the global ask answers about everything ${at}`, /answered/.test(await pg.textContent(".gask .qa .as")) && seen.turns.some((t) => /## Scope\nThe whole Workshop Briefings/.test(t)));
    // a deep link opens straight to the briefing
    const p2 = await ctx.newPage(); p2.on("pageerror", (e) => errs.push(e.message));
    await p2.goto(`http://127.0.0.1:${port}${deep}`); await p2.waitForFunction(() => window.__atlas?.state?.sel, null, { timeout: 15000 }); await p2.waitForTimeout(600);
    const dl = await p2.evaluate(() => ({ view: window.__atlas.state.view, h2: !!document.querySelector(".bpage .bhd h2"), snap: document.querySelector("#sheet").dataset.snap }));
    check(`deep link ${deep} opens the map with the briefing sheet open ${at}`, dl.view === "track" && dl.h2 && (mob ? dl.snap === "half" : dl.snap === "side"), JSON.stringify(dl));
    await p2.close();
    // offline: a server without --ask-upstream
    const p3 = await ctx.newPage(); p3.on("pageerror", (e) => errs.push(e.message));
    await p3.goto(`http://127.0.0.1:${offPort}${deep}`); await p3.waitForFunction(() => window.__atlas?.state?.sel, null, { timeout: 15000 });
    const offl = await p3.waitForSelector(".bpage .aoff", { timeout: 5000 }).then(() => p3.evaluate(() => ({ t: document.querySelector(".aoff b").textContent, ta: document.querySelector(".bpage .aform textarea").disabled })), () => null);
    check(`no agent behind the server: 'Ask is offline', box disabled ${at}`, offl?.t === "Ask is offline" && offl.ta, JSON.stringify(offl));
    await p3.close();
    check(`no media requests ${at}`, media.length === 0, media.slice(0, 2).join(" "));
    check(`no console errors ${at}`, errs.length === 0, errs.slice(0, 3).join(" | "));
    await ctx.close();
  }
  const html = await (await fetch(url)).text();
  check("the token is never served", !html.includes(TOKEN) && seen.badAuth === 0);
} finally { await b.close(); srv.kill(); off.kill(); fake.close(); }
console.log(`# briefing e2e pass ${pass} fail ${fail}`);
process.exit(fail ? 1 : 0);
