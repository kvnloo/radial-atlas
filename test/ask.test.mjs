// The ask panel: SSE reading, safe answer formatting, and the /api/ask proxy (tools/ask-bridge.mjs + serve.mjs)
// against a fake z0bridge: auth added on the proxy hop only, token never echoed, error mapping, SSE relay, limits.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, statSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sseReader, formatAnswer } from "../src/ui/ask.js";
import { createAskHandler, loopbackUrl } from "../tools/ask-bridge.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "tok-0123456789abcdef-SECRET";

test("sseReader joins split chunks and parses JSON data", () => {
  const push = sseReader();
  assert.deepEqual(push("event: delta\ndata: {\"te"), []);
  assert.deepEqual(push("xt\":\"hi\"}\n\n: keepalive\n\nevent: done\r\ndata: {}\r\n\r\n"), [{ event: "delta", data: { text: "hi" } }, { event: "done", data: {} }]);
  assert.deepEqual(push("data: plain words\n\n"), [{ event: "message", data: "plain words" }]);
});

test("formatAnswer escapes everything and only adds its own marks", () => {
  const h = formatAnswer("**Hold** list <script>x</script>\n\n- one `a<b`\n- [src](https://example.com/x) [bad](javascript:alert(1))\n1. first");
  assert.ok(!h.includes("<script>"), h);
  assert.match(h, /<b>Hold<\/b> list &lt;script&gt;/);
  assert.match(h, /<ul><li>one <code>a&lt;b<\/code><\/li><li><a href="https:\/\/example.com\/x"/);
  assert.ok(!/href="javascript/.test(h), h);
  assert.match(h, /<ol><li>first<\/li><\/ol>/);
});

test("loopbackUrl accepts only loopback http", () => {
  for (const ok of ["http://127.0.0.1:4787", "http://localhost:1", "http://[::1]:4787", "http://127.9.0.1/"]) assert.ok(loopbackUrl(ok), ok);
  for (const bad of ["https://127.0.0.1:4787", "http://100.64.1.2:4787", "http://studio.ts.net:4787", "http://0.0.0.0:1", "nope"]) assert.ok(!loopbackUrl(bad), bad);
  assert.throws(() => createAskHandler({ upstream: "http://10.0.0.1:4787", token: TOKEN }), /loopback/);
  assert.throws(() => createAskHandler({ upstream: "http://127.0.0.1:4787", token: "short" }), /token/);
});

// A fake z0bridge speaking API v1. mode per turn text: "ERR <code>" -> error event; "SLOW" -> streams forever until cancelled.
function fakeBridge({ health = true } = {}) {
  const seen = { sessions: [], turns: [], cancels: [], auth: new Set(), raw: [] };
  const live = new Map();
  const srv = createServer(async (req, res) => {
    let raw = ""; for await (const c of req) raw += c; seen.raw.push(raw);
    const j = (s, b) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
    if (req.url === "/v1/health") return health ? j(200, { ok: true, name: "z0bridge", version: "0.1.0", api: "v1" }) : j(503, { error: { code: "down", message: "down" } });
    seen.auth.add(req.headers.authorization);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return j(401, { error: { code: "unauthorized", message: `Bearer token required, you sent ${req.headers.authorization}` } });
    if (req.method === "POST" && req.url === "/v1/sessions") { const b = JSON.parse(raw); seen.sessions.push(b); return j(201, { id: "local-s" + seen.sessions.length, ...b }); }
    const m = req.url.match(/^\/v1\/sessions\/hermes\/([^/]+)\/([^/]+)\/turns$/);
    if (m) {
      const text = JSON.parse(raw).text; seen.turns.push({ profile: m[1], sid: m[2], text });
      if (m[2] === "local-gone") return j(404, { error: { code: "session_not_found", message: "Unknown session" } });
      if (/BUSY/.test(text)) return j(409, { error: { code: "turn_in_flight", message: `token ${TOKEN} leaked into a message` } });
      return j(202, { turnId: "t" + seen.turns.length });
    }
    const ev = req.url.match(/^\/v1\/turns\/(t\d+)\/events$/);
    if (ev) {
      const text = seen.turns[+ev[1].slice(1) - 1].text;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const w = (seq, type, data) => res.write(`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({ type, seq, ...data })}\n\n`);
      w(1, "status", { text: "running" });
      w(2, "tool", { toolCallId: "c1", title: "read crm/accounts.csv" });
      const err = text.match(/ERR (\w+)/);
      if (err) { w(3, "error", { code: err[1], message: `raw upstream detail ${TOKEN}` }); return res.end(); }
      if (/SLOW/.test(text)) { w(3, "delta", { text: "partial " }); live.set(ev[1], res); return; }
      w(3, "delta", { text: "It is on " }); w(4, "delta", { text: "**Hold**." });
      w(5, "done", { stopReason: "end_turn" }); return res.end();
    }
    const c = req.url.match(/^\/v1\/turns\/(t\d+)\/cancel$/);
    if (c) { seen.cancels.push(c[1]); const r = live.get(c[1]); if (r) { r.write(`event: done\ndata: {"type":"done","stopReason":"cancelled"}\n\n`); r.end(); } return j(202, { id: c[1], state: "cancelled" }); }
    j(404, { error: { code: "not_found", message: "nope" } });
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, seen, url: `http://127.0.0.1:${srv.address().port}` })));
}
async function site(handler) {
  const srv = createServer(async (req, res) => { if (!(await handler(req, res))) { res.writeHead(404); res.end(); } });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}
