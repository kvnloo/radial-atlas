# atlas-engine

Explorable radial atlases for any data, built to understand it and act on it: a smooth canvas,
lenses that re-sort the whole map, neighbours with reasons, and motion that means activity.
Domain-agnostic: each data set (repos, services, notes, companies...) plugs in through an adapter.
The look, the motion and the app shell are Sound Atlas's (fframestudio `web/src/music-atlas/`), with every
domain word, colour, lens, card and scorer moved into the adapter. See [PLAN.md](PLAN.md).

```sh
npm test        # node unit tests (core + adapter contract, search, hash, browse, links, media clock)
npm run e2e     # headless Chromium on the SYNTHETIC examples (media demo + briefing demo), phone and desktop
npm run demo    # build + bundle + serve examples/demo on http://127.0.0.1:8800
```

## Use it from another repo

Import the engine; don't copy it. Pin a commit, bundle from `node_modules`, serve the folder:

```json
"dependencies": { "atlas-engine": "github:kvnloo/radial-atlas#<sha>" }
```
```sh
node node_modules/atlas-engine/tools/bundle.mjs <adapter-dir> <out-dir>   # engine -> <out>/engine/, adapter files -> <out>/
node node_modules/atlas-engine/tools/serve.mjs <out-dir> 8800 --noun company   # static; pretty paths -> index.html
```

`<adapter-dir>/index.html` is a few lines (see `examples/demo/index.html`):

```html
<link rel="stylesheet" href="./engine/src/ui/fonts.css" /><link rel="stylesheet" href="./engine/src/ui/style.css" />
<script type="module">
import { createAtlasApp } from "./engine/src/app/app.js";
import adapter from "./adapter.js";
createAtlasApp({ root: document.body, adapter });
</script>
```

## Layers

- `src/core/` pure ES modules, node-tested:
  `layout.js` radialLayout · `measure.js` percentiles, lens, bandLens · `color.js` shade, RAMPS, ramp, quant ·
  `similar.js` neighbours with reasons, tuneMatch · `motion.js` att, tuft, zoomDamp, seedOf, springOf ·
  `adapter.js` validateAdapter, validateItems, organise (lens re-sort), lensStops, tintTable, leafOrder ·
  `search.js` lexical + semantic ranking, expander, vectorScorer · `hash.js` URL state · `browse.js` lists by a field ·
  `links.js` slugs, pretty paths · `beats.js` media clock (grid, measured onsets, loudness envelope)
  · `graph.js` typed entity graph over `{nodes, edges}` with evidence: `rollup`, `lens` (neighbours by relation,
  1-2 greyed), `chains` (lineage to the roots), `route` + `say` (how two entities connect, with evidence)
- `src/render/` `atlas.js` the canvas renderer (two-layer cache, WebGL points for TVs, camera fly/pinch/fling,
  id-stable lens morphs, hold-glow, labels with pills, compass tags, loupe, layer rings, QR formation, rest
  pulses) · `dance.js` the default motion (a swell that follows the media's loudness)
- `src/ui/` `gestures.js` haptics + press-and-hold · `dom.js` toast, copy, sheet dialog · `model.js` + `embed-worker.js`
  the browser embedder · `qr.js` (uqr, MIT, vendored) · `social.js` `party.js` `cast.js` online clients · `config.js`
  (relay off unless the adapter sets `api`) · `style.css` + `fonts.css` (OFL fonts in `assets/fonts/`)
- `src/app/` `app.js` createAtlasApp: sheet with spring snaps and density steps, sort pill + menu, filter chips with
  hold-to-glow, search box with the AI badge, card, similar, library + browse, community, player, share + QR, import,
  hash and pretty-link state · `shell.js` the page markup
- `tools/` `bundle.mjs` static site · `serve.mjs` static server with pretty paths and HTTP ranges, plus the optional
  `/api/ask` proxy (`ask-bridge.mjs`, z0bridge -> Hermes ACP) · `src/ui/ask.js` SSE reader + safe answer formatter ·
  `src/ui/briefing.js` briefing sections · `src/core/portfolio.js` portfolio sort / group

## Adapter contract

`createAtlasApp({ adapter })`; `src/core/adapter.js` validates it. Items live in a JSON file
(`{version, built, model?, dim?, sources?, items}`) plus an optional `vectors` file (int8, `dim` per item, item order,
all-MiniLM-L6-v2 so the browser's query embedding matches). The vectors may cover only the leading items (a host
that merges live records after the embedded ones, e.g. a Frappe site): the rest are embedded in the browser when
the model loads, or searched by their words only with `embedMissing: false`.

```js
item = { id, name, sub?, path: [[id, name], [id, name], [id, name]], m?: {key: number}, t?: date, links?: [{label, url}],
         actions?: [], src?, text?, media?: { audio, dur, beats: {at, acc}, env, fps, peaks }, ...anything the card reads }
adapter = {
  id, title, noun: [one, many], caps?: false,          // caps false: no upper-cased labels anywhere
  data, vectors?, api?,                                // api: relay base ("/api") for likes, rooms, casting; null = off
  levels: [4 names], groups: [{id, name, color, night, ask}],
  lenses: [{id: "path", name}, {id, name, legend, groups, of} | {id, name, legend, key, bands, stops, color, none}],
  radius?(t) -> number | null,                         // leaf order in a wedge: low inside, high outside
  layout?: {share?: "count"|"sqrt"|"equal", minR?, rows?, spacing?}, // share: how ring-1 groups split the circle (count = Sound Atlas)
  meters?: [{key, label, lo, hi, stops?, fmt?}],       // card meters you can drag to steer the selection
  scorers?: [{id, w, score(a, b), why?, rescale?}],    // similar, with reasons (core/similar.js)
  hay?(t), expansions?: [[RegExp, words]],              // search text and shorthand
  card?(t, {esc, tone, byId}) -> html, rowSub?, playerSub?, playerMeta?, lineage?,
  browse?: [{id, name, key(t)}], pins?: [{id, label, test}], picks?: {label, title, add, on},
  layers?(t) -> [{k, name, color, env}], activity?(t) -> 0..1, motion?: {pose, tuftOf, decay},
  importer?: {title, hint, placeholder, parse(text, all) -> {matched, added}}, sources?: {src: label}, pretty?: noun,
  media?: false,                                       // nothing to play: no play/pause, prev/next, scrub, radio, cast, no audio fetches
  panel?: "wide",                                      // desktop side panel at reading width (clamp 400-800 px), not a card
  tabs?: ["track", "portfolio", "library", "ask", ...], views?: {view: label}, home?: "portfolio" | "library",
  briefing?(t, {esc, tone, byId}) -> [section], briefingKicker?(t) -> [words], briefingSub?(t) -> text,
  portfolio?: {columns: [{id, name, value(t), sort?(t), num?, mono?, fmt?(v, t)}], sort?: {col, dir}},
  embedMissing?: false,                                // default: items without a vector are embedded in the browser once the model loads
  ask?: {endpoint: "api/ask", title?, note?, placeholder?, offline?, headers?() -> {name: value}, context(t), refs?(t) -> [ref], examples?(t),
         global?: {title, note?, cta?, placeholder?, context(items), refs?(items), examples?()}},
}
```

**Briefing.** With `briefing(t, {esc, tone, byId, link})` the item view is a full-height page (phone sheet; wide side panel on desktop): the item
in Instrument Serif, its lineage as a kicker, then the adapter's sections in order. Types (`src/ui/briefing.js`, pure,
node-tested): `strip` (header facts), `status` (pipeline with the current step lit), `rows` (key / value), `list`
(evidence with a tag chip such as Observed / Hypothesis / Question), `timeline`, `table`, `meters` (scored cards),
`links`, `callout` (the next action), `text`, and `ask` (where the ask box goes). Every line can carry `src`
(`"label"` or `{label, href, date}`), shown in IBM Plex Mono under it. All text is escaped; links pass only when
http(s) or relative. A shared `/<noun>/<slug>` link opens straight to the briefing (full sheet on phones).
`link(id)` gives another item's in-app href (its pretty path on a host that rewrites them, else `#t=<id>`, which
opens it on click). `ask.headers()` adds request headers to the ask GET/POST (a CSRF token on a session-cookie host
such as Frappe; never a bridge token).

