import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ENGINE_EXPORTS, ENGINE_MODULES, ADAPTER_CONTRACT, ALL_ADAPTER_KEYS, validateSurface } from "../src/core/surface.js";
import { validateAdapter } from "../src/core/adapter.js";
import { createThumbCache, namespaceSVG } from "../src/ui/thumb-cache.js";
import { classifyConsumer, detectWorkarounds, renderMarkdownReport } from "../tools/ecosystem-census.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const walkJS = (dir) => {
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) out.push(...walkJS(p));
    else if (f.endsWith(".js")) out.push(p);
  }
  return out;
};

test("package.json exports and src/ module list stay pinned to the narrow-waist manifest", () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.exports), [...ENGINE_EXPORTS]);
  assert.equal(pkg.name, "atlas-engine");
  assert.ok(pkg.bin["atlas-bundle"] && pkg.bin["atlas-serve"] && pkg.bin["atlas-census"]);

  const actualModules = walkJS(join(ROOT, "src")).map((p) => relative(ROOT, p).replaceAll("\\", "/")).sort();
  assert.deepEqual(actualModules, [...ENGINE_MODULES].sort(), "Every module added/removed under src/ must update ENGINE_MODULES");
});

test("ADAPTER_CONTRACT matches every AD/adapter key read in src/ bidirectionally", () => {
  const ignored = new Set([
    "js", "length", "map", "filter", "find", "forEach", "some", "every", "reduce", "includes",
    "slice", "join", "push", "trim", "toLowerCase", "toUpperCase", "replace", "split", "test",
    "match", "keys", "values", "entries", "hasOwnProperty",
  ]);
  const readByEngine = new Set();
  for (const file of walkJS(join(ROOT, "src"))) {
    if (file.endsWith("surface.js")) continue;
    const code = readFileSync(file, "utf8").replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    const pat = (file.endsWith("adapter.js") || file.endsWith("shell.js"))
      ? /\b(?:A|AD|adapter)\??\.([a-zA-Z_][a-zA-Z0-9_]*)\b/g
      : /\b(?:AD|adapter)\??\.([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
    for (const m of code.matchAll(pat)) if (!ignored.has(m[1])) readByEngine.add(m[1]);
  }
  const undocumented = [...readByEngine].filter((k) => !ALL_ADAPTER_KEYS.has(k)).sort();
  const deadContractKeys = [...ALL_ADAPTER_KEYS].filter((k) => !readByEngine.has(k)).sort();
  assert.deepEqual(undocumented, [], `Engine reads undocumented adapter keys: ${undocumented.join(", ")}`);
  assert.deepEqual(deadContractKeys, [], `ADAPTER_CONTRACT declares unused keys: ${deadContractKeys.join(", ")}`);
});

test("ADAPTER_CONTRACT enforces minimal required waist, rejects empty groups/unknown keys, and validates shipped adapters", async () => {
  assert.deepEqual([...ADAPTER_CONTRACT.required], ["title", "levels", "groups"]);
  assert.ok(ALL_ADAPTER_KEYS.size <= 90, `adapter surface stayed narrow (${ALL_ADAPTER_KEYS.size} keys)`);

  const good = validateSurface({
    title: "Test", levels: ["A", "B", "C", "D"], groups: [{ id: "g", name: "G", color: "#111111", night: "#eeeeee" }],
    commandMenu: true, layouts: ["radial", "tree"],
  });
  assert.equal(good.ok, true);
  assert.deepEqual(good.capabilities, ["commandMenu", "layouts"]);

  const bad = validateSurface({ title: "Test", levels: ["A", "B", "C", "D"], groups: [], secretDomainHack: true });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing, ["groups"]);
  assert.deepEqual(bad.unknown, ["secretDomainHack"]);

  // Bundle both shipped example adapters through tools/bundle.mjs and validate them against the contract
  const tmp = mkdtempSync(join(tmpdir(), "atlas-surface-"));
  try {
    for (const name of ["demo", "briefing"]) {
      const outDir = join(tmp, name);
      execFileSync("node", [join(ROOT, "tools/bundle.mjs"), join(ROOT, "examples", name), outDir], { stdio: "ignore" });
      const { default: ad } = await import(pathToFileURL(join(outDir, "adapter.js")).href);
      assert.deepEqual(validateAdapter(ad), [], `${name} adapter passes validateAdapter`);
      const surf = validateSurface(ad);
      assert.equal(surf.ok, true, `${name} adapter passes validateSurface (unknown: ${surf.unknown.join(", ")})`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("radial-atlas src/ remains domain-agnostic (zero app-specific vocabulary in runtime defaults)", () => {
  const forbidden = /\b(taste-atlas|z0live|hermes-meetings|localSBOs|film-atlas|cookbook|search a vibe|any variable)\b/i;
  for (const file of walkJS(join(ROOT, "src"))) {
    const src = readFileSync(file, "utf8");
    const code = src.replace(/^\s*\/\/.*$/gm, "");
    const m = code.match(forbidden);
    assert.equal(m, null, `domain leak "${m?.[0]}" found in ${file}`);
  }
});

test("createThumbCache decodes URLs/SVGs, bounds LRU entries, and namespaces SVG ids", () => {
  const svg = namespaceSVG('<defs><clipPath id="a"/></defs><rect clip-path="url(#a)"/>', { prefix: "p1_" });
  assert.match(svg, /id="p1_a"/);
  assert.match(svg, /url\(#p1_a\)/);

  let readyCount = 0;
  class FakeImage {
    constructor(w = 0, h = 0) { this.width = w; this.height = h; this.complete = false; this.naturalWidth = 0; }
    set src(v) { this._src = v; this.complete = true; this.naturalWidth = 100; this.onload?.(); }
    get src() { return this._src; }
  }
  const cache = createThumbCache({
    maxEntries: 2,
    ImageCtor: FakeImage,
    schedule: (fn) => fn(),
    onReady: () => readyCount++,
    resolve: (it) => (it.url ? { url: it.url } : { key: it.id, svg: namespaceSVG("<rect/>", { prefix: it.id }), width: 160, height: 200 }),
  });

  const a = cache.leafImage({ id: "a", url: "https://example.com/a.png" });
  const b = cache.leafImage({ id: "b" });
  const c = cache.leafImage({ id: "c" });
  assert.ok(a && b && c);
  assert.equal(cache.size, 2, "evicts oldest entry past maxEntries");
  assert.ok(readyCount >= 3);
  cache.clear();
  assert.equal(cache.size, 0);
});

test("ecosystem-census detects engine workarounds, classifies consumers, and renders markdown", () => {
  const dirty = detectWorkarounds("document.createElement = function(){}; /* renderer has no teardown */ A.setGlow(G.gid); A.setGlow(null); setDim?.(dimSet); github.com/kvnloo/atlas-engine");
  assert.equal(dirty.length, 5);
  assert.equal(classifyConsumer({ isCanonicalEngine: true }), "CANONICAL_ENGINE");
  assert.equal(classifyConsumer({ vendoredRetired: true }), "VENDORED_RETIRED_ENGINE");
  assert.equal(classifyConsumer({ preExtractionMonolith: true }), "PRE_EXTRACTION_MONOLITH");
  assert.equal(classifyConsumer({ engineDep: "github:kvnloo/radial-atlas#main", canonicalSha: "abc123456789" }), "IMPORT_CANONICAL_FLOATING");
  assert.equal(classifyConsumer({ engineDep: "github:kvnloo/radial-atlas#abc1234", canonicalSha: "abc123456789" }), "IMPORT_CANONICAL_CURRENT");
  assert.equal(classifyConsumer({ engineDep: "github:kvnloo/radial-atlas#deadbee", canonicalSha: "abc123456789" }), "IMPORT_CANONICAL_PINNED");

  const md = renderMarkdownReport({
    generatedAt: "2026-12-07T00:00:00Z",
    canonical: { repo: "kvnloo/radial-atlas", branch: "main", sha: "abc1234" },
    apps: [{ name: "demo", repo: "kvnloo/demo", status: "IMPORT_CANONICAL_CURRENT", engineDep: "github:kvnloo/radial-atlas#abc1234", workarounds: [] }],
  });
  assert.match(md, /Atlas Ecosystem Census/);
  assert.match(md, /\| \*\*demo\*\* \| `kvnloo\/demo` \| `IMPORT_CANONICAL_CURRENT`/);
});
