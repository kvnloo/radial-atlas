#!/usr/bin/env node
// A small static server for a bundled atlas: files from <dir>; pretty paths (/<noun>/<slug>, /room/<code>,
// /playlist/<id>) get index.html with <base href="/"> injected, so the app reads its own path. One optional API:
// GET|POST /api/ask (adapter.ask) proxied to z0bridge -> Hermes ACP when --ask-upstream is given (tools/ask-bridge.mjs).
// Usage: node tools/serve.mjs <dir> [port=8800] [--host 127.0.0.1] [--noun item]
//        [--ask-upstream http://127.0.0.1:4787 --ask-token-file <0600 file> --ask-profile <p> --ask-cwd <dir>
//         --ask-preamble <file> --ask-title "Atlas" --ask-log <file, default $TMPDIR/atlas-ask-<port>.log>]
// With ask on, the server binds loopback only (put tailscale serve / a proxy in front), the upstream must be
// loopback, and the token file must not be readable by group/other. The token is attached only on the proxy hop.
// The ask log (0600) holds ids, sizes, timings and codes; never the token or question text.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { readFileSync, statSync, openSync, writeSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, isAbsolute, join, normalize, resolve } from "node:path";
import { createAskHandler, loopbackUrl } from "./ask-bridge.mjs";

const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const host = opt("--host", "127.0.0.1"), noun = opt("--noun", "item");
const askUp = opt("--ask-upstream", null) ?? opt("--ask-bridge", null), askTokenFile = opt("--ask-token-file", null), askProfile = opt("--ask-profile", "default");
const askCwd = opt("--ask-cwd", null), askPreamble = opt("--ask-preamble", null), askTitle = opt("--ask-title", "Atlas"), askLog = opt("--ask-log", null);
const root = resolve(args[0] ?? "."), port = +(args[1] ?? 8800);
const die = (m) => { console.error(`serve: ${m}`); process.exit(2); };
let ask = null;
if (askUp) {
  if (!/^(127\.\d+\.\d+\.\d+|localhost|::1)$/.test(host)) die("--ask-upstream needs a loopback --host (front it with tailscale serve)");
  if (!loopbackUrl(askUp)) die("--ask-upstream must be a loopback http URL");
  if (!askTokenFile || !existsSync(askTokenFile)) die("--ask-token-file is required and must exist");
  if (statSync(askTokenFile).mode & 0o077) die(`${askTokenFile} is readable by group/other; chmod 600 it`);
  if (askCwd && (!isAbsolute(askCwd) || !statSync(askCwd).isDirectory())) die("--ask-cwd must be an existing absolute directory");
  const logFile = askLog ?? join(process.env.TMPDIR ?? tmpdir(), `atlas-ask-${port}.log`), fd = openSync(logFile, "a", 0o600); chmodSync(logFile, 0o600);
  const log = (ev, f = {}) => { try { writeSync(fd, JSON.stringify({ ts: new Date().toISOString(), ev, ...f }) + "\n"); } catch { /* logging never breaks a request */ } };
  ask = createAskHandler({ upstream: askUp, token: readFileSync(askTokenFile, "utf8").trim(), profile: askProfile, cwd: askCwd,
    preamble: askPreamble ? readFileSync(askPreamble, "utf8") : "", title: askTitle, log });
  log("serve.start", { port, profile: askProfile });
  console.log(`ask log: ${logFile}`);
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".bin": "application/octet-stream", ".ttf": "font/ttf", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".webp": "image/webp", ".gif": "image/gif", ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".otf": "font/otf",
  ".mp4": "video/mp4", ".webm": "video/webm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".wasm": "application/wasm", ".pdf": "application/pdf", ".csv": "text/csv; charset=utf-8", ".xml": "application/xml" };
const pretty = new RegExp(`^/(${noun}|room|playlist)/[^/]+/?$`);

async function send(res, file, status = 200, headers = {}) {
  const body = await readFile(file);
  res.writeHead(status, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache", "x-content-type-options": "nosniff", ...headers });
  res.end(body);
}
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x"), path = decodeURIComponent(url.pathname);
    if (path.startsWith("/api/")) {
      if (ask && (await ask(req, res))) return;
      // No agent behind this server: say so plainly (the ask panel shows "Ask is offline", no console error).
      if (path === "/api/ask" && req.method === "GET") { res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }); return res.end('{"ok":true,"ready":false}'); }
      res.writeHead(404, { "content-type": "application/json", "cache-control": "no-store" }); return res.end('{"error":{"code":"offline","message":"Ask is offline"}}'); }
    if (path === "/" || path === "/index.html" || pretty.test(path)) { // the app at the root, told its base is "/"
      const html = (await readFile(join(root, "index.html"), "utf8")).replace("<head>", '<head>\n<base href="/" />');
      res.writeHead(200, { "content-type": TYPES[".html"], "cache-control": "no-cache" }); return res.end(html);
    }
    let file = normalize(join(root, path)); if (!file.startsWith(root)) { res.writeHead(403); return res.end("forbidden"); }
    const s = await stat(file).catch(() => null);
    // A folder without its trailing slash: redirect, so the page's relative links (css/, js/ …) resolve inside it.
    if (s?.isDirectory() && !path.endsWith("/")) { res.writeHead(301, { location: encodeURI(path) + "/" + url.search, "cache-control": "no-cache" }); return res.end(); }
    if (s?.isDirectory()) file = join(file, "index.html");
    if (!(await stat(file).catch(() => null))) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("not found"); }
    // Range requests: <audio> seeks with them (Safari refuses media without 206).
    const range = req.headers.range, size = (await stat(file)).size;
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      let [a, b] = range.slice(6).split("-").map((x) => (x === "" ? null : +x)); a ??= size - b; b = b == null || b >= size ? size - 1 : b;
      const buf = (await readFile(file)).subarray(a, b + 1);
      res.writeHead(206, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-range": `bytes ${a}-${b}/${size}`, "accept-ranges": "bytes", "content-length": buf.length }); return res.end(buf);
    }
    await send(res, file, 200, { "accept-ranges": "bytes" });
  } catch { if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" }); res.end("server error"); }
}).listen(port, host, () => console.log(`serving ${root} on http://${host}:${port} (pretty /${noun}/…)${ask ? `; /api/ask -> ${askUp} (${askProfile})` : ""}`));