**Portfolio.** `portfolio.columns` make a table tab of every item (`src/core/portfolio.js`): same filters as the map
(chips, pins, search, lens), grouped by the active lens's ring-1 group with counts, sortable by any column (empty
values last), sticky name column. Tapping a row flies the map there and opens the briefing.

**Ask.** `ask` adds a question box to the briefing (and, with `ask.global`, an Ask tab about every item in view). The
page POSTs `{id, name, question, context, refs}` (id `"*"` for the global ask) to the same-origin `endpoint` and streams
`status | delta {text} | done {ms} | error {message, code}` (Server-Sent Events) with Markdown-lite rendering, a Stop
button (aborts; the server cancels the turn) and an "Ask is offline" state from `GET endpoint -> {ready}`. No token is
ever in the page. The server half ships here:

```sh
node tools/serve.mjs <out> 8831 --noun company --host 127.0.0.1 \
  --ask-upstream http://127.0.0.1:4787 --ask-token-file ~/.config/z0bridge/token --ask-profile <hermes profile> \
  --ask-cwd <repo the agent reads> --ask-preamble <where-the-data-is.md> --ask-title "Atlas" [--ask-log <0600 file>]
```

`tools/ask-bridge.mjs` proxies to z0bridge, an ACP bridge (apps reach agent
harnesses over ACP): one Hermes session per item per server run (`{harness: "hermes", profile, cwd, title: "<title>:
<item>"}`), the first turn carrying the preamble, read-only answer rules (cite file paths; "not in the data" when
unknown), the item's briefing text and source refs; follow-ups carry only the question. One turn in flight per item,
three overall; same-origin only; loopback bind and loopback upstream enforced; the token file must be 0600 and is
attached only on the proxy hop; upstream error text is mapped to plain messages and redacted; a lost session is
replaced once. The log (default `$TMPDIR/atlas-ask-<port>.log`, 0600) holds ids, sizes, timings and codes, never the
token or the question. Without `--ask-upstream`, `GET /api/ask` answers `{ready: false}` and the panel says offline.

`examples/briefing/` is the SYNTHETIC example of all three; `test/e2e/briefing.e2e.mjs` drives it at 390 and 1440 px
against a fake z0bridge (portfolio sort/filter, row -> briefing, deep link, ask mid-stream / done / stop / global /
offline, no media requests, no console errors).

Small atlases: hubs, arms and inner labels are sized and revealed as if the ring were Sound Atlas's size (`LOOK_R` in
`src/render/atlas.js`), so a 200-item map at its overview reads like Sound Atlas at its overview and opens up on zoom.

## License

GPL-3.0-only. See [LICENSE](LICENSE). Bundled fonts are SIL OFL 1.1 (`assets/fonts/NOTICE.md`).
