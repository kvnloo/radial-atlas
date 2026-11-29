// The ask panel's server half: POST /api/ask -> z0bridge -> an agent harness over ACP (Hermes first), streamed back
// to the page as Server-Sent Events. This is z0live's C10 route ("other apps connect through ACP / z0bridge"): the
// page never sees the bridge token, and the bridge stays on loopback.
//
// createAskHandler({ upstream, token, profile, cwd, preamble, title, log }) -> async (req, res) => handled?
//   upstream z0bridge base URL, loopback only (http://127.0.0.1:4787)       token   its bearer token (from a 0600 file)
//   profile  Hermes profile that answers                                    cwd     the agent's working folder (the data's repo)
//   preamble first-turn instructions (adapter-specific: where the data is)  title   session title prefix ("Atlas")
//   log      (event, fields) -> void; ids, sizes, timings and codes only (serve.mjs writes them to a 0600 file)
//
// Routes:  GET  /api/ask  -> { ok, ready }   ready = the bridge answers its health check (cached 10 s)
//          POST /api/ask  { id, name, question, context?, refs? } -> text/event-stream:
//                          status {text} | delta {text} | done {stopReason, ms} | error {message, code}
// One harness session per item per server run (id "*" is the global ask), cached in memory. The first turn carries
// the preamble, the rules, the item's briefing and its source refs; follow-ups carry only the question. One turn in
// flight per item, a few in total. A closed page cancels its turn. Errors are mapped to plain messages; upstream
// text never reaches the page unredacted.
import { sseReader } from "../src/ui/ask.js";

const MAX_BODY = 64 * 1024, MAX_Q = 2000, MAX_CTX = 16000, MAX_REFS = 40, HEARTBEAT_MS = 15000;
export const RULES = `Rules for this answer:
- This is a read-only question. Do not edit files, run builds, commit, send messages, contact anyone or write to any
  external system.
- Answer from the files in your working folder and the built data first (the preamble says where they are).
- Cite where each fact came from as a file path (and line or record id when you have it).
- When the data does not say, answer "not in the data" and name what would answer it. Do not guess.
- Lead with the answer in one or two sentences, then at most six short bullets. Plain Markdown.`;

const LOOP = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
export function loopbackUrl(u) {
  let x; try { x = new URL(u); } catch { return false; }
  return x.protocol === "http:" && (LOOP.has(x.hostname) || /^127\./.test(x.hostname));
}
export const MESSAGES = {
  turn_in_flight: "Still answering the last question about this one",
  queue_full: "The agent is busy; try again in a minute",
  harness_unavailable: "The agent is not available right now",
  unauthorized: "Ask is misconfigured: the bridge refused this server's token",
  outcome_unknown: "The agent stopped mid-answer. The outcome is unknown, so the question was not resent",
  offline: "Ask is offline",
  timeout: "The agent took too long to start",
  slash_command_refused: "Questions can't start with a /command",
};

