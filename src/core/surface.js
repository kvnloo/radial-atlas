// Narrow-waist surface contract for radial-atlas (modeled on hermes-agent's surface discipline).
//
// Core invariant:
// - The engine core is a narrow waist; domain logic lives at the edges (adapters & plugins).
// - Every public engine module and adapter key belongs to the pinned manifests below.
// - test/surface.test.mjs mechanically verifies:
//     1) package.json exports === ENGINE_EXPORTS
//     2) files under src/**/*.js === ENGINE_MODULES
//     3) AD.<key> / adapter.<key> reads in src/**/*.js === ALL_ADAPTER_KEYS (bidirectional!)

export const ENGINE_EXPORTS = Object.freeze([
  "./core/*",
  "./render/*",
  "./ui/*",
  "./app/*",
  "./native/*",
  "./tools/*",
]);

export const ENGINE_MODULES = Object.freeze([
  "src/app/app.js",
  "src/app/shell.js",
  "src/core/adapter.js",
  "src/core/beats.js",
  "src/core/browse.js",
  "src/core/color.js",
  "src/core/film.js",
  "src/core/graph.js",
  "src/core/hash.js",
  "src/core/layout.js",
  "src/core/links.js",
  "src/core/measure.js",
  "src/core/motion.js",
  "src/core/portfolio.js",
  "src/core/search.js",
  "src/core/sheet.js",
  "src/core/similar.js",
  "src/core/surface.js",
  "src/render/atlas.js",
  "src/render/dance.js",
  "src/ui/ask.js",
  "src/ui/briefing.js",
  "src/ui/cast.js",
  "src/ui/config.js",
  "src/ui/dom.js",
  "src/ui/embed-worker.js",
  "src/ui/gestures.js",
  "src/ui/haptics.js",
  "src/ui/model.js",
  "src/ui/party.js",
  "src/ui/qr.js",
  "src/ui/reference-lens.js",
  "src/ui/social.js",
  "src/ui/thumb-cache.js",
]);

export const ADAPTER_CONTRACT = Object.freeze({
  // Minimum keys required for ANY atlas adapter (3 keys).
  required: Object.freeze(["title", "levels", "groups"]),

  // Standard taxonomy, data, search, navigation, and copy slots.
  core: Object.freeze([
    "id", "noun", "slug", "icon", "iconSVG", "caps", "data", "vectors", "embedMissing",
    "lenses", "radius", "tints", "layout", "meters", "meterHint", "scorers", "similarFallback",
    "similarLegend", "hay", "expansions", "browse", "browseGroups", "defaultLibMode", "pins",
    "picks", "facets", "facetLabel", "projects", "activity", "sources", "sourcesNote", "groupNote",
    "media", "noMedia", "tempo", "panel", "pretty", "home", "api", "tabs", "views", "emptyTitle",
    "tapHint", "idleHint", "teaseLabel", "fullscreenHint", "searchPlaceholder", "motionLabel",
    "ariaMap", "lineage", "itemLinks",
  ]),

  // Opt-in UI, layout, and visual capabilities (disabled unless declared by the adapter).
  capabilities: Object.freeze([
    "commandMenu", "menuPillLabel", "menuLabels", "layouts", "defaultLayout", "themes", "defaultTheme",
    "metroCard", "lightbox", "dissect", "portfolio", "briefing", "briefingKicker", "briefingSub",
    "ask", "importer", "layers", "layersName", "motion", "soundFeel", "leafImage", "leafCard",
    "drawIcon", "animatedItem", "guardLabels", "keepEdgeTag", "thumbHTML",
  ]),

  // Domain rendering & event hooks (adapter owns HTML/actions; engine owns layout/gestures/chrome).
  hooks: Object.freeze([
    "card", "cardHero", "rowSub", "playerSub", "playerMeta", "onAction", "onContact",
  ]),
});

export const ALL_ADAPTER_KEYS = Object.freeze(new Set([
  ...ADAPTER_CONTRACT.required,
  ...ADAPTER_CONTRACT.core,
  ...ADAPTER_CONTRACT.capabilities,
  ...ADAPTER_CONTRACT.hooks,
]));

// Inspect an adapter object against the narrow-waist surface contract.
export function validateSurface(adapter) {
  if (!adapter || typeof adapter !== "object") {
    return { ok: false, missing: [...ADAPTER_CONTRACT.required], unknown: [], capabilities: [] };
  }
  const keys = Object.keys(adapter);
  const missing = ADAPTER_CONTRACT.required.filter((k) => {
    const v = adapter[k];
    if (k === "groups" || k === "levels") return !Array.isArray(v) || v.length === 0;
    return !v;
  });
  const unknown = keys.filter((k) => !ALL_ADAPTER_KEYS.has(k));
  const capabilities = keys.filter((k) => ADAPTER_CONTRACT.capabilities.includes(k) && adapter[k] != null && adapter[k] !== false);
  return { ok: missing.length === 0 && unknown.length === 0, missing, unknown, capabilities };
}
