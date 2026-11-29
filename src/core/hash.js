// URL hash state. The hash survives redirects that drop the query string (Vercel's protection-bypass 307), so the
// atlas keeps everything shareable there: query, lens, per-lens filters, picks, the selected item, view and browse.
// Pure: encode(state) -> "q=…&l=…" and decode(hash, valid) -> a partial state; the app applies it.
//
// state: { q, lens, gs: Map(lensId -> Set(groupId)), picks: Set, sel, view, browse, open, plist, pins: Set }
const join = (s) => [...s].join(",");

export function encode(state, { defaultLens = "path", defaultView = "library", defaultBrowse = "groups", selInPath = false } = {}) {
  const h = new URLSearchParams();
  if (state.q) h.set("q", state.q);
  const g = [...(state.gs ?? new Map())].filter(([, v]) => v?.size).map(([k, v]) => `${k}:${[...v].join(".")}`).join(";");
  if (g) h.set("g", g);
  if (state.pins?.size) h.set("pin", join(state.pins));
  if (state.picks?.size) h.set("p", join(state.picks));
  if (state.sel && !selInPath) h.set("t", state.sel);
  if (state.lens && state.lens !== defaultLens) h.set("l", state.lens);
  if (state.view && state.view !== defaultView) h.set("v", state.view);
  if (state.plist && !String(state.plist.id ?? state.plist).startsWith("page:")) h.set("pl", state.plist.id ?? state.plist);
  if ((state.view ?? defaultView) === "library" && state.browse && state.browse !== defaultBrowse) h.set("br", state.browse);
  if ((state.view ?? defaultView) === "library" && state.open) h.set("bo", state.open);
  return h.toString();
}

// valid: { lenses: [ids], views: [ids], browse: [ids], item: (id) => bool, group: (lensId, gid) => bool, pin: (id) => bool }
export function decode(hash, valid = {}) {
  const h = new URLSearchParams(String(hash ?? "").replace(/^#/, ""));
  const ok = (f, x) => (f ? f(x) : true);
  const out = { q: h.get("q") ?? "", gs: new Map(), picks: [], pins: new Set() };
  for (const part of (h.get("g") ?? "").split(";")) {
    const [k, v] = part.split(":"); if (!k || !v || (valid.lenses && !valid.lenses.includes(k))) continue;
    const ids = v.split(".").filter((x) => x && ok(valid.group && ((g) => valid.group(k, g)), x)); if (ids.length) out.gs.set(k, new Set(ids));
  }
  for (const p of (h.get("pin") ?? "").split(",")) if (p && ok(valid.pin, p)) out.pins.add(p);
  out.picks = (h.get("p") ?? "").split(",").filter((id) => id && ok(valid.item, id));
  const l = h.get("l"); if (l && (!valid.lenses || valid.lenses.includes(l))) out.lens = l;
  const v = h.get("v"); if (v && (!valid.views || valid.views.includes(v))) out.view = v;
  const br = h.get("br"); if (br && (!valid.browse || valid.browse.includes(br))) out.browse = br;
  const bo = h.get("bo"); if (bo && /^[\w-]+:/.test(bo)) out.open = bo;
  const t = h.get("t"); if (t && ok(valid.item, t)) out.sel = t;
  out.plist = h.get("pl"); out.room = h.get("room");
  return out;
}
