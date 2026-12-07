#!/usr/bin/env node
// Atlas Ecosystem Research & Drift Census Engine (zero external dependencies, Node 22+).
//
// Discovers every local and GitHub derivative of radial-atlas (atlas-engine), Sound Atlas,
// and Taste Atlas; classifies how each consumes the engine; flags retired-repo vendoring,
// stale SHAs, and host-side monkey-patches; and outputs a concrete consolidation plan.
//
// Usage:
//   node tools/ecosystem-census.mjs [--roots /dir1,/dir2] [--github] [--owner kvnloo] [--json] [--md out.md]
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE_ROOT = resolve(HERE, "..");
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "dist", "build", "out", ".venv", "venv", ".cache", "target"]);

const run = (cmd, args, cwd) => {
  try {
    return execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 12000 }).trim();
  } catch {
    return "";
  }
};

export function detectWorkarounds(text = "") {
  const found = [];
  if (/createElement\s*=\s*function|guardText\(/.test(text)) found.push("canvas-label-monkeypatch -> use createAtlas({ guardLabels: true, keepEdgeTag })");
  if (/renderer has no teardown|getBoundingClientRect\s*=\s*\(\)\s*=>/.test(text)) found.push("missing-destroy-workaround -> call atlas.destroy()");
  if (/setGlow\(G\.gid\);\s*A\.setGlow\(null\)/.test(text)) found.push("stale-glow-hub-workaround -> fixed natively in radial-atlas setTracks()");
  if (/setDim\?\.\([^)]*dimSet/.test(text)) found.push("redraw-via-setDim-hack -> call atlas.redraw()");
  if (/github\.com\/kvnloo\/atlas-engine|kvnloo\/atlas-engine/.test(text)) found.push("retired-atlas-engine-ref -> repoint to github:kvnloo/radial-atlas");
  return found;
}

export function classifyConsumer(rec) {
  if (rec.isCanonicalEngine) return "CANONICAL_ENGINE";
  if (rec.isRetiredRepo) return "RETIRED_ENGINE_REPO";
  if (rec.vendoredRetired) return "VENDORED_RETIRED_ENGINE";
  if (rec.preExtractionMonolith) return "PRE_EXTRACTION_MONOLITH";
  if (rec.standalonePrototype) return "STANDALONE_PROTOTYPE";
  if (rec.engineDep && rec.engineDep.includes("radial-atlas")) {
    const ref = rec.engineDep.split("#")[1] ?? "";
    if (!ref || !/^[0-9a-f]{7,40}$/i.test(ref)) return "IMPORT_CANONICAL_FLOATING";
    if (rec.canonicalSha && rec.canonicalSha.startsWith(ref.slice(0, 7))) return "IMPORT_CANONICAL_CURRENT";
    return "IMPORT_CANONICAL_PINNED";
  }
  if (rec.importsEngine) return "IMPORT_LOCAL_ENGINE";
  return "RELATED_SURFACE";
}

function readJson(p) {
  try { return statSync(p).isFile() ? JSON.parse(readFileSync(p, "utf8")) : null; } catch { return null; }
}
function readText(p) {
  try { return statSync(p).isFile() ? readFileSync(p, "utf8") : ""; } catch { return ""; }
}

function collectFiles(root, maxDepth = 2, depth = 0, out = [], limit = 160) {
  if (depth > maxDepth || out.length >= limit || !existsSync(root)) return out;
  let entries;
  try { entries = readdirSync(root); } catch { return out; }
  for (const name of entries) {
    if (out.length >= limit) break;
    if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
    const p = join(root, name);
    let st;
    try { st = lstatSync(p); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) collectFiles(p, maxDepth, depth + 1, out, limit);
    else if (/\.(m?js|jsx|ts|tsx|json|html|sh)$/.test(name) && st.size < 200_000) out.push(p);
  }
  return out;
}

function scanLocalApp(appDir, canonicalSha, label = null, inheritedDep = null) {
  const pkg = readJson(join(appDir, "package.json"));
  const vendorJson = readJson(join(appDir, "vendor/atlas-engine/VENDOR.json"));
  const vendorCoreReadme = readText(join(appDir, "src/vendor/atlas-engine/README.md"));
  const sourceFile = readText(join(appDir, "SOURCE"));

  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const engineDep = deps["atlas-engine"] ?? deps["radial-atlas"] ?? inheritedDep ?? null;
  const files = collectFiles(appDir, 3);
  let importsEngine = false, usesAppShell = false, usesCoreOnly = false, preExtractionMonolith = false, standalonePrototype = false, usesVnextApi = false;
  const workarounds = new Set();
  const adapterKeys = new Set();

  for (const f of files) {
    if (f.endsWith("ecosystem-census.mjs") || f.endsWith("surface.test.mjs") || f.endsWith(".md")) continue;
    let txt = "";
    try { txt = readFileSync(f, "utf8"); } catch { continue; }
    if (/from\s+["'][^"']*(atlas-engine|radial-atlas|engine\/src\/)/.test(txt)) importsEngine = true;
    if (/createAtlasApp\s*\(/.test(txt)) usesAppShell = true;
    if (/atlas-engine\/core\//.test(txt) && !usesAppShell) usesCoreOnly = true;
    if (/@xyflow\/react/.test(txt) && /reference|atlas/i.test(appDir)) standalonePrototype = true;
    if (/\b(guardLabels|keepEdgeTag|createThumbCache|thumb-cache)\b|\.redraw\s*\(|\.destroy\s*\(/.test(txt)) usesVnextApi = true;
    for (const w of detectWorkarounds(txt)) workarounds.add(w);
    if (/adapter.*\.js$/.test(f)) {
      for (const m of txt.matchAll(/^\s{2,4}([a-zA-Z0-9_]+)\s*:/gm)) adapterKeys.add(m[1]);
    }
  }

  const remote = run("git", ["remote", "get-url", "origin"], appDir);
  const branch = run("git", ["branch", "--show-current"], appDir);
  const head = run("git", ["rev-parse", "--short", "HEAD"], appDir);
  const repoName = remote.match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1] ?? label ?? basename(appDir);
  const isCanonicalEngine = realpathSync(appDir) === realpathSync(ENGINE_ROOT);
  const isRetiredRepo = /kvnloo\/atlas-engine(\.git)?$/.test(remote);
  if (!isCanonicalEngine && engineDep && engineDep.includes("radial-atlas")) {
    const ref = engineDep.split("#")[1] ?? "";
    if (!ref || !/^[0-9a-f]{7,40}$/i.test(ref)) workarounds.add("floating-branch-ref -> pin to exact radial-atlas commit SHA once merged");
    else if (usesVnextApi && canonicalSha && !canonicalSha.startsWith(ref.slice(0, 7))) workarounds.add(`stale-pin-for-vnext-api (${ref.slice(0, 7)}) -> bump pin to radial-atlas@${canonicalSha.slice(0, 7)}`);
  }
  const vendoredRetired = Boolean(
    vendorJson?.repo?.includes("atlas-engine")
    || /kvnloo\/atlas-engine/.test(vendorCoreReadme)
    || sourceFile.includes("2f0bf5c")
  );
  if (/sound-atlas/i.test(appDir) && !engineDep && !importsEngine) preExtractionMonolith = true;

  const relevant = isCanonicalEngine || isRetiredRepo || Boolean(engineDep) || importsEngine || vendoredRetired || standalonePrototype || preExtractionMonolith;
  if (!relevant) return null;

  const rec = {
    name: label ?? pkg?.name ?? basename(appDir),
    repo: repoName,
    location: appDir,
    branch: branch || null,
    head: head || null,
    engineDep,
    vendoredFrom: vendorJson ? `${vendorJson.repo}@${vendorJson.sha?.slice(0, 7)}` : (vendorCoreReadme ? "kvnloo/atlas-engine (src/core copy)" : (sourceFile ? "fframestudio/sound-atlas" : null)),
    importsEngine,
    usesAppShell,
    usesCoreOnly,
    isCanonicalEngine,
    isRetiredRepo,
    vendoredRetired,
    preExtractionMonolith,
    standalonePrototype,
    canonicalSha,
    workarounds: [...workarounds],
    adapterKeys: [...adapterKeys].slice(0, 40),
  };
  rec.status = classifyConsumer(rec);
  return rec;
}

function inspectGitBranch(repoDir, ref, subPath, label, canonicalSha) {
  const pkgRaw = run("git", ["show", `${ref}:${subPath}/package.json`], repoDir);
  if (!pkgRaw) return null;
  let pkg;
  try { pkg = JSON.parse(pkgRaw); } catch { return null; }
  const engineDep = pkg.dependencies?.["atlas-engine"] ?? null;
  if (!engineDep) return null;
  const remote = run("git", ["remote", "get-url", "origin"], repoDir);
  const repoName = remote.match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1] ?? basename(repoDir);
  const rec = {
    name: label,
    repo: repoName,
    location: `${repoDir} (${ref}:${subPath})`,
    branch: ref,
    head: run("git", ["rev-parse", "--short", ref], repoDir) || null,
    engineDep,
    vendoredFrom: null,
    importsEngine: true,
    usesAppShell: true,
    usesCoreOnly: false,
    isCanonicalEngine: false,
    isRetiredRepo: false,
    vendoredRetired: engineDep.includes("kvnloo/atlas-engine"),
    preExtractionMonolith: false,
    standalonePrototype: false,
    canonicalSha,
    workarounds: engineDep.includes("kvnloo/atlas-engine") ? ["retired-atlas-engine-ref -> repoint to github:kvnloo/radial-atlas"] : [],
    adapterKeys: [],
  };
  rec.status = classifyConsumer(rec);
  return rec;
}

function scanGitHub(owner, seenRepos, canonicalSha) {
  const raw = run("gh", ["repo", "list", owner, "--limit", "250", "--json", "name,description,pushedAt,isArchived,isPrivate"]);
  if (!raw) return [];
  let list;
  try { list = JSON.parse(raw); } catch { return []; }
  const out = [];
  const pattern = /atlas|cookbook|fframestudio|world-taste|sound-atlas/i;
  const ghFile = (full, path) => {
    const b64 = run("gh", ["api", `repos/${full}/contents/${path}`, "--jq", ".content"]);
    if (!b64) return "";
    try { return Buffer.from(b64, "base64").toString("utf8"); } catch { return ""; }
  };
  for (const r of list) {
    const full = `${owner}/${r.name}`;
    if (seenRepos.has(full) || !pattern.test(`${r.name} ${r.description ?? ""}`)) continue;
    const pkgTxt = ghFile(full, "package.json");
    const pkg = pkgTxt ? (() => { try { return JSON.parse(pkgTxt); } catch { return null; } })() : null;
    const vendorTxt = ghFile(full, "vendor/atlas-engine/VENDOR.json");
    const vendorJson = vendorTxt ? (() => { try { return JSON.parse(vendorTxt); } catch { return null; } })() : null;
    const vendorCoreReadme = ghFile(full, "src/vendor/atlas-engine/README.md");
    const engineDep = pkg?.dependencies?.["atlas-engine"] ?? null;
    const hasMusicAtlas = full === `${owner}/fframestudio` && Boolean(run("gh", ["api", `repos/${full}/contents/tools/sound-atlas-api`, "--jq", "length"]));
    const vendoredRetired = Boolean(vendorJson?.repo?.includes("atlas-engine") || /atlas-engine/.test(vendorCoreReadme));
    const preExtractionMonolith = hasMusicAtlas && !engineDep;
    if (!engineDep && !vendoredRetired && !preExtractionMonolith && !/atlas-engine/i.test(r.description ?? "")) continue;

    const rec = {
      name: full === `${owner}/fframestudio` ? "fframestudio/sound-atlas" : r.name,
      repo: full,
      location: `github:${full} (not cloned locally)`,
      branch: "HEAD",
      head: null,
      engineDep,
      vendoredFrom: vendorJson ? `${vendorJson.repo}@${vendorJson.sha?.slice(0, 7)}` : (vendorCoreReadme ? "kvnloo/atlas-engine (src/core copy)" : null),
      importsEngine: Boolean(engineDep),
      usesAppShell: Boolean(vendorJson || engineDep),
      usesCoreOnly: Boolean(vendorCoreReadme),
      isCanonicalEngine: false,
      isRetiredRepo: full === `${owner}/atlas-engine`,
      vendoredRetired,
      preExtractionMonolith,
      standalonePrototype: false,
      canonicalSha,
      workarounds: vendoredRetired
        ? ["retired-atlas-engine-ref -> replace vendored copy with github:kvnloo/radial-atlas"]
        : (preExtractionMonolith ? ["pre-extraction Sound Atlas -> import radial-atlas core & app shell (PLAN P1b)"] : []),
      adapterKeys: [],
    };
    rec.status = classifyConsumer(rec);
    out.push(rec);
  }
  return out;
}

export function renderMarkdownReport(report) {
  const lines = [
    `# Atlas Ecosystem Census (${report.generatedAt})`,
    "",
    `- Canonical engine: \`${report.canonical.repo}\` @ \`${report.canonical.sha}\` (branch \`${report.canonical.branch}\`)`,
    `- Discovered apps / versions: **${report.apps.length}**`,
    "",
    "| App / Derivative | Repo | Status | Engine Dependency / Vendor | Workarounds & Action Needed |",
    "|---|---|---|---|---|",
  ];
  for (const a of report.apps) {
    const dep = a.engineDep ?? a.vendoredFrom ?? (a.isCanonicalEngine ? "self" : "none");
    const notes = a.workarounds.length ? a.workarounds.join("; ") : "Clean";
    lines.push(`| **${a.name}** | \`${a.repo}\` | \`${a.status}\` | \`${dep}\` | ${notes} |`);
  }
  return lines.join("\n") + "\n";
}

export function runCensus({ roots = [], github = false, owner = "kvnloo" } = {}) {
  const canonicalSha = run("git", ["rev-parse", "HEAD"], ENGINE_ROOT) || "unknown";
  const canonicalBranch = run("git", ["branch", "--show-current"], ENGINE_ROOT) || "unknown";
  const seenDirs = new Set();
  const seenRepos = new Set();
  const apps = [];

  const add = (rec) => {
    if (!rec) return;
    apps.push(rec);
    if (rec.repo) seenRepos.add(rec.repo);
  };

  // Always scan canonical engine first
  seenDirs.add(realpathSync(ENGINE_ROOT));
  add(scanLocalApp(ENGINE_ROOT, canonicalSha, "radial-atlas (canonical engine)"));

  const candidateDirs = [];
  for (const r of roots) {
    if (!existsSync(r)) continue;
    let list;
    try { list = readdirSync(r); } catch { continue; }
    for (const d of list) {
      const p = join(r, d);
      try { if (statSync(p).isDirectory()) candidateDirs.push(p); } catch {}
    }
  }

  for (const dir of candidateDirs) {
    let real;
    try { real = realpathSync(dir); } catch { continue; }
    if (seenDirs.has(real)) continue;
    seenDirs.add(real);

    // Check known sub-apps inside monorepos (taste-skill examples, z0live-tv studio-atlas)
    const parentPkg = readJson(join(real, "package.json"));
    const parentDep = parentPkg?.dependencies?.["atlas-engine"] ?? parentPkg?.dependencies?.["radial-atlas"] ?? null;
    let foundSub = false;
    for (const sub of ["examples/taste-atlas", "examples/visual-reference-atlas", "studio-atlas"]) {
      const sp = join(real, sub);
      if (existsSync(sp)) {
        const subRec = scanLocalApp(sp, canonicalSha, `${basename(real)}/${sub}`, parentDep);
        if (subRec) { add(subRec); foundSub = true; }
      }
    }
    // Check top-level repo (skip duplicate root scan for monorepo wrappers like taste-skill whose sub-apps own package.json)
    if (!foundSub || existsSync(join(real, "package.json"))) add(scanLocalApp(real, canonicalSha));
    // Check multi-branch localSBOs company-atlas & frappe-atlas-app branches without switching HEAD
    if (basename(real) === "localSBOs") {
      add(inspectGitBranch(real, "origin/feat/company-atlas", "atlas", "localSBOs/company-atlas", canonicalSha));
      add(inspectGitBranch(real, "origin/feat/frappe-atlas-app", "atlas", "localSBOs/frappe-atlas-app", canonicalSha));
    }
  }

  // Check archived RSI vendor/sound-atlas snapshot if present
  const rsiSound = join(process.env.HOME ?? "", ".hermes/kanban/boards/rsi/workspaces/t_87d39fc0/baseline/vendor/sound-atlas");
  if (existsSync(rsiSound)) add(scanLocalApp(rsiSound, canonicalSha, "rsi-baseline/vendor/sound-atlas"));

  if (github) {
    for (const r of scanGitHub(owner, seenRepos, canonicalSha)) add(r);
  }

  return {
    kind: "radial-atlas.ecosystem-census.v1",
    generatedAt: new Date().toISOString(),
    canonical: { repo: "kvnloo/radial-atlas", branch: canonicalBranch, sha: canonicalSha.slice(0, 12), path: ENGINE_ROOT },
    summary: apps.reduce((acc, a) => { acc[a.status] = (acc[a.status] ?? 0) + 1; return acc; }, {}),
    apps,
  };
}

// CLI entry point (symlink-safe)
const isMain = !!process.argv[1] && (() => {
  try { return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1])); }
  catch { return import.meta.url === `file://${resolve(process.argv[1])}`; }
})();

if (isMain) {
  const argv = process.argv.slice(2);
  const flag = (f) => argv.includes(f);
  const opt = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  const rootsArg = opt("--roots");
  const defaultRoots = [
    "/Volumes/sandbox/repos",
    join(process.env.HOME ?? "", "workspace/repos"),
  ];
  const roots = rootsArg ? rootsArg.split(",").map((s) => resolve(s.trim())) : defaultRoots;
  const report = runCensus({ roots, github: flag("--github"), owner: opt("--owner") ?? "kvnloo" });
  const mdPath = opt("--md");
  if (mdPath) writeFileSync(resolve(mdPath), renderMarkdownReport(report), "utf8");
  console.log(flag("--json") ? JSON.stringify(report, null, 2) : renderMarkdownReport(report));
}
