// Where the phone's bottom sheet goes when an item is selected (a dot tapped, a list or portfolio row, a deep link,
// an in-app /<noun>/<slug> link). Pure, so node tests pin it. The desktop side panel has no snaps (null).
// With a briefing, the item opens in the sheet itself, never a separate page: raised to "half" so its header and
// leading sections (e.g. the links block) show above the map; a sheet already at "full" stays there.
//   { wide, target: "peek" | "half" | "full", view, briefing, play, media } -> "half" | "full" | null (leave it)
export function snapOnSelect({ wide = false, target = "peek", view = null, briefing = false, play = false, media = false } = {}) {
  if (wide) return null;
  if (briefing && view === "track") return target === "full" ? null : "half";
  if (target === "peek" && (!play || !media)) return "half";
  return null;
}

// An in-app item link (`/<noun>/<slug>`, same origin) -> its slug; anything else -> null (the browser follows it).
export function inAppSlug(href, { noun = "item", origin = "" } = {}) {
  if (typeof href !== "string") return null;
  let u; try { u = new URL(href, origin || "http://x"); } catch { return null; }
  if (origin && u.origin !== new URL(origin).origin) return null;
  const m = new RegExp(`^/${noun}/([^/?#]+)/?$`).exec(u.pathname);
  return m ? decodeURIComponent(m[1]).toLowerCase() : null;
}
