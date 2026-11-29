// The briefing: a full-height, typeset page for one item, built from sections the adapter declares.
// Pure string-in / string-out (no DOM), so node tests cover it; app.js paints it into the sheet or side panel.
//
// adapter.briefing(item, ctx) -> [section]. Every string is plain text (escaped here). Links pass only when they are
// http(s), relative paths ("/x", "./x", "../x"; never "//host") or "#..." anchors; anything else renders as text. A section is skipped when it
// has nothing to show. Each line can carry its own source: src = "label" | { label, href?, date? } | [those].
//
//   { type: "strip", items: [{ k, v, href?, tone? }] }                  header facts strip (wraps; mono values)
//   { type: "status", title?, steps: [{ id, name }], at: id, note? }    a pipeline with the current step lit
//   { type: "rows", title, note?, rows: [{ k, v, href?, src? }] }        key / value pairs (default when rows exist)
//   { type: "list", title, note?, items: [{ title, tag?, tone?, meta?, body?, href?, src? }], limit? }
//                                                                      evidence: a tag chip (Observed, Question ...)
//   { type: "timeline", title, note?, items: [{ date, title, body?, href?, src? }], limit? }   newest first as given
//   { type: "table", title, note?, columns: [{ k, name, num? }], rows: [{ ...cells, href? }], limit? }
//   { type: "meters", title, note?, items: [{ title, href?, value?, meta?, meters: [{ k, v, max }], links?, src? }] }
//   { type: "links", title, note?, links: [{ label, href, note? }] }    plain chips; with kinds / primary: buttons +
//                                                                      grouped artifacts (see "links with kinds")
//   { type: "callout", title, text, href?, src? }                        the one thing to do next
//   { type: "text", title, note?, text }
import { esc } from "./dom.js";

