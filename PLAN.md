# Plan

Goal: many useful, explorable visualizations for understanding AND acting on data (including messy,
unstructured data), fun enough that exploring is the point. First real data: the home repo.

## Lineage (what we extract, from where)

- **Taste Atlas** (kvnloo/taste-skill `examples/taste-atlas`): the data contract. `?atlas=<mode>`
  taxonomy + `atlas.json` layers, toggleable layers, `#project:` lens, shelf, boards, film mode
  (`view(state)` per frame). SVG/DOM renderer tops out around 400 leaves.
- **Sound Atlas** (kvnloo/fframestudio `feat/music-finder`, `web/src/music-atlas/`): the engine.
  Two-layer canvas cache + WebGL points (60 fps on phone/TV), camera fly/pinch, lens re-sorts with id-stable
  morphs, one-meaning-per-channel colour (hue / tint / ramp / motion / type roles), neighbours with reasons,
  tune meters, spring physics, hold-glow, pressable + haptics, pinned sheet with paired tabs, hash state.
  Coupling to undo: `atlas.js` imports FEELS/FAMILIES and `layout()` hard-codes feel→family→style→track.

## Library layers

| layer | contents |
|---|---|
| `core` (pure, node-tested) | radial layout, lenses/bands, percentiles, colour channels, neighbours + reasons, tune, motion physics |
| `render` | canvas + GL renderer, camera, morph/bloom, arcs, hold-glow, labels with backing pills, film mode |
| `ui` | gestures/haptics, chips, coloured sort pill, sheet with paired tabs, hash state, coach marks |
| `data` | one schema `{levels, items:[{id, path[], m{}, t, links[], actions[]}], lenses}` + adapters |
| `act` | intent bus. Read-only first; real actions are explicit, hold-to-confirm, logged, and run existing CLIs (gh, sysgraph, census) |

Motion always means activity (a unit's pulse = its real run rate; a repo glows when just pushed).

## Visualizations

Home: repo constellation, system graph, skill garden, blockers radar, ratchet timeline, stranded-fix river.
General: semantic galaxy (embed → cluster → named rings, user-correctable), tune deck, triage stack.

## Phases and gates

- [x] **P1a core extracted** — layout/shade/motion were proven bit-identical to Sound Atlas @ fframestudio 2f0bf5c
      (commit 7768b8c; a 1% gap mutation failed it). This repo holds NO music code or data: that parity test now
      belongs in fframestudio, where Sound Atlas imports core (P1b) and keeps its own taxonomy as an adapter.
- [ ] **P0 referee** — freeze Sound Atlas browse/steer e2e results + Boat perf medians.
- [ ] **P1b Sound Atlas imports core** — e2e green, Boat perf within noise. (Lands on fframestudio `feat/music-finder`; shared worktree, use a private one.)
- [~] **P2 render/ui extracted** — taxonomy + palette are config. Partial (2026-11-26, branch `feat/app-shell`):
      `src/render/atlas.js` takes rings from an adapter organisation (no FEELS/FAMILIES); `src/app/app.js`
      createAtlasApp wires sheet, sort menu, chips + hold-glow, search + AI badge, card, similar, library/browse,
      community, player, share/QR, import and hash/pretty-link state from adapter config; social/party/cast clients
      degrade quietly when no relay is set. Proof: `npm test` (core + contract) and `npm run e2e` (SYNTHETIC demo,
      390 and 1440 px, no console errors); first consumer: localSBOs Company Atlas (`atlas/`, imports a pinned commit).
      Not done: the sheet, sort menu and chips still live inside `app.js` (not yet separate `ui/` modules); the
      WebGL/TV dance path and TV pairing formation are carried over but untested here; Sound Atlas itself does not
      consume the engine yet (P1b), so visual parity is checked by side-by-side screenshots, not a shared referee.
      Music-only parts stay in Sound Atlas: Aural DSP pane, bit-perfect native output, stems mixer/borrowing,
      Spotify/Plex/YouTube import, Openverse web search, score-to-picture video, the emotion dance vocabulary.
- [ ] **P3 home adapter** — one exporter over existing `map/repos.yaml`, `system.json`, `skills.yaml`, `blockers.json` (no new producers); viz: repo constellation, blockers radar, system graph; read-only.
- [ ] **P4 actions** — intent bus + skill garden, ratchet timeline, stranded-fix river.
- [ ] **P5 Taste Atlas on the engine** — retire its SVG renderer.
- [ ] **P6 unstructured** — ingest + semantic galaxy, tune deck, triage stack.

## Decisions

- 2026-11-17 Kevin: the engine is general-purpose; no music in this repo. Music stays in Sound Atlas as one consumer.

- 2026-11-17 Kevin: real personal data stays out of git; adapters read it at runtime.
- 2026-11-28 Kevin: the engine is public under GPL-3.0-only; personal apps and adapters stay in their own private repos.
- Open (defaults until Kevin says otherwise): Company OS overlap → this is the exploration surface and links
  to Company OS for infra controls; first surface → desktop web, phone-checked; first viz → repo constellation,
  blockers radar, system graph.
