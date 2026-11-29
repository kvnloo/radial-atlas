#!/usr/bin/env node
// Assemble a static atlas site: the engine (src/ + fonts) under <out>/engine/ and the adapter's own files at <out>/.
// Usage: node tools/bundle.mjs <adapter-dir> <out-dir>
// <adapter-dir> holds index.html (imports ./engine/src/app/app.js), adapter.js and its data files. Nothing is
// transpiled: the engine is plain ES modules, so the bundle is a copy and the page runs as written.
import { cpSync, mkdirSync, existsSync, rmSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [adapterDir, outDir] = process.argv.slice(2).map((p) => p && resolve(p));
if (!adapterDir || !outDir) { console.error("usage: node tools/bundle.mjs <adapter-dir> <out-dir>"); process.exit(2); }
if (!existsSync(join(adapterDir, "index.html"))) { console.error(`${adapterDir}/index.html not found`); process.exit(2); }
const engine = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const eng = join(outDir, "engine");
rmSync(eng, { recursive: true, force: true });
mkdirSync(eng, { recursive: true });
for (const d of ["src/core", "src/render", "src/ui", "src/app", "assets/fonts"]) cpSync(join(engine, d), join(eng, d), { recursive: true });
const skip = new Set(["node_modules", ".git", "engine"]);
for (const f of readdirSync(adapterDir)) { if (skip.has(f) || resolve(adapterDir, f) === outDir) continue; cpSync(join(adapterDir, f), join(outDir, f), { recursive: true }); }
// A deploy step may write {"base": "<entry link>"} (protected hosts); never commit it. Absent, links use the page URL.
if (!existsSync(join(outDir, "share.json"))) writeFileSync(join(outDir, "share.json"), "{}\n");
let n = 0, bytes = 0; const walk = (p) => { for (const f of readdirSync(p)) { const q = join(p, f), s = statSync(q); if (s.isDirectory()) walk(q); else { n++; bytes += s.size; } } }; walk(outDir);
console.log(`bundled ${n} files, ${(bytes / 1048576).toFixed(1)} MB -> ${outDir}`);
