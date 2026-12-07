# radial-atlas (`atlas-engine`) — Development & Maintenance Guide

Modeled on the **narrow-waist** maintenance discipline of `NousResearch/hermes-agent`: one small, domain-agnostic engine core that powers every Atlas app (`Sound Atlas`, `Taste Atlas`, `Studio Atlas / z0live-tv`, `Memory Atlas`, `Company Atlas / Ortalos`, `Film Atlas`, `Cookbook`) while keeping capability and domain logic cleanly at the edges.

## Two Core Invariants

1. **The core is a narrow waist; domain capability lives in adapters.**
   - `radial-atlas` contains **zero** music, taste, film, recipe, CRM, or personal-studio copy, taxonomies, or data.
   - Consumers import `"atlas-engine"` (`github:kvnloo/radial-atlas#<sha>`) — never copy-paste or fork `src/` files into consumer repos.
2. **Surface creep is caught mechanically (`test/surface.test.mjs`).**
   - Every public export (`ENGINE_EXPORTS`), every module file under `src/` (`ENGINE_MODULES`, 33 modules), and every adapter key read by `src/` (`ADAPTER_CONTRACT`) are pinned in `src/core/surface.js` and bidirectionally verified by `test/surface.test.mjs` (the equivalent of `hermes-agent`'s `test_prompt_surface.py`).
   - `createAtlasApp` also runs `validateSurface(AD)` at boot and warns on unknown keys. Adding a new core prop or engine module requires updating `src/core/surface.js` with a clear multi-app rationale.

## Footprint Ladder (Take the Highest Rung That Solves It)

1. **Adapter config/hooks** (`card`, `cardHero`, `lenses`, `facets`, `pins`, `projects`, `briefing`, `portfolio`, `ask`, `dissect`) — 90% of app features belong here.
2. **Optional zero-dep UI utility module** (`src/ui/thumb-cache.js`, `src/ui/haptics.js`, `src/ui/reference-lens.js`, `src/ui/briefing.js`) — imported only by apps that need it.
3. **Opt-in shell capability** (`commandMenu`, `layouts`, `themes`, `metroCard`, `lightbox`) — defaults preserve 100% existing consumer parity (`demo.e2e.mjs` + `briefing.e2e.mjs`).
4. **Core renderer & shell lifecycle safety** (`createAtlas().destroy()`, `createAtlasApp().destroy()`, `redraw()`, `guardLabels`, `keepEdgeTag`, `glow` re-resolve, `screenOf` fallback) — promoted ONLY when multiple real consumers had to monkey-patch or work around its absence.

## Contribution Rubric

- **Wanted:** real cross-app renderer fixes (e.g. eliminating host monkey-patches), pure zero-dep primitives reused by 2+ apps, hardware-calibrated haptics/gestures, behavior-contract unit tests, and E2E parity checks.
- **Rejected even when well-built:** domain-specific strings or datasets in `src/`, hooks with zero concrete consumers, unverified layout/haptic changes without `npm test` + E2E, or vendored copies inside consumer repos instead of importing `atlas-engine`.

## Ecosystem Audit

Run the built-in census engine anytime to verify every consumer repo imports canonical `radial-atlas` and has zero stale vendored copies or monkey-patches:

```bash
node tools/ecosystem-census.mjs --github
```