const SAFE = /^(https?:\/\/|\/(?!\/)|\.{1,2}\/|#)/i;
export const safeHref = (h) => (typeof h === "string" && SAFE.test(h.trim()) ? h.trim() : null);
const ext = (h) => /^https?:/i.test(h);
export const link = (txt, href) => {
  const h = safeHref(href);
  return h ? `<a href="${esc(h)}"${ext(h) ? ' target="_blank" rel="noopener"' : ""}>${esc(txt)}</a>` : esc(txt);
};
const has = (v) => v != null && v !== "" && !(Array.isArray(v) && !v.length);

// One source line (or several): "crm/accounts.csv:12 · checked 2026-11-20".
export function srcHTML(src) {
  if (!has(src)) return "";
  const one = (s) => (typeof s === "string" ? esc(s) : `${link(s.label ?? s.href ?? "source", s.href)}${s.date ? ` · ${esc(s.date)}` : ""}`);
  return `<span class="bs">${(Array.isArray(src) ? src : [src]).filter(has).map(one).join(" · ")}</span>`;
}
const head = (s, n) => (s.title ? `<h3 class="bh">${esc(s.title)}${n != null ? `<small>${esc(n)}</small>` : ""}${s.note ? `<em>${esc(s.note)}</em>` : ""}</h3>` : "");
const fold = (body, n = 280) => (has(body) ? `<p class="bbd${String(body).length > n ? " fold" : ""}">${esc(body)}</p>` : "");
const more = (all, lim, row, tag = "ol", cls = "bl") => {
  const L = all.slice(0, lim).map(row).join(""), R = all.slice(lim);
  return `<${tag} class="${cls}">${L}</${tag}>${R.length ? `<details class="bmore"><summary>${R.length} more</summary><${tag} class="${cls}">${R.map(row).join("")}</${tag}></details>` : ""}`;
};

const TYPES = {
  strip(s) {
    const its = (s.items ?? []).filter((x) => x && has(x.v)); if (!its.length) return "";
    return `<dl class="bstrip">${its.map((x) => `<div${x.tone ? ` style="--t:${esc(x.tone)}"` : ""}><dt>${esc(x.k)}</dt><dd>${link(x.v, x.href)}</dd></div>`).join("")}</dl>`;
  },
  status(s) {
    const steps = s.steps ?? [], at = steps.findIndex((x) => x.id === s.at); if (!steps.length) return "";
    return `${head({ title: s.title })}<ol class="bpipe" aria-label="${esc(s.title ?? "Status")}">${steps.map((x, i) => `<li class="${i < at ? "past" : i === at ? "now" : ""}"${i === at ? ' aria-current="step"' : ""}><i></i><span>${esc(x.name)}</span></li>`).join("")}</ol>${s.note ? `<p class="bnote">${esc(s.note)}</p>` : ""}`;
  },
  rows(s) {
    const rows = (s.rows ?? []).filter((r) => r && has(r.v)); if (!rows.length) return "";
    return `${head(s)}<dl class="bkv">${rows.map((r) => `<div><dt>${esc(r.k ?? "")}</dt><dd>${link(r.v, r.href)}${srcHTML(r.src)}</dd></div>`).join("")}</dl>`;
  },
  list(s) {
    const its = (s.items ?? []).filter((x) => x && has(x.title)); if (!its.length) return "";
    const row = (i) => `<li${i.tone ? ` style="--t:${esc(i.tone)}"` : ""}>${i.tag ? `<span class="btag">${esc(i.tag)}</span>` : ""}<div class="bt"><b>${link(i.title, i.href)}</b>${i.meta ? `<small>${esc(i.meta)}</small>` : ""}</div>${fold(i.body)}${srcHTML(i.src)}</li>`;
    return `${head(s, its.length)}${more(its, s.limit ?? 8, row)}`;
  },
  timeline(s) {
    const its = (s.items ?? []).filter((x) => x && has(x.title)); if (!its.length) return "";
    const row = (i) => `<li><time>${esc(i.date ?? "")}</time><div><b>${link(i.title, i.href)}</b>${fold(i.body, 220)}${srcHTML(i.src)}</div></li>`;
    return `${head(s, its.length)}${more(its, s.limit ?? 8, row, "ol", "btime")}`;
  },
  table(s) {
    const cols = s.columns ?? [], rows = s.rows ?? []; if (!cols.length || !rows.length) return "";
    const lim = s.limit ?? 12, tr = (r) => `<tr>${cols.map((c, j) => `<td${c.num ? ' class="n"' : ""}>${j === 0 ? link(r[c.k] ?? "", r.href) : esc(r[c.k] ?? "")}</td>`).join("")}</tr>`;
    return `${head(s, rows.length)}<div class="btab"><table><thead><tr>${cols.map((c) => `<th${c.num ? ' class="n"' : ""}>${esc(c.name)}</th>`).join("")}</tr></thead><tbody>${rows.slice(0, lim).map(tr).join("")}</tbody></table></div>${rows.length > lim ? `<p class="bnote">${rows.length - lim} more rows not shown</p>` : ""}`;
  },
  meters(s) {
    const its = (s.items ?? []).filter((x) => x && has(x.title)); if (!its.length) return "";
    const bar = (m) => { const k = Math.max(0, Math.min(1, (+m.v || 0) / (+m.max || 5))); return `<div class="bm"><span>${esc(m.k)}</span><i><b style="width:${(k * 100).toFixed(0)}%"></b></i><code>${esc(m.v ?? "–")}${m.max ? `/${esc(m.max)}` : ""}</code></div>`; };
    return `${head(s, its.length)}<div class="bms">${its.map((i) => `<article class="bmc"><div class="bt"><b>${link(i.title, i.href)}</b>${has(i.value) ? `<code class="bv">${esc(i.value)}</code>` : ""}</div>${i.meta ? `<p class="bnote">${esc(i.meta)}</p>` : ""}<div class="bmg">${(i.meters ?? []).map(bar).join("")}</div>${(i.links ?? []).length ? `<p class="blinks">${i.links.map((l) => link(l.label, l.href)).join(" · ")}</p>` : ""}${srcHTML(i.src)}</article>`).join("")}</div>`;
  },
  links(s) {
    const L = (s.links ?? []).filter((l) => l && has(l.label)); if (!L.length) return "";
    if (s.primary || s.kinds || L.some((l) => l.kind)) return artifactsHTML(s);
    return `${head(s)}<ul class="blk">${L.map((l) => `<li>${link(l.label, l.href)}${l.note ? `<small>${esc(l.note)}</small>` : ""}</li>`).join("")}</ul>`;
  },
  callout(s) {
    if (!has(s.text)) return "";
    return `<div class="bcall"><small>${esc(s.title ?? "Next")}</small><p>${link(s.text, s.href)}</p>${srcHTML(s.src)}</div>`;
  },
  text(s) { return has(s.text) ? `${head(s)}<p class="btext">${esc(s.text)}</p>` : ""; },
};
// --- links with kinds: the item's own artifacts (its site, a working demo, films, documents ...) --------------------
// { type: "links", title?, note?, primary?: [kind], kinds?: [[kind, label]] | { kind: label }, limit?: 6,
//   links: [{ label, href, kind, note?, badge?, tone? }] }
// The first link of each primary kind becomes a button (in `primary` order); the rest group by kind (in `kinds`
// order, then first seen), each with a small kind label and its host. A link is listed once (same href = same link).
// A group past `limit` links folds the rest under "N more". `badge` is a short plain-text status ("protected").
// Every link opens in a new tab (rel=noopener); an unsafe href renders as plain text, never a link.
export const hostOf = (h) => { const u = safeHref(h); if (!u) return ""; if (!ext(u)) return u.split(/[?#]/)[0]; try { return new URL(u).host.replace(/^www\./, ""); } catch { return ""; } };
const kindList = (k) => (Array.isArray(k) ? k : Object.entries(k ?? {}));
export function linkGroups(s) {
  const seen = new Set(), L = [];
  for (const l of s.links ?? []) { if (!l || !has(l.label)) continue; const key = safeHref(l.href) ?? `text:${l.kind}:${l.label}`; if (seen.has(key)) continue; seen.add(key); L.push(l); }
  const names = new Map(kindList(s.kinds)), primary = [], rest = [...L];
  for (const k of s.primary ?? []) { const i = rest.findIndex((l) => l.kind === k && safeHref(l.href)); if (i >= 0) primary.push(rest.splice(i, 1)[0]); }
  const order = [...names.keys(), ...rest.map((l) => l.kind ?? "")], groups = [];
  for (const k of [...new Set(order)]) { const ls = rest.filter((l) => (l.kind ?? "") === k); if (ls.length) groups.push({ kind: k, name: names.get(k) ?? k, links: ls }); }
  return { primary, groups, total: L.length };
}
const badge = (l) => (has(l.badge) ? `<em class="lbadge"${l.tone ? ` style="--t:${esc(l.tone)}"` : ""}>${esc(l.badge)}</em>` : "");
// Every artifact opens in a new tab, a same-site one too (a hosted demo is its own page; the atlas stays put).
const aOpen = (l, cls) => { const h = safeHref(l.href); return h ? `<a class="${cls}" href="${esc(h)}" target="_blank" rel="noopener">` : `<span class="${cls} off">`; };
const aClose = (l) => (safeHref(l.href) ? "</a>" : "</span>");
function artifactsHTML(s) {
  const { primary, groups, total } = linkGroups(s); if (!total) return "";
  const btn = (l) => `${aOpen(l, "lbtn")}<b>${esc(l.label)}${safeHref(l.href) ? " ↗" : ""}</b><small>${esc(hostOf(l.href) || l.note || "")}</small>${badge(l)}${aClose(l)}`;
  const row = (l) => `<li>${aOpen(l, "lrow")}<span>${esc(l.label)}</span><small>${esc([hostOf(l.href), l.note].filter(has).join(" · "))}</small>${aClose(l)}${badge(l)}</li>`;
  const lim = s.limit ?? 6;
  const group = (g) => `<div class="lgrp" data-kind="${esc(g.kind)}"><h4>${esc(g.name)}<small>${g.links.length}</small></h4>${more(g.links, lim, row, "ul", "llist")}</div>`;
  return `${head(s, total)}${primary.length ? `<div class="lprim">${primary.map(btn).join("")}</div>` : ""}${groups.length ? `<div class="lgrps">${groups.map(group).join("")}</div>` : ""}`;
}

// Older adapters (rows / items / text without a type) still render.
const typeOf = (s) => s.type ?? (s.rows ? "rows" : s.items ? "list" : s.text ? "text" : null);

export function sectionHTML(s) {
  const f = s && TYPES[typeOf(s)]; if (!f) return "";
  const html = f(s); return html ? `<section class="bsec b-${typeOf(s)}"${s.id ? ` data-sec="${esc(s.id)}"` : ""}>${html}</section>` : "";
}
export const sectionsHTML = (S) => (S ?? []).map(sectionHTML).join("");

// The page header: kicker (the item's lineage), the name, its sub-line.
// \`aside\` is engine-made markup (the pick / share buttons), never adapter text.
export function headerHTML({ kicker = [], name, sub, tone, aside = "" } = {}) {
  return `<header class="bhd"${tone ? ` style="--c:${esc(tone)}"` : ""}>${aside ? `<div class="bhx">${aside}</div>` : ""}${kicker.length ? `<p class="bk">${kicker.filter(has).map((k) => `<span>${esc(k)}</span>`).join("")}</p>` : ""}<h2>${esc(name)}</h2>${has(sub) ? `<p class="bsub">${esc(sub)}</p>` : ""}</header>`;
}