export function createAskHandler({ upstream, bridge, token, profile = "default", cwd = null, preamble = "", title = "Atlas", harness = "hermes",
  fetchImpl = fetch, log = () => {}, maxInflight = 3, healthMs = 10000, startTimeoutMs = 240000 } = {}) {
  const base = String(upstream ?? bridge ?? "").replace(/\/+$/, "");
  if (!loopbackUrl(base)) throw new Error("ask upstream must be a loopback http URL (z0bridge binds 127.0.0.1)");
  if (!token || String(token).length < 16) throw new Error("ask upstream token is missing or too short");
  const sessions = new Map(), inflight = new Set(); // item id -> harness session id; item ids answering now
  const redact = (s) => String(s ?? "").split(token).join("[redacted]").replace(/Bearer\s+\S+/gi, "Bearer [redacted]").slice(0, 240);
  const auth = { authorization: `Bearer ${token}` };
  const call = async (method, path, body, ms = 30000) => {
    const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
    let r;
    try { r = await fetchImpl(base + path, { method, headers: { ...auth, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: ac.signal }); }
    catch (e) { const code = e.name === "AbortError" ? "timeout" : "offline"; throw Object.assign(new Error(code), { code }); }
    finally { clearTimeout(timer); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(redact(j.error?.message ?? `bridge ${r.status}`)), { code: j.error?.code ?? (r.status === 401 ? "unauthorized" : `http_${r.status}`), status: r.status });
    return j;
  };
  let health = { at: 0, ready: false };
  const ready = async () => {
    if (Date.now() - health.at < healthMs) return health.ready;
    let ok = false;
    try { const r = await fetchImpl(base + "/v1/health", { signal: AbortSignal.timeout(2500) }); ok = r.ok && (await r.json().catch(() => ({}))).ok === true; } catch { ok = false; }
    health = { at: Date.now(), ready: ok }; return ok;
  };
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" }); res.end(JSON.stringify(body)); return true; };
  const fail = (res, status, message, code) => json(res, status, { error: { message, ...(code ? { code } : {}) } });
  const firstText = ({ id, name, question, context, refs }) => [
    preamble.trim(),
    RULES,
    id === "*" ? `## Scope\nThe whole ${title}: every item in it, not one.` : `## The item\n${name} (id ${id}) in ${title}.`,
    refs.length ? `## Its source records\n${refs.map((r) => `- ${r}`).join("\n")}` : "",
    context ? `## Briefing snapshot (what the page shows)\n${context}` : "",
    `## Question\n${question}`,
  ].filter(Boolean).join("\n\n");
  // Hermes refuses a session title another session already holds ("Title ... is already in use" -> the bridge's
  // harness_error), and sessions outlive this process. So every created session gets a unique suffix:
  // process start + a counter, base 36. Restarts and repeat items never collide.
  const boot = Date.now().toString(36); let made = 0;
  const titleOf = (id, name) => `${`${title}: ${id === "*" ? "everything" : name}`.replace(/[\r\n\t]+/g, " ").slice(0, 100)} · ${boot}${(made++).toString(36)}`;

  return async function handle(req, res) {
    const path = new URL(req.url, "http://x").pathname;
    if (path !== "/api/ask") return false;
    // Same-origin only: a page on another site must not be able to spend the agent.
    const origin = req.headers.origin;
    if (origin) {
      let oh = ""; try { oh = new URL(origin).host; } catch { /* bad origin */ }
      const hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(Boolean).flatMap((h) => String(h).split(",").map((s) => s.trim()));
      if (!hosts.includes(oh)) return fail(res, 403, "cross-origin ask refused", "forbidden_origin");
    }
    if (req.method === "GET") return json(res, 200, { ok: true, ready: await ready() });
    if (req.method !== "POST") return fail(res, 405, "GET or POST only");
    if (!/application\/json/.test(req.headers["content-type"] ?? "")) return fail(res, 415, "send JSON");
    let raw = "";
    for await (const c of req) { raw += c; if (raw.length > MAX_BODY) return fail(res, 413, "question too long"); }
    let b; try { b = JSON.parse(raw); } catch { return fail(res, 400, "bad JSON"); }
    const id = String(b.id ?? "").slice(0, 200), name = String(b.name ?? id).slice(0, 200), question = String(b.question ?? "").trim();
    if (!id || !question) return fail(res, 400, "id and question are required");
    if (question.length > MAX_Q) return fail(res, 413, "question too long");
    if (inflight.has(id)) return fail(res, 429, MESSAGES.turn_in_flight, "turn_in_flight");
    if (inflight.size >= maxInflight) return fail(res, 429, MESSAGES.queue_full, "queue_full");
    const context = String(b.context ?? "").slice(0, MAX_CTX);
    const refs = (Array.isArray(b.refs) ? b.refs : []).slice(0, MAX_REFS).map((r) => String(r).replace(/[\r\n]+/g, " ").slice(0, 300)).filter(Boolean);

    inflight.add(id);
    const t0 = Date.now(); let ttft = null, chars = 0, code = null, turnId = null, closed = false, finished = false;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", connection: "keep-alive", "x-content-type-options": "nosniff" });
    const send = (event, data) => { if (!closed && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    const beat = setInterval(() => { if (!closed && !res.writableEnded) res.write(": ping\n\n"); }, HEARTBEAT_MS);
    res.on("close", () => { closed = true; if (turnId && !finished) { code ??= "client_closed"; call("POST", `/v1/turns/${encodeURIComponent(turnId)}/cancel`).catch(() => {}); } });
    try {
      send("status", { text: "connecting" });
      let first = false;
      const start = async () => {
        let sid = sessions.get(id);
        if (!sid) { sid = (await call("POST", "/v1/sessions", { harness, profile, ...(cwd ? { cwd } : {}), title: titleOf(id, name) }, 150000)).id; sessions.set(id, sid); first = true; log("session.new", { item: id, session: sid }); }
        const text = first ? firstText({ id, name, question, context, refs }) : `Another question about ${id === "*" ? `the whole ${title}` : `${name} (id ${id})`}:\n${question}`;
        return call("POST", `/v1/sessions/${harness}/${encodeURIComponent(profile)}/${encodeURIComponent(sid)}/turns`, { text }, startTimeoutMs);
      };
      let t;
      try { t = await start(); } catch (e) {
        // A session the bridge no longer knows (restart, ended, moved) is replaced once; that turn was never admitted.
        if (!(e.status === 404 || ["session_not_found", "cwd_unknown", "live_elsewhere", "not_found"].includes(e.code)) || first) throw e;
        log("session.reset", { item: id, code: e.code }); sessions.delete(id); t = await start();
      }
      turnId = t.turnId; send("status", { text: "thinking" });
      let r;
      try { r = await fetchImpl(`${base}/v1/turns/${encodeURIComponent(turnId)}/events`, { headers: { ...auth, accept: "text/event-stream" } }); } catch { throw Object.assign(new Error("offline"), { code: "offline" }); }
      if (!r.ok || !r.body) throw Object.assign(new Error(`bridge events ${r.status}`), { code: r.status === 401 ? "unauthorized" : "events" });
      const rd = r.body.getReader(), dec = new TextDecoder(), push = sseReader();
      for (;;) {
        const { value, done } = await rd.read(); if (done || closed) break;
        for (const ev of push(dec.decode(value, { stream: true }))) {
          const d = ev.data ?? {}, type = d.type ?? ev.event;
          if (type === "delta") { const s = String(d.text ?? ""); if (s) { ttft ??= Date.now() - t0; chars += s.length; send("delta", { text: s }); } }
          else if (type === "status") send("status", { text: redact(d.text ?? "") });
          else if (type === "tool") send("status", { text: d.title ? `checking: ${redact(d.title).slice(0, 80)}` : "checking a source" });
          else if (type === "done") { finished = true; code = d.stopReason ?? "end_turn"; send("done", { stopReason: code, ms: Date.now() - t0 }); return true; }
          else if (type === "error") { finished = true; code = d.code ?? "agent_error"; send("error", { code, message: MESSAGES[code] ?? `The agent reported an error (${redact(code)})` }); return true; }
        }
      }
      if (!closed) { finished = true; code = "stream_ended"; send("error", { code, message: "The agent stream ended without an answer" }); }
    } catch (e) {
      finished = true; code = e.code ?? "error";
      if (e.status === 404 || e.code === "session_not_found") sessions.delete(id);
      send("error", { code, message: MESSAGES[code] ?? `Ask failed (${redact(code)})` });
    } finally {
      clearInterval(beat); inflight.delete(id);
      log("turn", { item: id, turn: turnId, q: question.length, ctx: context.length, refs: refs.length, ms: Date.now() - t0, ttft, chars, code });
      if (!res.writableEnded) res.end();
    }
    return true;
  };
}
