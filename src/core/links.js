// Pretty links: /<noun>/<slug>, /room/<code>, /playlist/<id>. A host rewrites these paths to the app
// (Sound Atlas: /api/page with link previews; a static server can serve index.html). Slugs are made from the
// items in their order, so a server and the app agree on them.
export const kebab = (s) => String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");

// slugOf(item) -> words to kebab (default: name). A repeated slug gets -2, -3 … in item order.
export function slugIndex(items, slugOf = (t) => t.name) {
  const bySlug = new Map(), byId = new Map();
  for (const t of items) {
    const root = kebab(slugOf(t)) || "item";
    let s = root; for (let n = 2; bySlug.has(s); n++) s = `${root}-${n}`;
    bySlug.set(s, t); byId.set(t.id, s);
  }
  return { bySlug, byId };
}

export const ROOM = /^[a-z0-9]{6}$/;
// Reads a pretty path for `noun` (e.g. "company"); null when the path is the app's root (or anything else).
export function readPath(pathname, noun = "item") {
  const m = new RegExp(`^/(${noun}|room|playlist)/([^/?#]+)/?$`).exec(pathname); if (!m) return null;
  const k = decodeURIComponent(m[2]).toLowerCase();
  return m[1] === "room" ? (ROOM.test(k) ? { kind: "room", k } : null) : { kind: m[1] === noun ? "item" : m[1], k };
}