const events = (txt) => sseReader()(txt).map((e) => [e.event, e.data]);
const post = (url, body, headers = {}) => fetch(`${url}/api/ask`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("proxy: one session per item, briefing + rules + refs on the first turn only, events relayed", async () => {
  const B = await fakeBridge(), logs = [];
  const S = await site(createAskHandler({ upstream: B.url, token: TOKEN, profile: "tek", cwd: "/repo", preamble: "The data is in data/atlas.json.", title: "Company Atlas", log: (ev, f) => logs.push({ ev, ...f }) }));
  try {
    const ask = (q, extra) => post(S.url, { id: "acme", name: "Acme", question: q, context: "Outreach list: Hold", refs: ["crm/accounts.csv:12", "vault/01-CRM/Accounts/acme.md"] }, extra);
    const r1 = await ask("Which list?");
    assert.equal(r1.status, 200); assert.match(r1.headers.get("content-type"), /event-stream/);
    const body1 = await r1.text(), e1 = events(body1);
    assert.equal(e1.filter(([k]) => k === "delta").map(([, d]) => d.text).join(""), "It is on **Hold**.");
    assert.ok(e1.some(([k, d]) => k === "status" && /checking: read crm/.test(d.text)));
    assert.equal(e1.at(-1)[0], "done"); assert.equal(typeof e1.at(-1)[1].ms, "number");
    await (await ask("And why?")).text();
    assert.equal(B.seen.sessions.length, 1, "follow-up reuses the session");
    const { title: t0, ...s0 } = B.seen.sessions[0];
    assert.deepEqual(s0, { harness: "hermes", profile: "tek", cwd: "/repo" });
    // Hermes refuses a title another session already holds ("Title ... is already in use"), so every
    // session the proxy creates gets a unique suffix; a restarted site must not collide with its old sessions.
    assert.match(t0, /^Company Atlas: Acme · [0-9a-z]{6,}$/);
    const first = B.seen.turns[0].text;
    assert.match(first, /^The data is in data\/atlas\.json\.\n\nRules for this answer:/);
    assert.match(first, /read-only[\s\S]*file path[\s\S]*not in the data/);
    assert.match(first, /## The item\nAcme \(id acme\) in Company Atlas\.[\s\S]*## Its source records\n- crm\/accounts\.csv:12\n- vault\/01-CRM\/Accounts\/acme\.md[\s\S]*Outreach list: Hold[\s\S]*## Question\nWhich list\?$/);
    assert.equal(B.seen.turns[1].text, "Another question about Acme (id acme):\nAnd why?");
    assert.deepEqual([...B.seen.auth], [`Bearer ${TOKEN}`], "the proxy adds the bearer on the upstream hop");
    assert.ok(!body1.includes(TOKEN));
    assert.ok(logs.some((l) => l.ev === "turn" && l.item === "acme" && l.code === "end_turn" && l.ttft >= 0));
    assert.ok(!JSON.stringify(logs).includes(TOKEN) && !JSON.stringify(logs).includes("Which list"), "log: no token, no question text");
    // the global ask is its own session
    await (await post(S.url, { id: "*", name: "Company Atlas", question: "How many?" })).text();
    assert.equal(B.seen.sessions.length, 2); assert.match(B.seen.sessions[1].title, /^Company Atlas: everything · [0-9a-z]{6,}$/);
    assert.notEqual(B.seen.sessions[1].title.split(" · ")[1], t0.split(" · ")[1], "suffixes differ between sessions");
    assert.match(B.seen.turns.at(-1).text, /## Scope\nThe whole Company Atlas/);
    // a second site process (restart) creates new, non-colliding titles for the same item
    const S2 = await site(createAskHandler({ upstream: B.url, token: TOKEN, profile: "tek", title: "Company Atlas" }));
    try { await (await post(S2.url, { id: "acme", name: "Acme", question: "Again?" })).text(); } finally { S2.srv.close(); }
    assert.notEqual(B.seen.sessions.at(-1).title, t0, "restart does not reuse a taken title");
  } finally { B.srv.close(); S.srv.close(); }
});

test("proxy: refusals, health, error mapping and redaction", async () => {
  const B = await fakeBridge();
  const S = await site(createAskHandler({ upstream: B.url, token: TOKEN, profile: "tek" }));
  try {
    assert.equal((await post(S.url, { id: "a", name: "A", question: "hi" }, { origin: "https://evil.example" })).status, 403, "cross-origin");
    assert.equal((await post(S.url, { id: "a" })).status, 400, "no question");
    assert.equal((await fetch(`${S.url}/api/ask`, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" })).status, 415);
    assert.equal((await post(S.url, { id: "a", name: "A", question: "x".repeat(2001) })).status, 413);
    const same = await post(S.url, { id: "a", name: "A", question: "ok?" }, { origin: S.url }); assert.equal(same.status, 200); await same.text();
    assert.deepEqual(await (await fetch(`${S.url}/api/ask`)).json(), { ok: true, ready: true });
    for (const [q, code, re] of [["ERR outcome_unknown", "outcome_unknown", /outcome is unknown/], ["ERR weird_thing", "weird_thing", /reported an error \(weird_thing\)/], ["BUSY now", "turn_in_flight", /Still answering/]]) {
      const txt = await (await post(S.url, { id: "e-" + code, name: "E", question: q })).text(), e = events(txt);
      assert.equal(e.at(-1)[0], "error", q); assert.equal(e.at(-1)[1].code, code); assert.match(e.at(-1)[1].message, re);
      assert.ok(!txt.includes(TOKEN) && !txt.includes("raw upstream detail"), "upstream text never reaches the page");
    }
  } finally { B.srv.close(); S.srv.close(); }
});

test("proxy: bridge down -> 'Ask is offline', health says not ready", async () => {
  const S = await site(createAskHandler({ upstream: "http://127.0.0.1:9", token: TOKEN, profile: "tek" }));
  try {
    const e = events(await (await post(S.url, { id: "a", name: "A", question: "q" })).text());
    assert.deepEqual(e.at(-1), ["error", { code: "offline", message: "Ask is offline" }]);
    assert.deepEqual(await (await fetch(`${S.url}/api/ask`)).json(), { ok: true, ready: false });
  } finally { S.srv.close(); }
});

test("proxy: one turn in flight per item; closing the page cancels the turn upstream", async () => {
  const B = await fakeBridge();
  const S = await site(createAskHandler({ upstream: B.url, token: TOKEN, profile: "tek" }));
  try {
    const ac = new AbortController();
    const r = await fetch(`${S.url}/api/ask`, { method: "POST", signal: ac.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "slow", name: "Slow", question: "SLOW please" }) });
    const rd = r.body.getReader(); let got = "";
    while (!/partial/.test(got)) got += new TextDecoder().decode((await rd.read()).value);
    const again = await post(S.url, { id: "slow", name: "Slow", question: "again" });
    assert.equal(again.status, 429); assert.equal((await again.json()).error.code, "turn_in_flight");
    const other = await post(S.url, { id: "fast", name: "Fast", question: "quick" }); assert.equal(other.status, 200, "other items still answer"); await other.text();
    ac.abort();
    for (let i = 0; i < 50 && !B.seen.cancels.length; i++) await new Promise((ok) => setTimeout(ok, 20));
    assert.deepEqual(B.seen.cancels, ["t1"], "the stop reached the bridge");
    for (let i = 0; i < 50; i++) { const x = await post(S.url, { id: "slow", name: "Slow", question: "after" }); if (x.status === 200) { await x.text(); break; } await x.text(); await new Promise((ok) => setTimeout(ok, 20)); }
  } finally { B.srv.close(); S.srv.close(); }
});

test("proxy: a session the bridge lost is replaced once, transparently", async () => {
  const B = await fakeBridge();
  const S = await site(createAskHandler({ upstream: B.url, token: TOKEN, profile: "tek" }));
  try {
    await (await post(S.url, { id: "a", name: "A", question: "one" })).text();
    B.seen.sessions.length = 0; // next session ids restart at local-s1; make the cached one unknown
    const orig = B.srv.listeners("request")[0];
    B.srv.removeAllListeners("request");
    B.srv.on("request", (req, res) => { if (/local-s1\/turns$/.test(req.url) && !B.flip) { B.flip = true; req.url = req.url.replace("local-s1", "local-gone"); } orig(req, res); });
    const e = events(await (await post(S.url, { id: "a", name: "A", question: "two" })).text());
    assert.equal(e.at(-1)[0], "done");
    assert.equal(B.seen.sessions.length, 1, "a fresh session was made");
    assert.match(B.seen.turns.at(-1).text, /## Question\ntwo$/, "the replacement session got the full first-turn prompt");
  } finally { B.srv.close(); S.srv.close(); }
});

test("serve.mjs --ask-upstream: proxies, keeps the token server-side, logs 0600, refuses unsafe setups", async () => {
  const B = await fakeBridge();
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "atlas-ask-")), site = join(dir, "site"); mkdirSync(site);
  writeFileSync(join(site, "index.html"), "<!doctype html><html><head></head><body>ok</body></html>");
  const tok = join(dir, "token"); writeFileSync(tok, TOKEN + "\n"); chmodSync(tok, 0o600);
  const log = join(dir, "ask.log"), port = 18000 + Math.floor(Math.random() * 2000);
  const run = (extra) => spawn(process.execPath, [join(ROOT, "tools/serve.mjs"), site, String(port), "--noun", "company", "--ask-upstream", B.url, "--ask-token-file", tok, "--ask-profile", "tek", "--ask-log", log, ...extra], { stdio: ["ignore", "pipe", "pipe"] });
  const exitOf = (p) => new Promise((ok) => p.on("exit", (c) => ok(c)));
  try {
    const p = run([]);
    for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/`); break; } catch { await new Promise((ok) => setTimeout(ok, 50)); } }
    const url = `http://127.0.0.1:${port}`;
    const txt = await (await post(url, { id: "acme", name: "Acme", question: "Which list?" })).text();
    assert.match(txt, /event: done/);
    const page = await (await fetch(`${url}/company/acme`)).text();
    assert.ok(![txt, page].some((x) => x.includes(TOKEN)), "no token in any response");
    assert.equal(statSync(log).mode & 0o777, 0o600, "log is 0600");
    const L = readFileSync(log, "utf8"); assert.match(L, /"ev":"turn"/); assert.ok(!L.includes(TOKEN) && !L.includes("Which list"));
    p.kill(); await exitOf(p);
    chmodSync(tok, 0o644); const loose = run([]); assert.equal(await exitOf(loose), 2, "group/other-readable token file refused"); chmodSync(tok, 0o600);
    const wide = run(["--host", "0.0.0.0"]); assert.equal(await exitOf(wide), 2, "non-loopback bind refused with ask on");
    const far = spawn(process.execPath, [join(ROOT, "tools/serve.mjs"), site, String(port + 1), "--ask-upstream", "http://10.1.2.3:4787", "--ask-token-file", tok], { stdio: "ignore" });
    assert.equal(await exitOf(far), 2, "non-loopback upstream refused");
    const none = spawn(process.execPath, [join(ROOT, "tools/serve.mjs"), site, String(port + 2)], { stdio: "ignore" });
    for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port + 2}/`); break; } catch { await new Promise((ok) => setTimeout(ok, 50)); } }
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${port + 2}/api/ask`)).json(), { ok: true, ready: false }, "no agent: health says not ready (no 404 in the console)");
    const off = await post(`http://127.0.0.1:${port + 2}`, { id: "a", name: "A", question: "q" }); assert.equal(off.status, 404); assert.equal((await off.json()).error.message, "Ask is offline");
    none.kill(); await exitOf(none);
  } finally { B.srv.close(); }
});
