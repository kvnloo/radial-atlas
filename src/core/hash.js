// URL hash state. The hash survives redirects that drop the query string (Vercel's protection-bypass 307), so the
// atlas keeps everything shareable there: query, lens, per-lens filters, picks, the selected item, view and browse.
// Pure: encode(state) -> "q=…&l=…" and decode(hash, valid) -> a partial state; the app applies it.
//
// state: { q, lens, gs: Map(lensId -> Set(groupId)), picks: Set, sel, view, browse, open, plist, pins: Set }
const join = (s) => [...s].join(",");

export function encode(state, { defaultLens = "path", defaultView = "library", defaultBrowse = "groups", defaultLayout = "radial", selInPath = false } = {}) {
  const h = new URLSearchParams();
  if (state.q) h.set("q", state.q);
  const g = [...(state.gs ?? new Map())].filter(([, v]) => v?.size).map(([k, v]) => `${k}:${[...v].join(".")}`).join(";");
  if (g) h.set("g", g);
  if (state.pins?.size) h.set("pin", join(state.pins));
  if (state.picks?.size) h.set("p", join(state.picks));
  if (state.dissect?.size) h.set("dx", join(state.dissect));
  if (state.facet) h.set("fc", state.facet);
  if (state.project) h.set("pr", state.project);
  if (state.layout && state.layout !== defaultLayout) h.set("m", state.layout);
  if (state.sel && !selInPath) h.set("t", state.sel);
  if (state.lens && state.lens !== defaultLens) h.set("l", state.lens);
  if (state.view && state.view !== defaultView) h.set("v", state.view);
  if (state.plist && !String(state.plist.id ?? state.plist).startsWith("page:")) h.set("pl", state.plist.id ?? state.plist);
  if ((state.view ?? defaultView) === "library" && state.browse && state.browse !== defaultBrowse) h.set("br", state.browse);
  if ((state.view ?? defaultView) === "library" && state.open) h.set("bo", state.open);
  if ((state.view ?? defaultView) === "library" && state.libMode === "grid") h.set("lm", "grid");
  return h.toString();
}

// valid: { lenses: [ids], views: [ids], browse: [ids], layouts?: [ids], item: (id) => bool, group: (lensId, gid) => bool, pin: (id) => bool, facet?: (id) => bool, project?: (id) => bool }
export function decode(hash, valid = {}) {
  const h = new URLSearchParams(String(hash ?? "").replace(/^#/, ""));
  const ok = (f, x) => (f ? f(x) : true);
  const out = { q: h.get("q") ?? "", gs: new Map(), picks: [], dissect: [], pins: new Set() };
  for (const part of (h.get("g") ?? "").split(";")) {
    const [k, v] = part.split(":"); if (!k || !v || (valid.lenses && !valid.lenses.includes(k))) continue;
    const ids = v.split(".").filter((x) => x && ok(valid.group && ((g) => valid.group(k, g)), x)); if (ids.length) out.gs.set(k, new Set(ids));
  }
  for (const p of (h.get("pin") ?? "").split(",")) if (p && ok(valid.pin, p)) out.pins.add(p);
  out.picks = (h.get("p") ?? "").split(",").filter((id) => id && ok(valid.item, id));
  out.dissect = (h.get("dx") ?? "").split(",").filter((id) => id && ok(valid.item, id));
  const fc = h.get("fc"); if (fc && ok(valid.facet, fc)) out.facet = fc;
  const pr = h.get("pr"); if (pr && ok(valid.project, pr)) out.project = pr;
  const m = h.get("m"); if (m && (!valid.layouts || valid.layouts.includes(m))) out.layout = m;
  const l = h.get("l"); if (l && (!valid.lenses || valid.lenses.includes(l))) out.lens = l;
  const v = h.get("v"); if (v && (!valid.views || valid.views.includes(v))) out.view = v;
  const br = h.get("br"); if (br && (!valid.browse || valid.browse.includes(br))) out.browse = br;
  const bo = h.get("bo"); if (bo && /^[\w-]+:/.test(bo)) out.open = bo;
  const lm = h.get("lm"); if (lm === "grid" || lm === "list") out.libMode = lm;
  const t = h.get("t"); if (t && ok(valid.item, t)) out.sel = t;
  out.plist = h.get("pl"); out.room = h.get("room");
  return out;
}
