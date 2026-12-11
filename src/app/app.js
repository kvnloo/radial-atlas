// createAtlasApp({ root, adapter }): the Sound Atlas app shell over any data set. The radial atlas above, a spring
// bottom sheet below (a side panel on wide screens) with search, a player, paired tabs (item · similar · library ·
// community) and the body. State lives in the URL hash so it survives redirects that drop the query string.
// Extracted from Sound Atlas (fframestudio web/src/music-atlas/app.js); every domain word, colour, lens, card and
// scorer now comes from the adapter (see README "Adapter contract").
import { createAtlas } from "../render/atlas.js";
import { shade } from "../core/color.js";
import { search, prepHay, expander, DIM, attachVectors } from "../core/search.js";
import { neighbours as nearest, tuneMatch } from "../core/similar.js";
import { organise, lensStops, measure, leafOrder, validateAdapter, validateItems } from "../core/adapter.js";
import { validateSurface } from "../core/surface.js";
import { encode as encodeHash, decode as decodeHash } from "../core/hash.js";
import * as browse from "../core/browse.js";
import { slugIndex, readPath } from "../core/links.js";
import { grid, track as beatTrack } from "../core/beats.js";
import { haptic, pressable, pressRing, setSoundFeel, getSoundFeel, setHapticAudioGuard, stickySnap, HOLD, SLOP, FORCE } from "../ui/gestures.js";
import { configure, online } from "../ui/config.js";
import * as social from "../ui/social.js";
import * as cast from "../ui/cast.js";
import { party, join as joinParty, leave as leaveParty, heard, onEnded as partyEnded, setNudge, drift, rid as roomId } from "../ui/party.js";
import { renderSVG, encode as qrEncode } from "../ui/qr.js";
import { loadModel, modelReady, embed } from "../ui/model.js";
import { $, esc, mmss, toast, copy, sheetUI, sendLink } from "../ui/dom.js";
import { shellHTML, tabsOf, ALL_VIEWS } from "./shell.js";
import { sseReader, formatAnswer } from "../ui/ask.js";
import { sectionsHTML, sectionHTML, headerHTML, safeHref, link } from "../ui/briefing.js";
import { portfolioModel, nextSort } from "../core/portfolio.js";
import { snapOnSelect, inAppSlug } from "../core/sheet.js";
import { createRowEntrance, filmSettled, filmMode } from "../core/film.js";

export async function createAtlasApp({ root = document.body, adapter: AD, base = null } = {}) {
  const bad = validateAdapter(AD); if (bad.length) throw new Error("adapter: " + bad.join("; "));
  const surf = validateSurface(AD); if (surf.unknown.length) console.warn("[atlas-engine] unknown adapter keys:", surf.unknown);
  const appAC = new AbortController(), appSig = { signal: appAC.signal }, appROs = [];
  const observeRO = (cb, ...els) => { const ro = new ResizeObserver(cb); for (const el of els) if (el) ro.observe(el); appROs.push(ro); return ro; };
  if (!root.querySelector("#atlas")) root.insertAdjacentHTML("afterbegin", shellHTML(AD));
  if (AD.caps === false) document.documentElement.style.setProperty("--caps", "none");
  // adapter.media === false: a data set with nothing to play. No transport (play/pause, prev/next, scrub, radio,
  // cast) is drawn, rows open the item's page instead of playing it, and the player row is just its title strip.
  const MEDIA = AD.media !== false; document.documentElement.dataset.media = MEDIA ? "on" : "off";
  // adapter.panel === "wide": the desktop side panel is a reading width (briefings, the portfolio table), not a card.
  if (AD.panel === "wide") document.documentElement.dataset.panel = "wide";
  const NS = AD.id ?? "atlas";
  configure({ api: AD.api ?? null, ns: NS, name: AD.title });
  const LENSES = AD.lenses?.length ? AD.lenses : [{ id: "path", name: AD.levels[0] }];
  const NOUN = AD.noun ?? ["item", "items"], noun = (n) => (n === 1 ? NOUN[0] : NOUN[1]);
  const V = { track: "Track", similar: "Similar", library: "Library", portfolio: "Portfolio", ask: "Ask", community: "Community", ...(AD.views ?? {}) };
  const PICKS = { label: "♥ Liked", title: "Only the ones you liked", ...(AD.picks ?? {}) };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  base ??= new URLSearchParams(location.search).get("data") ?? document.body.dataset.base ?? "./";
  const hayFn = AD.hay ?? ((x) => ({ title: x.name, author: x.sub, meta: x.path.map((p) => p[1]).join(" "), desc: x.text ?? "" }));
  const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(`${NS}-${k}`)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(`${NS}-${k}`, JSON.stringify(v)) };
  setSoundFeel(!reduced && store.get("soundFeel", AD.soundFeel === true));

  // The active organisation decides an item's group (ring 1) and every colour on the page: the legend, the atlas
  // wedges, list headers, rows, card and player all read from these.
  let all = [], byId = new Map(), why = new Map(), nbrs = [], result = { hits: [], ranked: false }, qv = null, like = null, share = null;
  const orgs = {}; const orgFor = (id) => (orgs[id] ??= organise(AD, id, all));
  let org = null, lensFn = null, atlasIds = "", sim = [], simSeed = null, bestIds = new Set();
  const grpOf = (t) => org.of(t);
  const grp = (id) => org.byId[id];
  const sub = (t) => { const a = org.path(t)[1]; return [a[0], a[1], a[3]]; }; // ring 2 as [id, name, tint]
  const tintCache = new Map();
  const tinted = (gid, tint) => { const k = gid + "|" + tint; let c = tintCache.get(k); if (!c) { const b = grp(gid)?.night ?? "#8f8a80"; tintCache.set(k, (c = tint ? shade(b, tint) : b)); } return c; };
  const tone = (t) => (t && ((lensFn && lensFn(t)) || tinted(grpOf(t), sub(t)[2]))) || "#5fd3dc";
  const buzz = () => haptic("touch");
  const wide = () => geo.W >= 900;

  // VIEWS: every view this atlas can show; TABS: the ones with a tab, in order. track + similar need a selection.
  const VIEWS = ALL_VIEWS.filter((v) => (v !== "portfolio" || AD.portfolio) && (v !== "ask" || AD.ask?.global) && (v !== "dissect" || AD.dissect)), TABS = tabsOf(AD);
  const needsSel = (v) => v === "track" || v === "similar";
  const HOME = VIEWS.includes(AD.home) && !needsSel(AD.home) ? AD.home : "library"; // the list view a fresh visit lands on
  // Chips, search and group holds filter the list you are looking at: the portfolio stays the portfolio.
  const toList = () => { if (state.view !== "portfolio" && state.view !== "library") state.view = HOME; };
  const MODES = [["groups", AD.browseGroups ?? LENSES[0].name], ...(AD.browse ?? []).map((M) => [M.id, M.name]), ["recent", "Recent"]];
  const LAYOUTS = Array.isArray(AD.layouts) && AD.layouts.length ? AD.layouts : ["radial"];
  const DEF_LAYOUT = AD.defaultLayout ?? LAYOUTS[0];
  const FACETS = AD.facets ?? [];
  const state = { view: HOME, queue: "library", lens: "path", layout: DEF_LAYOUT, theme: store.get("theme", AD.defaultTheme ?? "dark"), facet: null, project: null, libMode: store.get("libMode", AD.defaultLibMode ?? "list"),
    q: "", gs: new Map(), pins: new Set(), picksOnly: false, sel: null, picks: new Set(store.get("picks", [])), dissect: new Set(), radio: null, plist: null,
    browse: "groups", open: null, recent: store.get("recent", []), lanesOff: new Set(), mapFeel: null };
  const playedIds = new Set();

  // --- elements ---------------------------------------------------------------------------------
  const canvas = $("#atlas"), sheet = $("#sheet"), rail = $("#rail"), body = $("#body"), q = $("#q"), chips = $("#chips"), audio = $("#audio");
  if (!online() && $("#pc")) { $("#pc").hidden = true; } // casting needs the relay

  // --- bottom sheet with spring physics -----------------------------------------------------------
  const sh = { y: innerHeight, v: 0, target: "peek", raf: 0, drag: null };
  // Geometry is measured once per resize, never per frame (reading layout inside rAF forces a recalc every frame).
  const geo = { H: innerHeight, W: innerWidth, top: 40, sat: 0, sab: 0, dock: 250, views: 210, rail: 0 };
  let kickMap = () => {};
  const setSheetY = (y) => { kickMap(); sheet.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0)`; rail.style.transform = wide() ? "" : `translate3d(0, ${(y - geo.rail).toFixed(2)}px, 0)`; };
  const inset = Object.assign(document.createElement("div"), { style: "position:fixed;visibility:hidden;pointer-events:none;top:0;height:env(safe-area-inset-top,0px);width:env(safe-area-inset-bottom,0px)" });
  document.body.appendChild(inset);
  const zrect = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el), z = +cs.zoom || 1; const k = z !== 1 && Math.abs(r.width - parseFloat(cs.width)) < 1 ? z : 1; return { left: r.left * k, bottom: r.bottom * k }; };
  function measureGeo() { geo.H = innerHeight; geo.W = innerWidth; geo.sat = inset.offsetHeight; geo.sab = inset.offsetWidth; geo.top = zrect($(".top")).bottom + 4; geo.left = zrect(sheet).left; geo.dock = body.offsetTop; geo.views = $("#views").offsetTop; geo.rail = wide() ? 0 : rail.offsetHeight; }
  const snaps = () => { const H = geo.H; return { peek: H - geo.views - geo.sab, half: Math.round(H * 0.5), full: 72 + geo.sat }; };
  // The player's density follows the pane, three steps (style.css). It flips as a drag crosses into a snap's
  // catchment, and the re-layout is FLIPped relative to the sheet, so each control glides from where it was.
  const DENSITY = { peek: 0, find: 0, half: 1, full: 2, side: 2 };
  const FLIP = ["#pv", "#pp", "#pn", "#pt", "#ph", "#pr", "#pc", "#ps", "#pm", "#player .scrub", "#views", "#body"];
  const snapFor = (name) => (wide() ? "side" : name === "full" && document.activeElement === q ? "find" : name);
  function setSnap(name) {
    const was = sheet.dataset.snap; if (was === name) return;
    if (reduced || !was || DENSITY[was] === DENSITY[name]) { sheet.dataset.snap = name; return; }
    const els = FLIP.map((s) => $(s)).filter(Boolean), s0 = sheet.getBoundingClientRect(), r0 = els.map((e) => e.getBoundingClientRect());
    sheet.dataset.snap = name;
    const s1 = sheet.getBoundingClientRect();
    els.forEach((e, i) => {
      const a = r0[i], b = e.getBoundingClientRect(); if (!b.width) return;
      if (!a.width) return e.animate([{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: 70, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
      const text = e.id === "pt" || e.id === "pm", wideEl = text || e.id === "body" || e.id === "views" || e.classList.contains("scrub");
      const dx = a.left - s0.left - (b.left - s1.left), dy = a.top - s0.top - (b.top - s1.top), sx = wideEl ? 1 : a.width / b.width, sy = wideEl ? 1 : a.height / b.height;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01) return;
      e.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, transformOrigin: "0 0", ...(text ? { opacity: 0.35 } : {}) }, { transform: "none", transformOrigin: "0 0", opacity: 1 }], { duration: 380, easing: "cubic-bezier(.22, 1.18, .36, 1)" });
    });
  }
  function sheetTo(name, v = 0) { const felt = sheet.dataset.snap === snapFor(name); setSnap(snapFor(name)); if (wide()) return; if (sh.target !== name && !felt) haptic("touch"); sh.target = name; sh.v = v; if (!sh.raf) sh.raf = requestAnimationFrame(sheetStep); renderMetro(); atlasRefit(); }
  let shLast = 0;
  function sheetStep(now) {
    sh.raf = 0;
    const dt = Math.min(32, now - (shLast || now)) / 1000; shLast = now;
    const goal = snaps()[sh.target];
    if (reduced) { sh.y = goal; sh.v = 0; }
    else { const k = 520, c = 2 * Math.sqrt(k) * 0.92; const a = -k * (sh.y - goal) - c * sh.v; sh.v += a * dt; sh.y += sh.v * dt; } // slightly under-damped spring
    setSheetY(sh.y);
    if (Math.abs(sh.y - goal) > 0.4 || Math.abs(sh.v) > 4) sh.raf = requestAnimationFrame(sheetStep); else { sh.y = goal; setSheetY(goal); shLast = 0; }
  }
  let heldGesture = false;
  function sheetPointer() {
    // The sort + filter rail rides the sheet's top edge and reads as its header, so a vertical drag there moves the
    // sheet too; its chips still scroll sideways and tap (the drag claims the pointer after 8 px of vertical travel).
    const grabs = [$(".grab"), $("#player"), $(".dock"), rail];
    const eatClick = () => { const f = (e) => { e.stopPropagation(); e.preventDefault(); }; addEventListener("click", f, { capture: true, once: true }); setTimeout(() => removeEventListener("click", f, { capture: true }), 450); };
    const grabbed = (on) => sheet.classList.toggle("grabbed", on);
    const down = (e) => {
      const onRail = e.currentTarget === rail, onQ = !onRail && !!e.target.closest("#q");
      if (wide() || sh.drag || (onRail ? e.target.closest("#sortmenu, #sortbtn, #facetmenu, #facetbtn") || sm.open || fmOpen : e.target.closest("button, .scrub, .filt") || (!onQ && e.target.closest("input")))) return;
      sh.drag = { x0: e.clientX, player: !!e.target.closest("#player"), y0: e.clientY, s0: sh.y, t: performance.now(), y: e.clientY, v: 0, moved: false, rail: onRail, q: onQ, pending: onRail || onQ };
      if (onRail || onQ) return;
      e.currentTarget.setPointerCapture(e.pointerId); cancelAnimationFrame(sh.raf); sh.raf = 0; grabbed(true);
    };
    const move = (e) => {
      const d = sh.drag; if (!d) return;
      if (d.pending) {
        const ax = Math.abs(e.clientX - d.x0), ay = Math.abs(e.clientY - d.y0);
        if ((d.rail && heldGesture) || (ax > 8 && ax > ay)) { sh.drag = null; return; }
        if (ay < 8) return;
        if (d.q && document.activeElement === q) q.blur();
        d.pending = false; d.y0 = d.y = e.clientY; d.s0 = sh.y; d.t = performance.now();
        e.target.setPointerCapture?.(e.pointerId); cancelAnimationFrame(sh.raf); sh.raf = 0; grabbed(true); eatClick();
      }
      const now = performance.now(), dy = e.clientY - d.y0; if (Math.abs(dy) > 4) d.moved = true;
      d.v = ((e.clientY - d.y) / Math.max(1, now - d.t)) * 1000; d.y = e.clientY; d.t = now;
      const S = snaps(); let y = d.s0 + dy, wall = 0;
      if (y < S.full) { wall = -1; y = S.full - (S.full - y) * 0.25; }
      else if (y > S.peek) { wall = 1; y = S.peek + (y - S.peek) * 0.25; }
      if (wall !== 0 && wall !== d.wall) haptic("boundary", { velocity: Math.min(1, Math.abs(d.v) / 1400) });
      d.wall = wall;
      sh.y = y; setSheetY(y);
      const near = y > (S.peek + S.half) / 2 ? "peek" : y > (S.half + S.full) / 2 ? "half" : "full", snap = snapFor(near);
      if (DENSITY[sheet.dataset.snap] !== DENSITY[snap]) { setSnap(snap); haptic("detent", { velocity: Math.min(1, Math.abs(d.v) / 1200) }); }
    };
    const up = (e) => {
      const d = sh.drag; sh.drag = null; if (!d) return;
      grabbed(false);
      if (d.pending) return;
      if ((d.rail || d.q) && !d.moved) return sheetTo(sh.target);
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0; // swipe the player sideways: next / previous
      if (d.player && Math.abs(dx) > 56 && Math.abs(dx) > 1.6 * Math.abs(dy)) { sheetTo(sh.target); haptic("touch"); const pt = $("#pt"); pt.classList.remove("sw-l", "sw-r"); void pt.offsetWidth; pt.classList.add(dx < 0 ? "sw-l" : "sw-r"); return step(dx < 0 ? 1 : -1); }
      if (!d.moved) return sheetTo(sh.target === "peek" ? "half" : sh.target === "half" ? "full" : "half");
      const S = snaps(), proj = sh.y + d.v * 0.18;
      const name = Object.entries(S).sort((a, b) => Math.abs(a[1] - proj) - Math.abs(b[1] - proj))[0][0];
      sheetTo(name, d.v);
    };
    for (const g of grabs) { g.addEventListener("pointerdown", down); g.addEventListener("pointermove", move); g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up); }
    let ty = null; // pull the list down from its top to lower the sheet
    body.addEventListener("touchstart", (e) => { ty = body.scrollTop <= 0 ? e.touches[0].clientY : null; }, { passive: true });
    body.addEventListener("touchmove", (e) => { if (heldGesture) return; if (ty !== null && e.touches[0].clientY - ty > 70 && sh.target !== "peek") { ty = null; sheetTo(sh.target === "full" ? "half" : "peek"); } }, { passive: true });
  }

  // --- atlas --------------------------------------------------------------------------------------
  let hoverNode = null;
  const A = createAtlas({
    canvas, lite: cast.isTV, leafOrder: leafOrder(AD), title: AD.title, caps: AD.caps !== false, levels: AD.levels, layoutOpts: AD.layout ?? {}, layoutMode: state.layout,
    leafImage: AD.leafImage ?? null, leafCard: AD.leafCard ?? null, drawIcon: AD.drawIcon ?? null, animatedItem: AD.animatedItem ?? null,
    guardLabels: AD.guardLabels ?? false, keepEdgeTag: AD.keepEdgeTag ?? null,
    pose: AD.motion?.pose, tuftOf: AD.motion?.tuftOf, decay: AD.motion?.decay ?? (() => 5),
    ringed: (t) => t.src === "mine", big: (t) => state.picks.has(t.id), activity: AD.activity ?? null,
    region: () => {
      const top = geo.top;
      if (wide()) return { x: 0, y: top, w: geo.left, h: geo.H - top };
      const bottom = Number.isFinite(sh.y) ? sh.y : snaps()[sh.target]; return { x: 0, y: top, w: geo.W, h: Math.max(140, bottom - top - geo.rail) };
    },
    onHover: (n) => { hoverNode = n; syncCrossLinks(); },
    onSecondaryTap: (n) => { if (AD.dissect && n?.level === 4) toggleDissect(n.id); },
    onHold: (phase, n, x, y) => {
      if (phase === "arm") return pressRing.arm(x, y, n?.level === 4 ? tone(n.t) : n ? colorOfNode(n) : null);
      if (phase === "cancel") return pressRing.hide();
      if (phase === "move") { pressRing.move(x, y); if (au && n?.level === 4 && n.t !== au.t) audition(n.t); return; }
      if (phase === "end") return au ? endAudition(n?.level === 4) : pressRing.hide();
      // fire: an item auditions (or previews); a ring-1 group filters to itself; any other ring zooms to its wedge.
      if (n?.level === 4) { haptic("press"); return audition(n.t); }
      pressRing.hide(); if (!n) return;
      haptic("keep");
      if (n.level === 1) { toggleGroup(n.top); toList(); like = null; const nm = grp(n.top)?.name ?? n.top; toast(groupOn(n.top) ? `Only ${nm} · hold again to undo` : `${nm} filter off`); return run({ fly: true }); }
      A.focus(n.id); showNode(n); renderMetro();
    },
    onDown: (n) => { if (n?.level === 4) { warm(n.t); AD.onContact?.(n.t); } },
    onDetent: (d = 1) => haptic("detent", { pitch: 0.85 + d * 0.12 }),
    onGroup: () => haptic("boundary"),
    onCamera: () => layerCam(),
    onLayer: (k) => { buzz(); toggleLane(k); },
    onTap: (n) => {
      if (!n && state.mapFeel) { state.mapFeel = null; renderMetro(); return lightGroup(); }
      if (!n) { if (A.focusId !== "root") { const up = A.graph.byId.get(A.focusId)?.parent ?? A.graph.root; A.focus(up.id); showNode(up); renderMetro(); } return; }
      buzz();
      if (n.level === 4) return select(n.id, { play: MEDIA, fly: !A.inView(n.id, 56), view: "track" });
      // the map is the filter: a group's name lights that group in place; tap the lit one to go in
      if (n.level === 1 && n.top && state.mapFeel !== n.top && state.layout === "radial") { state.mapFeel = n.top; renderMetro(n); return lightGroup(); }
      state.mapFeel = null;
      const to = n.id === A.focusId ? n.parent ?? A.graph.root : n;
      A.focus(to.id); showNode(to); renderMetro(to);
    },
  });
  let lit = 0;
  function lightGroup() { buzz(); const ids = state.mapFeel ? A.graph.leaves.filter((n) => n.top === state.mapFeel).map((n) => n.id) : null; if (!result.ranked) A.setLit(ids); lit = ids?.length ?? 0; renderPlayer(); }
  kickMap = () => A.kick();
  const colorOfNode = (n) => grp(n.top)?.night ?? null;

  // --- layouts, themes, facets, dissect, metro breadcrumb & lightbox ---------------------------------------
  let fmOpen = false;
  const CMD_MENU = !!AD.commandMenu;
  const DEF_THEME = AD.defaultTheme === "light" ? "light" : "dark";
  const LAYOUT_WORDS = { radial: "Radial", tree: "Tree", wall: "Wall" };
  function setTheme(t) {
    const next = t === "light" ? "light" : "dark";
    state.theme = next; store.set("theme", next);
    document.documentElement.dataset.theme = next;
    A.setTheme(next);
    const btn = $("#theme"); if (btn) { btn.setAttribute("aria-pressed", String(next === "light")); btn.textContent = next === "light" ? "☀" : "◐"; }
    if (CMD_MENU) { renderChips(); if (sm.open && !sm.held) renderCommandMenu(); }
  }
  function setLayout(mode, save = true) {
    if (!LAYOUTS.includes(mode)) return;
    state.layout = mode;
    A.setLayoutMode(mode, true);
    document.querySelectorAll("#modes [data-layout]").forEach((b) => { const on = b.dataset.layout === mode; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
    syncCrossLinks(); renderMetro();
    if (CMD_MENU) { renderChips(); if (sm.open && !sm.held) renderCommandMenu(); }
    if (save) { haptic("touch"); saveHash(); }
  }
  $("#modes")?.addEventListener("click", (e) => { const b = e.target.closest("[data-layout]"); if (b) setLayout(b.dataset.layout); });
  $("#theme")?.addEventListener("click", () => { buzz(); setTheme(state.theme === "dark" ? "light" : "dark"); });

  function setFacet(id, save = true) {
    state.facet = id && FACETS.some((f) => f.id === id) ? id : null;
    const f = FACETS.find((x) => x.id === state.facet);
    const fn = $("#facetname"), fb = $("#facetbtn");
    if (fn) fn.textContent = f ? f.name : (AD.facetLabel ?? "Filter");
    if (fb) fb.classList.toggle("on", !!f);
    closeFacet();
    if (save) { buzz(); toList(); like = null; run({ fly: true }); }
    if (CMD_MENU && sm.open && !sm.held) renderCommandMenu();
  }
  function openFacet() {
    const menu = $("#facetmenu"); if (!menu) return;
    fmOpen = true;
    const byGrp = new Map();
    for (const f of FACETS) { const k = f.group ?? "Groups"; (byGrp.get(k) ?? byGrp.set(k, []).get(k)).push(f); }
    let html = `<button role="menuitem" data-facet="" class="${!state.facet ? "on" : ""}"><b>${esc(AD.facetLabel ?? "Filter")}</b><small>all ${all.length}</small></button>`;
    for (const [g, list] of byGrp) {
      html += `<div class="fm-h">${esc(g)}</div>` + list.map((f) => {
        const cnt = all.reduce((n, t) => n + (f.test(t) ? 1 : 0), 0);
        return `<button role="menuitem" data-facet="${esc(f.id)}" class="${state.facet === f.id ? "on" : ""}" style="--fc:${f.color ?? "var(--acc)"}">${f.color ? `<i></i>` : ""}<b>${esc(f.name)}</b><small>${cnt}</small></button>`;
      }).join("");
    }
    menu.innerHTML = html; menu.hidden = false; void menu.offsetWidth; menu.classList.add("on"); $("#facetbtn")?.classList.add("open");
  }
  function closeFacet() {
    const menu = $("#facetmenu"); if (!menu) return;
    fmOpen = false; menu.classList.remove("on"); $("#facetbtn")?.classList.remove("open");
    setTimeout(() => { if (!fmOpen) menu.hidden = true; }, 160);
  }
  $("#facetbtn")?.addEventListener("click", (e) => { e.stopPropagation(); buzz(); fmOpen ? closeFacet() : openFacet(); });
  $("#facetmenu")?.addEventListener("click", (e) => { const b = e.target.closest("[data-facet]"); if (b) setFacet(b.dataset.facet || null); });
  document.addEventListener("pointerdown", (e) => { if (fmOpen && !e.target.closest("#facetmenu, #facetbtn")) closeFacet(); }, { capture: true, signal: appAC.signal });

  let projects = [];
  function projectList() { return typeof AD.projects === "function" ? AD.projects(all) : (AD.projects ?? projects); }
  function setProject(id, save = true) {
    const list = projectList();
    state.project = id && list.some((p) => p.id === id) ? id : null;
    const P = list.find((p) => p.id === state.project);
    if (save) {
      buzz();
      run({ fly: true }).then(() => {
        if (P?.itemIds?.length) {
          const keep = new Set(P.itemIds), near = new Set(P.greyIds ?? []);
          A.setLit([...keep, ...near]);
          A.flyToIds([...keep, ...near], 720);
        }
      });
      if (P) toast(`${AD.menuLabels?.shipToast ?? "Scope"}: ${P.name}`);
    }
    if (CMD_MENU && sm.open && !sm.held) renderCommandMenu();
  }

  function syncCrossLinks() {
    if (AD.dissect && state.dissect.size > 0) {
      const items = [...state.dissect].map((id) => byId.get(id)).filter(Boolean);
      const shared = AD.dissect.sharedNodes?.(items, A.graph) ?? [];
      A.setDissect(state.dissect, shared);
      A.setCrossLinks(AD.dissect.crossLinks?.(items, A.graph) ?? []);
      return;
    }
    A.setDissect([], []);
    const f = state.facet && FACETS.find((x) => x.id === state.facet);
    if (f?.crossLinks) { A.setCrossLinks(f.crossLinks(A.graph, all)); return; }
    const probe = hoverNode?.level === 4 ? hoverNode.t : (state.sel ? byId.get(state.sel) : null);
    if (probe && AD.itemLinks) { A.setCrossLinks(AD.itemLinks(probe, A.graph)); return; }
    A.setCrossLinks(null);
  }
  function toggleDissect(id) {
    if (!AD.dissect || !byId.has(id)) return;
    const on = !state.dissect.has(id);
    if (on) { state.dissect.add(id); haptic("keep"); } else { state.dissect.delete(id); haptic("release"); }
    syncCrossLinks(); renderChips(); renderViews(); renderPlayer();
    if (state.view === "dissect" || state.view === "track" || state.view === "library") renderBody(false);
    saveHash();
    if (state.dissect.size >= 2) A.flyToIds([...state.dissect], 650);
    toast(on ? `Added to Dissect (${state.dissect.size})` : `Removed from Dissect (${state.dissect.size})`);
  }
  function clearDissect() {
    if (!state.dissect.size) return;
    state.dissect.clear(); haptic("release"); syncCrossLinks(); renderChips(); renderViews(); renderPlayer(); renderBody(false); saveHash();
  }
  function setLibMode(m) {
    state.libMode = m === "grid" ? "grid" : "list";
    store.set("libMode", state.libMode);
    if (state.view === "library") renderBody(false);
    saveHash();
  }

  function renderMetro(node = null) {
    const el = $("#metro"); if (!el || !AD.metroCard) return;
    const n = node ?? (A.focusId && A.focusId !== "root" ? A.graph.byId.get(A.focusId) : state.sel ? A.graph.byId.get(state.sel) : null);
    const hidePhone = !wide() && sh.target !== "peek";
    if (!n || n.level === 0 || hidePhone) { el.hidden = true; return; }
    const chain = []; for (let cur = n; cur && cur.level > 0; cur = cur.parent) chain.unshift(cur);
    const top = chain[0], c = top ? (grp(top.top)?.night ?? "var(--acc)") : "var(--acc)";
    const rows = AD.levels.map((lv, i) => {
      const m = chain[i];
      const ic = m && AD.iconSVG ? AD.iconSVG(m) : `<span>0${i + 1}</span>`;
      let val = m ? esc(m.name) : "";
      if (i === 3) {
        if (m) val = `<em>${esc(m.name)}</em>`;
        else if (chain[2]) val = `<em>${chain[2].children.length} ${noun(chain[2].children.length)}</em>`;
        else if (chain[1]) { const cnt = chain[1].children.reduce((s, w) => s + w.children.length, 0); val = `<em>${cnt} ${noun(cnt)}</em>`; }
        else if (chain[0]) { const cnt = A.graph.leaves.filter((l) => l.top === chain[0].top).length; val = `<em>${cnt} ${noun(cnt)}</em>`; }
      }
      if (!val) return "";
      const thumb = i === 3 && m?.t && AD.thumbHTML ? `<span class="mt-th">${AD.thumbHTML(m.t)}</span>` : `<span class="mt-ic">${ic}</span>`;
      return `<button type="button" class="mt-row lv${i + 1}${m?.id === n.id ? " on" : ""}" data-mgo="${esc(m?.id ?? "")}">${thumb}<span class="mt-t"><small>0${i + 1} ${esc(lv)}</small><b class="${i === 0 ? "sf" : i === 2 ? "mn" : ""}">${val}</b></span></button>`;
    }).filter(Boolean).join("");
    el.style.setProperty("--mc", c);
    el.innerHTML = `<div class="mt-in">${rows}<button type="button" class="mt-x" data-mclear aria-label="Clear focus">×</button></div>`;
    el.hidden = false;
  }
  $("#metro")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-mclear]")) { buzz(); state.mapFeel = null; A.setLit(null); A.fitAll(650); showNode(null); renderMetro(A.graph.root); return; }
    const b = e.target.closest("[data-mgo]"); if (!b || !b.dataset.mgo) return;
    const target = A.graph.byId.get(b.dataset.mgo); if (!target) return;
    buzz(); if (target.level === 4) select(target.id, { fly: true, view: "track" }); else { A.focus(target.id); showNode(target); renderMetro(target); }
  });

  // Fullscreen swipe lightbox (ported from Sound Atlas / Taste Atlas deck.js gestures)
  const lbx = $("#lbx"); let lbxState = null;
  function openLightbox(id = state.sel, customList = null) {
    if (!lbx || !AD.lightbox) return;
    const list = customList ?? (state.dissect.size > 1 && state.view === "dissect" ? [...state.dissect].map((x) => byId.get(x)).filter(Boolean) : result.hits.map((h) => h.t));
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((x) => x.id === id));
    lbxState = { list, idx };
    renderLightbox();
    lbx.hidden = false; requestAnimationFrame(() => lbx.classList.add("on"));
    haptic("touch");
  }
  function closeLightbox() {
    if (!lbx || lbx.hidden) return;
    lbx.classList.remove("on"); lbxState = null;
    setTimeout(() => { if (!lbxState) { lbx.hidden = true; lbx.innerHTML = ""; } }, 220);
  }
  function stepLightbox(d) {
    if (!lbxState) return;
    const next = lbxState.idx + d;
    if (next < 0 || next >= lbxState.list.length) { haptic("error"); return; }
    lbxState.idx = next; haptic("touch"); renderLightbox();
    const cur = lbxState.list[next];
    if (cur && byId.has(cur.id)) select(cur.id, { fly: false, keepScroll: true });
  }
  function renderLightbox() {
    if (!lbx || !lbxState) return;
    const { list, idx } = lbxState, item = list[idx], c = tone(item);
    const bodyHTML = typeof AD.lightbox === "function" ? AD.lightbox(item, { esc, tone, byId }) : "";
    lbx.style.setProperty("--c", c);
    lbx.innerHTML = `<div class="lbx-stage">
      <div class="lbx-art">${bodyHTML}</div>
      <button type="button" class="lbx-x" data-lbx-x aria-label="Close">×</button>
      <button type="button" class="lbx-nav prev" data-lbx="-1" aria-label="Previous"${idx === 0 ? " disabled" : ""}>‹</button>
      <button type="button" class="lbx-nav next" data-lbx="1" aria-label="Next"${idx === list.length - 1 ? " disabled" : ""}>›</button>
      <div class="lbx-cap"><b>${String(idx + 1).padStart(2, "0")} / ${list.length}</b><span>${esc(item.name)}</span><small>${esc(item.path?.map((p) => p[1]).join(" → ") ?? item.sub ?? "")}</small>${AD.dissect ? `<button type="button" class="lbx-dx${state.dissect.has(item.id) ? " on" : ""}" data-lbx-dx="${esc(item.id)}">${state.dissect.has(item.id) ? "In Dissect ✓" : "+ Dissect"}</button>` : ""}</div>
    </div>`;
  }
  if (lbx) {
    let lx0 = null, ly0 = 0, ldrag = false;
    lbx.addEventListener("pointerdown", (e) => { ldrag = false; if (!e.target.closest("button")) { lx0 = e.clientX; ly0 = e.clientY; } });
    lbx.addEventListener("pointerup", (e) => {
      if (lx0 == null) return;
      const dx = e.clientX - lx0, dy = e.clientY - ly0; lx0 = null;
      ldrag = Math.hypot(dx, dy) > 10;
      if (Math.abs(dx) >= 40 && Math.abs(dx) >= 1.5 * Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
    });
    lbx.addEventListener("click", (e) => {
      if (ldrag) { ldrag = false; return; }
      const stepB = e.target.closest("[data-lbx]"); if (stepB) return stepLightbox(+stepB.dataset.lbx);
      const dxB = e.target.closest("[data-lbx-dx]"); if (dxB) { toggleDissect(dxB.dataset.lbxDx); return renderLightbox(); }
      if (e.target.closest("[data-lbx-x]") || e.target === lbx) closeLightbox();
    });
    addEventListener("keydown", (e) => {
      if (!lbxState) return;
      if (e.key === "Escape") { e.stopImmediatePropagation(); closeLightbox(); }
      else if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); e.stopImmediatePropagation(); stepLightbox(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); e.stopImmediatePropagation(); stepLightbox(-1); }
    }, { capture: true, signal: appAC.signal });
  }

  // --- layers: an item's lanes as rings around its dot at full zoom, with show / hide in its card ----------------
  // adapter.layers(item) -> [{ k, name, color, env: "0-9 digits over the media timeline", n? }] | null
  const lanesOf = (id) => { const t = byId.get(id), L = t && AD.layers?.(t); return L?.length ? L.map((l) => ({ ...l, on: !state.lanesOff.has(l.k) })) : null; };
  A.setLayers((id) => { const lanes = lanesOf(id); return lanes && { lanes }; });
  function toggleLane(k) { state.lanesOff.has(k) ? state.lanesOff.delete(k) : state.lanesOff.add(k); const L = lanesOf(state.sel)?.find((l) => l.k === k); if (L) toast(`${L.name} ${L.on ? "shown" : "hidden"}`); paintLanes(); A.kick(); }
  function paintLanes() { for (const el of body.querySelectorAll("[data-lane]")) el.hidden = state.lanesOff.has(el.dataset.lane); const el = body.querySelector(".layers"), t = state.sel && byId.get(state.sel); if (el && t) el.outerHTML = layersHTML(t); }
  const envSVG = (env) => { const N = 96, st = env.length / N, xs = [...env].map(Number), lo = Math.min(...xs), hi = Math.max(lo + 1, ...xs); let d = "M0 10"; for (let j = 0; j < N; j++) { let v = 0; for (let k = Math.floor(j * st); k < Math.max(Math.floor(j * st) + 1, Math.floor((j + 1) * st)); k++) v = Math.max(v, xs[k] ?? 0); const y = (10 - 0.6 - 9.4 * (v - lo) / (hi - lo)).toFixed(1); d += `L${j} ${y}L${j + 1} ${y}`; } return `<svg class="env" viewBox="0 0 ${N} 10" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L${N} 10Z"/></svg>`; };
  function layersHTML(t) {
    const lanes = lanesOf(t.id); if (!lanes) return "";
    return `<section class="layers"><h4>${esc(AD.layersName ?? "Layers")}<small>${lanes.length} · zoom all the way in to see them ring the dot</small></h4>
      ${lanes.map((l) => `<div class="lane${l.on ? "" : " out"}" style="--l:${l.color}"><i></i><b>${esc(l.name)}</b>${envSVG(l.env)}<small>${l.n ?? ""}</small><button data-lane-t="${esc(l.k)}" aria-label="${l.on ? "Hide" : "Show"} ${esc(l.name)}" style="grid-column: span 3">${l.on ? "Hide" : "Show"}</button></div>`).join("")}</section>`;
  }
  let layerDeep = false;
  function layerCam() {
    const deep = A.layerK >= 1 && !!(state.sel && lanesOf(state.sel));
    if (deep && !layerDeep && state.view === "track") { const el = body.querySelector(".layers"); if (el) { if (!wide() && sh.target === "peek") sheetTo("half"); body.scrollTo({ top: body.scrollTop + el.getBoundingClientRect().top - body.getBoundingClientRect().top - 8, behavior: reduced ? "auto" : "smooth" }); } }
    layerDeep = deep;
  }

  // --- hold to preview ------------------------------------------------------------------------------
  // Hold a dot or a row and it plays from its body while you hold; slide across the map to preview whatever dot is
  // under you. Let go on an item to keep it; slide off into empty space to cancel and go back.
  const aud2 = new Audio(); aud2.preload = "auto";
  setHapticAudioGuard(() => !audio.paused || !aud2.paused);
  let au = null, pendingSeek = null;
  function audition(t) {
    if (!t || au?.t === t) return;
    const prevGrp = au?.t ? grpOf(au.t) : null;
    const prevAt = au?.at ?? 0;
    if (!au) { au = { resume: !audio.paused, t: null, raf: 0, ph: 1 }; audio.pause(); }
    const dt = prevAt ? Math.max(16, performance.now() - prevAt) : 200;
    const vel = Math.min(1, 90 / dt);
    au.t = t; au.at = performance.now(); au.failed = null; heldGesture = true;
    const nextGrp = grpOf(t);
    haptic(prevGrp && nextGrp !== prevGrp ? "boundary" : "micro", { velocity: vel });
    if (t.media?.audio) {
      aud2.src = mediaUrl(t);
      aud2.addEventListener("loadedmetadata", () => { if (au?.t !== t) return; const d = aud2.duration || t.media.dur || 60; aud2.currentTime = Math.max(0, Math.min(d * 0.2, d - 10)); aud2.play().catch(() => {}); }, { once: true });
    } else { aud2.pause(); aud2.removeAttribute("src"); }
    pressRing.fire(tone(t)); A.focusId = t.id; renderMetro(A.graph.byId.get(t.id));
    if (!au.raf) au.raf = requestAnimationFrame(feelBeat);
  }
  function feelBeat() {
    if (!au) return; au.raf = requestAnimationFrame(feelBeat);
    if (aud2.paused || reduced) return;
    const b = beatAt(aud2.currentTime, au.t); if (!b) return;
    pressRing.pulse(Math.exp(-b.ph * 5) * b.acc * (b.e ?? 1));
    if (b.ph < au.ph && b.acc >= 0.6 && performance.now() - au.at > 250) haptic(b.acc >= 0.9 ? "bar" : "beat");
    au.ph = b.ph;
  }
  function endAudition(keepIt) {
    if (!au) return pressRing.hide();
    const { t, resume, failed } = au, at = aud2.currentTime; cancelAnimationFrame(au.raf); au = null; pressRing.hide(); aud2.pause();
    if (keepIt && t && failed !== t.id) {
      haptic("keep");
      if (t.id === state.sel) { if (t.media?.audio) { audio.currentTime = at; audio.play().catch(() => {}); } return; }
      pendingSeek = t.media?.audio ? at : null; return select(t.id, { play: true, keepScroll: true, from: state.view === "track" ? null : state.view });
    }
    if (failed !== t?.id) haptic("release"); A.focusId = state.sel ?? "root";
    if (resume) audio.play().catch(() => {});
  }
  aud2.addEventListener("error", () => { if (!au?.t || !aud2.getAttribute("src")) return; au.failed = au.t.id; haptic("error"); toast("This one won't play here", 3000); });
  audio.addEventListener("loadedmetadata", () => { if (pendingSeek != null) { audio.currentTime = pendingSeek; pendingSeek = null; } });
  pressable(body, ".trk", {
    color: (el) => tone(byId.get(el.dataset.id)),
    onFire: (el) => { el.classList.add("held"); audition(byId.get(el.dataset.id)); },
    onEnd: (el, e, cancelled) => { el.classList.remove("held"); endAudition(!cancelled); },
  });

  let refitT = 0;
  const focusSel = (ms) => { const ids = tune?.rows?.length ? tune.rows.map((r) => r.t.id) : nbrs.slice(0, 6).map((n) => n.t.id); if (!ids.length) return A.focus(state.sel, ms); A.flyToIds([state.sel, ...ids], ms); A.focusId = state.sel; };
  function atlasRefit() { clearTimeout(refitT); refitT = setTimeout(() => { if (state.sel) focusSel(600); else if (result.ranked) A.flyToIds(result.hits.slice(0, 40).map((h) => h.t.id), 600); else A.focus(A.focusId, 600); }, 30); }

  // --- sort + filters: one dense rail riding the sheet's top edge ----------------------------------
  // The pill names the sort; hold it (or press hard) and slide to pick another, or tap it for the menu. The chips
  // beside it are the CURRENT sort's groups, so filters always speak the sort's language. Filters set under another
  // sort stay on and fold into one "+N" chip that clears them.
  const groupSet = (lens = state.lens) => state.gs.get(lens) ?? state.gs.set(lens, new Set()).get(lens);
  const groupOn = (gid) => groupSet().has(gid);
  const toggle = (set, v) => (set.has(v) ? set.delete(v) : set.add(v));
  const toggleGroup = (gid) => toggle(groupSet(), gid);
  function keepFn() {
    const on = [...state.gs].filter(([, v]) => v.size), pins = (AD.pins ?? []).filter((P) => state.pins.has(P.id));
    const fc = state.facet ? FACETS.find((x) => x.id === state.facet) : null;
    const pr = state.project ? projectList().find((x) => x.id === state.project) : null;
    const prSet = pr ? new Set([...(pr.itemIds ?? []), ...(pr.greyIds ?? [])]) : null;
    if (!on.length && !pins.length && !fc && !prSet) return null;
    return (t) => on.every(([k, v]) => v.has(orgFor(k).of(t))) && pins.every((P) => P.test(t)) && (!fc || fc.test(t)) && (!prSet || prSet.has(t.id));
  }
  const otherFilters = () => [...state.gs].reduce((n, [k, v]) => n + (k === state.lens ? 0 : v.size), 0);
  const sortBtn = $("#sortbtn"), sortMenu = $("#sortmenu");
  // Lens names wear their lens's colours, lifted to >= 64% lightness so the darkest stops still read on the rail.
  const inkC = (c) => shade(c).replace(/(\d+)%\)$/, (_, l) => `${Math.max(64, +l)}%)`);
  const lensGlow = (id) => { const s = lensStops(AD, id); return inkC(s[Math.floor(s.length / 2)]); };
  const lensInk = (id) => `linear-gradient(90deg,${lensStops(AD, id).map(inkC).join(",")})`;
  function paintLensName(el, L) {
    if (L.id === "path") { el.classList.remove("lensink"); el.innerHTML = [...L.name].map((ch, i) => `<span style="color:${inkC(AD.groups[i % AD.groups.length].night)}">${esc(ch)}</span>`).join(""); return; }
    el.textContent = L.name; el.classList.add("lensink"); el.style.setProperty("--lens", lensInk(L.id));
  }
  function setLens(id, save = true) {
    const L = LENSES.find((x) => x.id === id) ?? LENSES[0]; state.lens = L.id;
    const changed = save && (org?.id ?? "path") !== L.id;
    org = orgFor(L.id); lensFn = org.color ?? null; tintCache.clear();
    A.setLens(lensFn);
    renderPlayer();
    paintLensName($("#sortname"), L);
    renderChips(); $("#rail .filt").scrollLeft = 0;
    if (save) saveHash();
    if (changed) { atlasIds = ""; run({ fly: false, scroll: true }).then(() => (state.sel ? focusSel(700) : A.fitAll(700))); }
  }
  const sm = { open: false, held: false, hot: null, panel: "root", t: 0, p0: 0, x: 0, y: 0, down: false };
  const ML = { lenses: "Organize by", filter: "Filter", ship: "Projects", scope: "Scope & Motion", ...(AD.menuLabels ?? {}) };
  function lensRowsHTML() {
    return LENSES.map((L) => {
      const s = esc(L.id === "path" ? L.legend ?? AD.levels.slice(0, 2).join(" · ").toLowerCase() : L.legend ?? ""), ink = lensInk(L.id);
      return `<button role="menuitemradio" aria-checked="${L.id === state.lens}" data-lens="${L.id}" class="${L.id === state.lens ? "on" : ""}" style="--fill:${ink};--glow:${lensGlow(L.id)};--lens:${ink}"><i class="fill"></i><i class="bleed lensink" aria-hidden="true">${s}</i><b>${esc(L.name)}</b><small class="lensink">${s}</small></button>`;
    }).join("");
  }
  function cmdSubHTML(panel) {
    if (panel === "filter") {
      const byGrp = new Map();
      for (const f of FACETS) { const k = f.group ?? "Groups"; (byGrp.get(k) ?? byGrp.set(k, []).get(k)).push(f); }
      let bodyHtml = `<button role="menuitemradio" aria-checked="${!state.facet}" class="sm-item${!state.facet ? " on" : ""}" data-cmd-facet=""><b>All</b><small>${all.length}</small></button>`;
      for (const [g, list] of byGrp) {
        bodyHtml += `<div class="sm-grp">${esc(g)}</div>` + list.map((f) => {
          const cnt = all.reduce((n, t) => n + (f.test(t) ? 1 : 0), 0);
          return `<button role="menuitemradio" aria-checked="${state.facet === f.id}" class="sm-item${state.facet === f.id ? " on" : ""}" data-cmd-facet="${esc(f.id)}" style="--fc:${f.color ?? "var(--acc)"}">${f.color ? `<i></i>` : ""}<b>${esc(f.name)}</b><small>${cnt}</small></button>`;
        }).join("");
      }
      return { title: ML.filter, clear: state.facet ? "filter" : "", body: bodyHtml };
    }
    if (panel === "ship") {
      const list = projectList();
      let bodyHtml = `<button role="menuitemradio" aria-checked="${!state.project}" class="sm-item${!state.project ? " on" : ""}" data-cmd-project=""><b>All</b><small>${all.length}</small></button>`;
      bodyHtml += list.map((p) => {
        const cnt = p.itemIds?.length ?? 0;
        return `<button role="menuitemradio" aria-checked="${state.project === p.id}" class="sm-item sm-proj${state.project === p.id ? " on" : ""}" data-cmd-project="${esc(p.id)}" style="--fc:${p.color ?? "var(--acc)"}">${p.color ? `<i></i>` : ""}<span class="sm-pt"><b>${esc(p.name)}</b>${p.repo || p.desc ? `<small>${esc(p.repo ?? p.desc)}</small>` : ""}</span><small>${cnt}</small></button>`;
      }).join("");
      return { title: ML.ship, clear: state.project ? "ship" : "", body: bodyHtml };
    }
    if (panel === "scope") {
      const hasAny = state.picksOnly || state.pins.size || state.facet || state.project || state.layout !== DEF_LAYOUT || state.theme !== DEF_THEME || otherFilters() > 0;
      const bodyHtml = `<button role="menuitemcheckbox" aria-checked="${state.picksOnly}" class="sm-item${state.picksOnly ? " on" : ""}" data-cmd-picks="1"><b>${esc(PICKS.label)} only</b><small>${state.picks.size}</small></button>` +
        (AD.pins ?? []).map((P) => `<button role="menuitemcheckbox" aria-checked="${state.pins.has(P.id)}" class="sm-item${state.pins.has(P.id) ? " on" : ""}" data-cmd-pin="${esc(P.id)}"><b>${esc(P.label)}</b><small>${all.reduce((n, t) => n + (P.test(t) ? 1 : 0), 0)}</small></button>`).join("") +
        `<div class="sm-grp">Canvas & Feel</div>` +
        `<button role="menuitemcheckbox" aria-checked="${A.motion}" class="sm-item${A.motion ? " on" : ""}" data-cmd-motion="1"><b>Motion & live drift</b><small>${A.motion ? "On" : "Off"}</small></button>` +
        `<button role="menuitemcheckbox" aria-checked="${getSoundFeel()}" class="sm-item${getSoundFeel() ? " on" : ""}" data-cmd-foley="1"><b>Acoustic micro-ticks</b><small>${getSoundFeel() ? "On" : "Off"}</small></button>` +
        (hasAny ? `<button role="menuitem" class="sm-item sm-reset" data-cmd-reset="1"><b>Reset all filters & view</b><small>default</small></button>` : "");
      return { title: ML.scope, clear: "", body: bodyHtml };
    }
    return { title: "", clear: "", body: "" };
  }
  function renderCommandMenu() {
    const f = FACETS.find((x) => x.id === state.facet);
    const prList = projectList(), pr = prList.find((x) => x.id === state.project);
    const scopeActive = (state.picksOnly ? 1 : 0) + state.pins.size;
    const scopeSum = [scopeActive ? `${scopeActive} on` : null, A.motion ? "Motion on" : "Motion off"].filter(Boolean).join(" · ");
    const drills = [
      FACETS.length ? `<button role="menuitem" class="sm-drill${f ? " active" : ""}" data-cmd-drill="filter"><b>${esc(ML.filter)}</b><span class="sm-val">${esc(f ? f.name : "All")}<em>›</em></span></button>` : "",
      prList.length ? `<button role="menuitem" class="sm-drill${pr ? " active" : ""}" data-cmd-drill="ship"><b>${esc(ML.ship)}</b><span class="sm-val">${esc(pr ? pr.name : "All")}<em>›</em></span></button>` : "",
      `<button role="menuitem" class="sm-drill${scopeActive ? " active" : ""}" data-cmd-drill="scope"><b>${esc(ML.scope)}</b><span class="sm-val">${esc(scopeSum)}<em>›</em></span></button>`,
    ].filter(Boolean).join("");
    const segView = LAYOUTS.length > 1
      ? `<div class="sm-row"><span class="sm-rl">View</span><div class="sm-seg" role="group" aria-label="Canvas layout">${LAYOUTS.map((m) => `<button type="button" role="menuitemradio" aria-checked="${state.layout === m}" data-cmd-layout="${esc(m)}" class="${state.layout === m ? "on" : ""}">${esc(LAYOUT_WORDS[m] ?? m)}</button>`).join("")}</div></div>`
      : "";
    const segTheme = AD.themes !== false && AD.themes != null
      ? `<div class="sm-row"><span class="sm-rl">Theme</span><div class="sm-seg" role="group" aria-label="Color theme"><button type="button" role="menuitemradio" aria-checked="${state.theme === "dark"}" data-cmd-theme="dark" class="${state.theme === "dark" ? "on" : ""}">Dark</button><button type="button" role="menuitemradio" aria-checked="${state.theme === "light"}" data-cmd-theme="light" class="${state.theme === "light" ? "on" : ""}">Paper</button></div></div>`
      : "";
    const sub = sm.panel !== "root" ? cmdSubHTML(sm.panel) : { title: "", clear: "", body: "" };
    const existingSub = sortMenu.classList.contains("cmd") ? sortMenu.querySelector(".sm-sub") : null;
    const existingRoot = sortMenu.classList.contains("cmd") ? sortMenu.querySelector(".sm-root") : null;
    if (existingSub && existingRoot && sm.panel !== "root") {
      existingRoot.setAttribute("aria-hidden", "true");
      existingRoot.inert = true;
      existingSub.setAttribute("aria-hidden", "false");
      existingSub.inert = false;
      existingSub.innerHTML = `<div class="sm-sub-body">${sub.body}</div>
        <div class="sm-backbar">
          <button type="button" class="sm-back" data-cmd-back="1">‹ Back · ${esc(sub.title)}</button>
          ${sub.clear ? `<button type="button" class="sm-clr" data-cmd-clear="${esc(sub.clear)}">Clear</button>` : ""}
        </div>`;
      void sortMenu.offsetWidth;
      sortMenu.classList.add("in-sub");
      return;
    }
    if (existingSub && existingRoot && sm.panel === "root" && sortMenu.classList.contains("in-sub")) {
      existingSub.setAttribute("aria-hidden", "true");
      existingSub.inert = true;
      existingRoot.setAttribute("aria-hidden", "false");
      existingRoot.inert = false;
      sortMenu.classList.remove("in-sub");
      existingRoot.innerHTML = `<div class="sm-drills">${drills}</div>
        ${segView || segTheme ? `<div class="sm-inline">${segView}${segTheme}</div>` : ""}
        <div class="sm-sec">${esc(ML.lenses)}</div>
        <div class="sm-lenses">${lensRowsHTML()}</div>`;
      const onB = existingRoot.querySelector(".sm-lenses button.on");
      if (onB) bloom(onB, true);
      return;
    }
    sortMenu.classList.add("cmd");
    sortMenu.classList.toggle("in-sub", sm.panel !== "root");
    sortMenu.innerHTML = `<div class="sm-track">
      <div class="sm-pane sm-root"${sm.panel !== "root" ? ' aria-hidden="true" inert' : ""}>
        <div class="sm-drills">${drills}</div>
        ${segView || segTheme ? `<div class="sm-inline">${segView}${segTheme}</div>` : ""}
        <div class="sm-sec">${esc(ML.lenses)}</div>
        <div class="sm-lenses">${lensRowsHTML()}</div>
      </div>
      <div class="sm-pane sm-sub"${sm.panel === "root" ? ' aria-hidden="true" inert' : ' aria-hidden="false"'}>
        <div class="sm-sub-body">${sub.body}</div>
        <div class="sm-backbar">
          <button type="button" class="sm-back" data-cmd-back="1">‹ Back · ${esc(sub.title)}</button>
          ${sub.clear ? `<button type="button" class="sm-clr" data-cmd-clear="${esc(sub.clear)}">Clear</button>` : ""}
        </div>
      </div>
    </div>`;
    const onB = sortMenu.querySelector(".sm-lenses button.on");
    if (onB) bloom(onB, true);
  }
  function setMenuPanel(panel) {
    const kbd = sortMenu.matches(":focus-within");
    sm.panel = panel;
    if (sm.open && !sm.held && CMD_MENU) {
      renderCommandMenu();
      if (kbd) sortMenu.querySelector(panel === "root" ? ".sm-root button" : ".sm-sub button")?.focus?.({ preventScroll: true });
    }
  }
  function openSort(held) {
    const kbd = sortBtn.matches(":focus-visible");
    sm.open = true; sm.held = held; sm.hot = null; sm.panel = "root";
    if (CMD_MENU && !held) {
      renderCommandMenu();
    } else {
      sortMenu.classList.remove("cmd", "in-sub");
      sortMenu.innerHTML = lensRowsHTML();
    }
    sortMenu.hidden = false; sortMenu.classList.remove("picking");
    const onB = sortMenu.querySelector("button[data-lens].on"); if (onB) bloom(onB, true);
    void sortMenu.offsetWidth; sortMenu.classList.add("on"); sortBtn.classList.add("open"); sortBtn.setAttribute("aria-expanded", "true");
    if (!held && kbd) sortMenu.querySelector(".sm-root button, [data-lens]")?.focus?.({ preventScroll: true });
    haptic(held ? "press" : "select");
  }
  // The chosen sort's colour bleeds out of its coloured subtext and becomes the row's glass fill (transform only).
  function bloom(b, still = false) {
    const f = b.querySelector(".fill"), s = b.querySelector("small"), bl = b.querySelector(".bleed"), W = b.offsetWidth, H = b.offsetHeight; if (!f || !s) return;
    const sx = s.offsetLeft - 2, sy = s.offsetTop - 1, sw = s.offsetWidth + 4, shh = s.offsetHeight + 2;
    if (bl) Object.assign(bl.style, { left: `${s.offsetLeft}px`, top: `${s.offsetTop}px` });
    clearTimeout(b._ink); b.classList.remove("lit", "inked", "bleeding"); b.classList.toggle("still", still);
    f.style.transform = still ? "" : `translate(${sx}px, ${sy}px) scale(${(sw / W).toFixed(4)}, ${(shh / H).toFixed(4)})`;
    void f.offsetWidth; f.style.transform = ""; b.classList.add("lit");
    if (still) b.classList.add("inked"); else { b.classList.add("bleeding"); b._ink = setTimeout(() => b.classList.contains("lit") && b.classList.add("inked"), 150); }
  }
  function lightRow(b) {
    if (b === sm.hot) return; sm.hot?.classList.remove("hot", "lit", "inked"); sm.hot = b;
    sortMenu.classList.toggle("picking", !!b && !b.classList.contains("on"));
    if (b) { b.classList.add("hot"); if (!b.classList.contains("on")) bloom(b); haptic("detent"); }
  }
  const pickLens = (b, then) => setTimeout(() => { closeSort(); then(); }, 260);
  function closeSort(restoreFocus = false) {
    const inside = sortMenu.contains(document.activeElement);
    sm.open = false; sm.hot = null; sm.panel = "root";
    sortMenu.classList.remove("on", "in-sub"); sortBtn.classList.remove("open"); sortBtn.setAttribute("aria-expanded", "false");
    if (restoreFocus || inside) sortBtn.focus?.({ preventScroll: true });
    setTimeout(() => { if (!sm.open) sortMenu.hidden = true; }, 180);
  }
  const hotAt = (x, y) => lightRow(document.elementFromPoint(x, y)?.closest?.("#sortmenu [data-lens]") ?? null);
  const AWAY = 24, outBy = (r, x, y) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
  const away = (x, y) => Math.min(outBy(sortMenu.getBoundingClientRect(), x, y), outBy(sortBtn.getBoundingClientRect(), x, y)) > AWAY;
  sortBtn.addEventListener("pointerdown", (e) => {
    if (e.button > 0) return; sm.down = true; sm.x = e.clientX; sm.y = e.clientY; sm.p0 = e.pressure; sm.fired = false;
    try { sortBtn.setPointerCapture(e.pointerId); } catch {}
    sortBtn.classList.add("arming");
    sm.a = setTimeout(() => sm.down && pressRing.arm(sm.x, sm.y), 110);
    sm.t = setTimeout(() => { sm.fired = true; pressRing.fire(); if (sm.open) closeSort(); openSort(true); }, HOLD);
  });
  sortBtn.addEventListener("pointermove", (e) => {
    if (!sm.down) return;
    if (!sm.fired && e.pointerType !== "mouse" && sm.p0 > 0 && e.pressure - sm.p0 > FORCE) { clearTimeout(sm.t); sm.fired = true; openSort(true); }
    if (sm.fired && sm.open && away(e.clientX, e.clientY)) { sm.down = false; pressRing.hide(); sortBtn.classList.remove("arming"); return closeSort(); }
    if (sm.fired) hotAt(e.clientX, e.clientY);
    else if (Math.hypot(e.clientX - sm.x, e.clientY - sm.y) > SLOP) { clearTimeout(sm.t); clearTimeout(sm.a); pressRing.hide(); sortBtn.classList.remove("arming"); }
  });
  const sortUp = (e) => {
    if (!sm.down) return; sm.down = false; clearTimeout(sm.t); clearTimeout(sm.a); pressRing.hide(); sortBtn.classList.remove("arming");
    if (sm.fired) { const b = sm.hot; if (b) pickLens(b, () => { if (b.dataset.lens !== state.lens) { haptic("keep"); setLens(b.dataset.lens); } }); else sm.held = false; return; }
    if (e.type === "pointercancel" || Math.hypot(e.clientX - sm.x, e.clientY - sm.y) > SLOP) return;
    sm.open ? closeSort() : openSort(false);
  };
  sortBtn.addEventListener("pointerup", sortUp); sortBtn.addEventListener("pointercancel", sortUp);
  sortBtn.addEventListener("contextmenu", (e) => e.preventDefault());
  sortMenu.addEventListener("pointerdown", (e) => { const b = e.target.closest("[data-lens]"); if (b) lightRow(b); });
  // Swipe right inside a sub-panel returns to root cleanly on touch screens.
  { let sx0 = null, sy0 = 0;
    sortMenu.addEventListener("touchstart", (e) => { if (sm.panel !== "root") { sx0 = e.touches[0].clientX; sy0 = e.touches[0].clientY; } else sx0 = null; }, { passive: true });
    sortMenu.addEventListener("touchend", (e) => { if (sx0 === null) return; const dx = e.changedTouches[0].clientX - sx0, dy = e.changedTouches[0].clientY - sy0; sx0 = null; if (dx > 44 && dx > 1.5 * Math.abs(dy)) { haptic("drillOut"); setMenuPanel("root"); } }, { passive: true }); }
  sortMenu.addEventListener("click", (e) => {
    const drill = e.target.closest("[data-cmd-drill]"); if (drill) { haptic("drillIn"); setMenuPanel(drill.dataset.cmdDrill); return; }
    if (e.target.closest("[data-cmd-back]")) { haptic("drillOut"); setMenuPanel("root"); return; }
    const clr = e.target.closest("[data-cmd-clear]"); if (clr) { haptic("release"); if (clr.dataset.cmdClear === "filter") setFacet(null); if (clr.dataset.cmdClear === "ship") setProject(null); return; }
    const lay = e.target.closest("[data-cmd-layout]"); if (lay) { setLayout(lay.dataset.cmdLayout); return; }
    const thm = e.target.closest("[data-cmd-theme]"); if (thm) { haptic("detent"); setTheme(thm.dataset.cmdTheme); return; }
    const fc = e.target.closest("[data-cmd-facet]"); if (fc) { haptic("keep"); setFacet(fc.dataset.cmdFacet || null); closeSort(); return; }
    const pr = e.target.closest("[data-cmd-project]"); if (pr) { haptic("keep"); setProject(pr.dataset.cmdProject || null); closeSort(); return; }
    if (e.target.closest("[data-cmd-picks]")) { buzz(); state.picksOnly = !state.picksOnly; toList(); like = null; run({ fly: true }); renderCommandMenu(); return; }
    const pin = e.target.closest("[data-cmd-pin]"); if (pin) { buzz(); toggle(state.pins, pin.dataset.cmdPin); toList(); like = null; run({ fly: true }); renderCommandMenu(); return; }
    if (e.target.closest("[data-cmd-motion]")) { $("#motion")?.click(); renderCommandMenu(); return; }
    if (e.target.closest("[data-cmd-foley]")) { const v = !getSoundFeel(); setSoundFeel(v); store.set("soundFeel", v); haptic(v ? "drillIn" : "drillOut"); renderCommandMenu(); toast(v ? "Acoustic micro-ticks on" : "Acoustic micro-ticks off"); return; }
    if (e.target.closest("[data-cmd-reset]")) {
      buzz(); state.facet = null; state.project = null; state.picksOnly = false; state.pins.clear();
      for (const [, v] of state.gs) v.clear();
      if (state.layout !== DEF_LAYOUT) setLayout(DEF_LAYOUT, false);
      if (state.theme !== DEF_THEME) setTheme(DEF_THEME);
      like = null; run({ fly: true }); closeSort(); toast("Reset to default view"); return;
    }
    const b = e.target.closest("[data-lens]"); if (!b) return;
    if (b !== sm.hot) lightRow(b);
    pickLens(b, () => { if (b.dataset.lens !== state.lens) { haptic("keep"); setLens(b.dataset.lens); } });
  });
  document.addEventListener("pointerdown", (e) => { if (sm.open && !e.target.closest("#sortmenu, #sortbtn")) closeSort(); }, { capture: true, signal: appAC.signal });

  function renderChips() {
    restPulse();
    const O = orgFor(state.lens), on = groupSet(state.lens), n = {};
    for (const t of all) { const k = O.of(t); n[k] = (n[k] ?? 0) + 1; }
    const other = otherFilters();
    chips.innerHTML = O.groups.filter((G) => n[G.id]).map((G) => `<button class="chip feel ${on.has(G.id) ? "on" : ""}" data-g="${esc(G.id)}" style="--c:${G.night}"><i></i>${esc(G.name)}<small>${n[G.id]}</small></button>`).join("") +
      (other ? `<button class="chip x" data-other="1" title="Filters set under other sorts">+${other}<span>×</span></button>` : "");
    const prList = projectList();
    if (CMD_MENU) {
      // Ephemeral active-state pills only (T3): data filters always take priority over view/theme overrides.
      const active = [];
      if (state.facet) { const f = FACETS.find((x) => x.id === state.facet); if (f) active.push({ k: "facet", label: f.name }); }
      if (state.project) { const p = prList.find((x) => x.id === state.project); if (p) active.push({ k: "project", label: p.name }); }
      if (state.picksOnly) active.push({ k: "picks", label: `${PICKS.label} ${state.picks.size}` });
      for (const P of AD.pins ?? []) if (state.pins.has(P.id)) active.push({ k: `pin:${P.id}`, label: P.label });
      if (state.layout !== DEF_LAYOUT) active.push({ k: "layout", label: LAYOUT_WORDS[state.layout] ?? state.layout });
      if (state.theme !== DEF_THEME) active.push({ k: "theme", label: state.theme === "light" ? "Paper" : "Dark" });
      const dot = $("#sortdot"); if (dot) dot.hidden = active.length === 0;
      const shown = active.slice(0, 2), hidden = active.slice(2);
      const ephemHTML = shown.map((a) => `<button class="chip x ephem" data-ephem="${esc(a.k)}" title="Clear ${esc(a.label)}">${esc(a.label)}<span>×</span></button>`).join("") +
        (hidden.length > 0 ? `<button class="chip x ephem" data-ephem="overflow" data-ephem-keys="${esc(hidden.map((a) => a.k).join(","))}" title="Clear ${esc(hidden.map((a) => a.label).join(", "))}">+${hidden.length}<span>×</span></button>` : "");
      const dxHTML = AD.dissect && state.dissect.size ? `<button class="chip dxchip on" data-go-dissect="1" title="Open Dissect comparison">Dissect<small>${state.dissect.size}</small></button>` : "";
      $("#pins").innerHTML = dxHTML + ephemHTML;
      return;
    }
    $("#pins").innerHTML = `<button class="chip ${state.picksOnly ? "on" : ""}" data-picks="1" aria-label="${esc(PICKS.title)}" title="${esc(PICKS.title)}">${esc(PICKS.label)}<small>${state.picks.size}</small></button>` +
      (AD.dissect && state.dissect.size ? `<button class="chip dxchip on" data-go-dissect="1" title="Open Dissect comparison">Dissect<small>${state.dissect.size}</small></button>` : "") +
      (prList.length ? `<select class="chip projsel${state.project ? " on" : ""}" data-projpick aria-label="Filter by project lens"><option value="">Project: all</option>${prList.map((p) => `<option value="${esc(p.id)}"${state.project === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : "") +
      (AD.pins ?? []).map((P) => `<button class="chip ${state.pins.has(P.id) ? "on" : ""}" data-pin="${esc(P.id)}" title="${esc(P.title ?? P.label)}">${esc(P.label)}</button>`).join("");
  }
  const onChip = (e) => {
    if (e.target.closest("[data-projpick]")) return;
    const b = e.target.closest(".chip"); if (!b) return; buzz();
    if (b.dataset.goDissect) { setView("dissect"); if (!wide() && sh.target === "peek") sheetTo("half"); return; }
    if (b.dataset.ephem) {
      const k = b.dataset.ephem;
      if (k === "layout") { setLayout(DEF_LAYOUT); return; }
      if (k === "theme") { setTheme(DEF_THEME); return; }
      if (k === "facet") { setFacet(null); return; }
      if (k === "project") { setProject(null); return; }
      if (k === "picks") { state.picksOnly = false; run({ fly: true }); return; }
      if (k.startsWith("pin:")) { state.pins.delete(k.slice(4)); run({ fly: true }); return; }
      if (k === "overflow") {
        const keys = (b.dataset.ephemKeys ?? "").split(",").filter(Boolean);
        let needRun = false;
        for (const ok of keys) {
          if (ok === "facet") { state.facet = null; syncFacetBtn(); needRun = true; }
          else if (ok === "project") { state.project = null; needRun = true; }
          else if (ok === "picks") { state.picksOnly = false; needRun = true; }
          else if (ok.startsWith("pin:")) { state.pins.delete(ok.slice(4)); needRun = true; }
          else if (ok === "layout" && state.layout !== DEF_LAYOUT) setLayout(DEF_LAYOUT, false);
          else if (ok === "theme" && state.theme !== DEF_THEME) setTheme(DEF_THEME);
        }
        if (needRun) { like = null; run({ fly: true }); }
        else renderChips();
        return;
      }
    }
    toList();
    if (b.dataset.g) toggleGroup(b.dataset.g);
    if (b.dataset.other) { for (const [k, v] of state.gs) if (k !== state.lens) v.clear(); }
    if (b.dataset.pin) toggle(state.pins, b.dataset.pin);
    if (b.dataset.picks) state.picksOnly = !state.picksOnly;
    like = null; run({ fly: true });
  };
  chips.addEventListener("click", onChip); $("#pins").addEventListener("click", onChip);
  $("#pins").addEventListener("change", (e) => { const s = e.target.closest("[data-projpick]"); if (s) setProject(s.value || null); });
  // Hold (or press hard on) a filter chip: its items light up on the map, the light running out from the hub along
  // that group's arm. Letting go fades it; the hold never toggles the filter (pressable swallows the click).
  pressable(chips, ".chip.feel", { color: (el) => el.style.getPropertyValue("--c"), fireHaptic: "wave", onFire: (el) => A.setGlow(el.dataset.g), onEnd: () => A.setGlow(null) });

  // --- search -------------------------------------------------------------------------------------
  const expand = expander(AD.expansions ?? []);
  let seq = 0, debounce = 0;
  async function run({ fly = false, scroll = true } = {}) {
    const my = ++seq;
    state.q = q.value.trim();
    $(".search").classList.toggle("has", !!state.q || !!like);
    qv = null;
    if (state.q && modelReady()) qv = (await embed([expand(state.q.toLowerCase())]))?.[0] ?? null;
    if (my !== seq) return;
    const facets = { picks: state.picksOnly ? state.picks : null, keep: keepFn() };
    why = new Map();
    if (like) { // "More like this": the adapter's scorers, with a reason per pick
      const near = nbr(like, search(all, facets).hits.map((h) => h.t), 80);
      near.forEach((n) => why.set(n.t.id, n.why));
      result = { hits: [{ t: like, score: 9 }, ...near.map((n) => ({ t: n.t, score: n.score }))], ranked: true };
    } else result = search(all, { q: state.q, qv, expand, ...facets });
    // Facets reshape the atlas itself (the kept items re-pack into full wedges); searches only light up.
    const pool = like || result.ranked ? search(all, facets).hits.map((h) => h.t) : result.hits.map((h) => h.t), ids = pool.length + ":" + (pool[0]?.id ?? "") + (pool[pool.length - 1]?.id ?? "") + org.id;
    if (ids !== atlasIds) { atlasIds = ids; A.setTracks(pool, org); }
    $("#count").textContent = pool.length === all.length ? all.length.toLocaleString() : `${pool.length.toLocaleString()} / ${all.length.toLocaleString()}`;
    state.mapFeel = null; lit = 0;
    A.setLit(result.ranked ? result.hits.map((h) => h.t.id) : null);
    A.setFeatured(result.ranked ? result.hits.slice(0, 8).map((h) => h.t.id) : []);
    syncCrossLinks();
    renderChips(); renderViews(); renderBody(scroll); renderMetro(); saveHash();
    if (fly) { if (result.ranked) A.flyToIds(result.hits.slice(0, 40).map((h) => h.t.id)); else if (keepFn() || state.picksOnly) A.flyToIds(result.hits.slice(0, 400).map((h) => h.t.id)); else A.fitAll(650); }
  }
  q.addEventListener("input", () => { like = null; toList(); clearTimeout(debounce); debounce = setTimeout(() => run({ fly: true }), 180); });
  q.addEventListener("focus", () => { warmModel(); if (!wide()) sheetTo("full"); });
  q.addEventListener("blur", () => setSnap(snapFor(sh.target)));
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { q.blur(); run({ fly: true }); } if (e.key === "Escape") { q.value = ""; like = null; run({ fly: true }); q.blur(); } });
  $("#clear").onclick = () => { q.value = ""; like = null; run({ fly: true }); };
  const ai = $("#ai");
  let hasVectors = false;
  function warmModel() {
    if (modelReady() || !hasVectors) { if (!hasVectors) { ai.dataset.state = "off"; ai.title = "No embeddings in this build; matching words only"; } return; }
    loadModel((s) => { ai.dataset.state = s; ai.title = { loading: "Loading semantic search…", ready: "Semantic search on", off: "Semantic search unavailable; matching words only" }[s]; if (s === "ready") { embedMissing().then(() => { if (state.q) run({ fly: true, scroll: false }); }); toast("Semantic search ready"); } }).catch(() => {});
  }

  // Items the data build never embedded (live records a host merged in): embed their text here, a batch at a time,
  // so semantic search and "described alike" cover them too. Off with adapter.embedMissing === false (lexical only).
  let embedding = null;
  function embedMissing() {
    if (AD.embedMissing === false || !modelReady()) return Promise.resolve(0);
    return (embedding ??= (async () => {
      const todo = all.filter((t) => !t.v && t.src !== "mine"); let n = 0;
      for (let i = 0; i < todo.length; i += 16) {
        const part = todo.slice(i, i + 16), vs = await embed(part.map((t) => String(t.text ?? [t.name, t.hay?.author, t.hay?.meta, t.hay?.desc].filter(Boolean).join(". ")).slice(0, 1800)));
        if (!vs) break; vs.forEach((v, k) => { part[k].v = v; }); n += part.length;
        await new Promise((r) => setTimeout(r, 0)); // let taps and frames through between batches
      }
      if (n) ai.title = `Semantic search on (${n} ${noun(n)} embedded in this browser)`;
      return n;
    })().finally(() => { embedding = null; }));
  }

  // --- neighbours -----------------------------------------------------------------------------------
  const scorers = AD.scorers ?? [];
  const nbr = (t, pool, k = 8) => (scorers.length ? nearest(t, pool.filter((u) => u !== t), scorers, { k, fallback: AD.similarFallback ?? "close overall" }) : []);

  // --- results & card -----------------------------------------------------------------------------
  const ICON = {
    play: `<svg viewBox="0 0 20 20"><path d="M6 4.5v11l9-5.5z" fill="currentColor"/></svg>`,
    pause: `<svg viewBox="0 0 20 20"><rect x="5" y="4.5" width="3.4" height="11" rx="1" fill="currentColor"/><rect x="11.6" y="4.5" width="3.4" height="11" rx="1" fill="currentColor"/></svg>`,
    heart: `<svg viewBox="0 0 20 20"><path d="M10 16.5s-6-3.7-6-8.2A3.3 3.3 0 0 1 10 6a3.3 3.3 0 0 1 6 2.3c0 4.5-6 8.2-6 8.2z" fill="currentColor"/></svg>`,
  };
  // Only rows that were not already on screen rise in; a filter toggle that keeps a row keeps it still (no blank flash).
  const entrance = createRowEntrance({ max: 14 });
  const rowSub = (t) => AD.rowSub?.(t) ?? t.sub ?? "";
  const rowHTML = (t, i, reason) => {
    const playing = state.sel === t.id && !audio.paused, n = entrance.next(t.id), r = reason ?? why.get(t.id), dx = state.dissect.has(t.id);
    const thumb = AD.thumbHTML ? AD.thumbHTML(t) : null;
    if (state.view === "library" && state.libMode === "grid" && thumb && !like) {
      return `<button class="gcard ${state.sel === t.id ? "sel" : ""} ${dx ? "dx" : ""}" data-id="${esc(t.id)}" style="--c:${tone(t)}">
        <span class="gthumb">${thumb}</span>
        <span class="gmeta"><b>${esc(t.name)}</b><small>${esc(t.path[2]?.[1] ?? rowSub(t))}</small></span>
        ${AD.dissect ? `<span class="gdx ${dx ? "on" : ""}" data-dx="${esc(t.id)}" role="button" aria-label="Toggle dissect">${dx ? "✓" : "+"}</span>` : ""}
      </button>`;
    }
    return `<button class="trk ${state.sel === t.id ? "sel" : ""} ${playing ? "playing" : ""} ${dx ? "dx" : ""} ${n >= 0 ? "" : "q"}" data-id="${esc(t.id)}" style="--c:${tone(t)};--i:${Math.max(n, 0)};--beat:0.6s">
    <span class="pl${thumb ? " hasimg" : ""}">${thumb ? thumb : !MEDIA ? `<i class="pd"></i>` : playing ? `<span class="eq"><i></i><i></i><i></i></span>` : ICON.play}</span>
    <span class="tt"><b>${esc(t.name)}</b><small>${esc(rowSub(t))}</small>${r ? `<em class="why">${esc(r)}</em>` : ""}</span>
    <span class="du">${t.media?.dur ? mmss(t.media.dur) : ""}${social.room.streams[t.id] ? `<small title="plays">▶ ${social.compact(social.room.streams[t.id])}</small>` : ""}</span><span class="hv ${state.picks.has(t.id) ? "on" : ""}" data-heart="${esc(t.id)}" role="button" aria-label="Like">${ICON.heart}${social.room.likes[t.id] ? `<small>${social.compact(social.room.likes[t.id])}</small>` : ""}</span></button>`;
  };
  function dissectHTML() {
    if (!AD.dissect) return "";
    const items = [...state.dissect].map((id) => byId.get(id)).filter(Boolean);
    return AD.dissect.render(items, { esc, tone, byId, all, graph: A.graph, sel: state.sel && byId.get(state.sel), copy, toast });
  }
  function renderBody(scroll = true) {
    const kept = body.dataset.v === state.view ? [...body.querySelectorAll(".trk[data-id], .gcard[data-id]")].map((el) => el.dataset.id) : [];
    entrance.begin(kept, scroll);
    const hits = result.hits, sel = state.sel && byId.get(state.sel);
    if (state.view === "track" && sel) return paint(AD.briefing ? briefPageHTML(sel) : cardHTML(sel), scroll);
    if (state.view === "dissect") return paint(dissectHTML(), scroll);
    if (state.view === "portfolio") return paint(portfolioHTML(), scroll);
    if (state.view === "ask") return paint(globalAskHTML(), scroll);
    if (state.view === "similar" && sel) return paint(similarHTML(), scroll);
    if (state.view === "community") return paint(communityHTML(), scroll);
    if (state.view === "library" && (state.browse !== "groups" || state.open)) return paint(browseHTML(), scroll);
    let html = browseBar();
    const pr = state.project && projectList().find((p) => p.id === state.project);
    if (pr?.summaryHTML) html += pr.summaryHTML({ esc, tone, byId });
    const sn = scope && !like && !state.q && A.graph.byId.get(scope);
    if (sn) return paint(html + scopeHTML(sn, hits), scroll);
    const label = pr ? pr.name : like ? `Like “${esc(like.name)}”` : state.q ? `“${esc(state.q)}”` : state.facet ? esc(FACETS.find((f) => f.id === state.facet)?.name ?? "Filtered") : keepFn() || state.picksOnly ? "Filtered" : `Every ${NOUN[0]}`;
    html += `<div class="sum"><b>${label}</b><span>${hits.length.toLocaleString()} ${noun(hits.length)}${result.ranked ? (like ? " · similar" : qv ? " · semantic" : " · words") : ""}</span></div>`;
    if (!state.q && !like) html += mineHTML();
    const best = state.q && result.ranked && !like ? hits.slice(0, 6) : [];
    bestIds = new Set(best.map((h) => h.t.id));
    if (best.length > 1 && hits.length > best.length) html += `<section class="grp"><h3><i></i>Best matches</h3>${best.map((h, i) => rowHTML(h.t, i)).join("")}</section>`;
    else bestIds.clear();
    const groups = new Map();
    hits.forEach((h, i) => { if (bestIds.has(h.t.id)) return; const f = grpOf(h.t); if (!groups.has(f)) groups.set(f, { f, best: i, rows: [] }); groups.get(f).rows.push(h.t); });
    const order = [...groups.values()].sort((a, b) => (result.ranked ? a.best - b.best : grp(a.f).i - grp(b.f).i));
    const LIM = result.ranked ? 40 : state.libMode === "grid" ? 48 : 30;
    const wrapGrid = (inner) => (state.libMode === "grid" && AD.thumbHTML ? `<div class="libgrid">${inner}</div>` : inner);
    if (like) html += `<section class="grp" style="--c:${tone(like)}"><h3><i></i>${esc(V.similar)}<small>${esc(AD.similarLegend ?? "")}</small></h3>${hits.slice(0, 80).map((h, i) => rowHTML(h.t, i)).join("")}</section>`;
    else for (const g of order) {
      const F = grp(g.f), more = g.rows.length - LIM;
      const subs = new Map(); for (const t of g.rows) { const [id, name, tint] = sub(t), e = subs.get(id) ?? { name, tint, n: 0, node: `a:${g.f}:${id}` }; e.n++; subs.set(id, e); }
      const styles = [...subs.values()].sort((a, b) => b.n - a.n).slice(0, 4).map((e) => `<span data-scope="${esc(e.node)}" style="--t:${tinted(g.f, e.tint)}"><i></i>${esc(e.name)}</span>`).join("");
      html += `<section class="grp" data-g="${esc(g.f)}" style="--c:${F.night}"><h3 data-focus="f:${esc(g.f)}"><i></i>${esc(F.name)}<small>${g.rows.length}${AD.groupNote ? ` · ${esc(AD.groupNote(g.rows))}` : ""}</small><em class="subs">${styles}</em></h3>
      ${wrapGrid(g.rows.slice(0, g.open ? 400 : LIM).map((t, i) => rowHTML(t, i)).join(""))}${more > 0 ? `<button class="more" data-more="${esc(g.f)}">Show ${more} more</button>` : ""}</section>`;
    }
    if (!hits.length) html += `<div class="empty">Nothing matches. Try fewer filters${state.q ? " or other words" : ""}.</div>`;
    if (state.q || like) html += mineHTML();
    html += `<footer class="src">${sourcesLine()}</footer>`;
    paint(html, scroll);
  }
  const GLIDE = [".card", ".mt .mb > i:not(.tg)"];
  const painted = new Set();
  function paint(html, scroll) {
    const key = state.view + "|" + (state.sel ?? ""), seen = painted.has(key); painted.add(key);
    const same = !scroll && body.dataset.v === state.view, was = same && GLIDE.map((s) => [...body.querySelectorAll(s)].map((el) => el.style.cssText));
    body.innerHTML = html; body.dataset.v = state.view; body.classList.toggle("calm", same || seen);
    if (was) GLIDE.forEach((s, g) => { const els = [...body.querySelectorAll(s)]; if (els.length !== was[g].length) return;
      const now = els.map((el) => el.style.cssText); els.forEach((el, i) => { el.style.cssText = was[g][i]; }); body.offsetWidth; els.forEach((el, i) => { el.style.cssText = now[i]; }); });
    for (const el of body.querySelectorAll("[data-lane]")) el.hidden = state.lanesOff.has(el.dataset.lane);
    restPulse(); if (scroll) body.scrollTop = 0; fitSubs();
  }
  function fitSubs() {
    for (const em of body.querySelectorAll(".grp h3 em.subs")) {
      const ss = [...em.children]; ss.forEach((s) => { s.hidden = false; });
      const fits = () => ss[0].getBoundingClientRect().left >= em.getBoundingClientRect().left - 0.5;
      for (let i = ss.length - 1; i > 0 && !fits(); i--) ss[i].hidden = true;
    }
  }
  // --- browse (core/browse.js) ---------------------------------------------------------------------------------
  const browseBar = () => `<nav class="bmodes" role="tablist" aria-label="Browse by">${MODES.map(([id, name]) => `<button role="tab" data-browse="${id}" class="${state.browse === id && !state.open ? "on" : ""}" aria-selected="${state.browse === id}">${esc(name)}</button>`).join("")}${AD.thumbHTML ? `<span class="lm-sw"><button type="button" data-libmode="list" class="${state.libMode === "list" ? "on" : ""}" aria-label="List view" title="List">≡</button><button type="button" data-libmode="grid" class="${state.libMode === "grid" ? "on" : ""}" aria-label="Grid mosaic view" title="Grid">⊞</button></span>` : ""}</nav>`;
  const keptItems = () => result.hits.map((h) => h.t);
  const initials = (s) => String(s).replace(/^the\s+/i, "").split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  const pageBtns = (n) => !MEDIA ? `<small>${n}</small>` : `<span class="bplay"><button data-bplay="play">${ICON.play}Play</button><button data-bplay="shuffle"><svg viewBox="0 0 20 20"><path d="M3 6h3l7 8h4M3 14h3l2-2.3M11 8.3 13 6h4M15 4l2 2-2 2M15 12l2 2-2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Shuffle</button></span><small>${n}</small>`;
  const BMODES = AD.browse ?? [];
  function browseHTML() {
    const kept = keptItems(), d = browse.detail(state.open, kept, BMODES);
    if (state.open && d) {
      const c = tone(d.items[0]);
      return `<div class="bhead" style="--c:${c}"><button class="bback" data-back aria-label="Back">‹ ${esc(MODES.find(([id]) => id === state.browse)?.[1] ?? V.library)}</button>
        <div class="avatar" style="--c:${c}">${esc(initials(d.name))}</div><h2>${esc(d.name)}</h2><p>${d.items.length} ${noun(d.items.length)}</p>
        <div class="bacts">${pageBtns("")}</div></div><div data-blist><section class="grp" style="--c:${c}">${d.items.map((t, i) => rowHTML(t, i)).join("")}</section></div>`;
    }
    let html = browseBar();
    const M = BMODES.find((x) => x.id === state.browse);
    if (M) {
      const G = browse.groupsBy(kept, M);
      html += `<div class="sum"><b>${esc(M.name)}</b><span>${G.length.toLocaleString()}</span></div><div class="blist">${G.map((a) => `<button class="bi" data-open="${esc(M.id)}:${esc(a.key)}" style="--c:${tone(a.items[0])}"><span class="avatar">${esc(initials(a.name))}</span><span class="tt"><b>${esc(a.name)}</b><small>${a.items.length} ${noun(a.items.length)}</small></span><i class="chev">›</i></button>`).join("")}</div>`;
    }
    if (state.browse === "recent") {
      const R = state.recent.map((id) => byId.get(id)).filter(Boolean);
      html += `<div class="sum"><b>Recently opened</b><span>${R.length}</span></div>`;
      html += R.length ? `<div class="bacts">${pageBtns("")}</div><div data-blist><section class="grp">${R.map((t, i) => rowHTML(t, i)).join("")}</section></div>` : `<div class="empty">${esc(NOUN[1][0].toUpperCase() + NOUN[1].slice(1))} you open land here, newest first, on this device.</div>`;
    }
    return html;
  }
  const pageIds = () => (state.open ? browse.detail(state.open, keptItems(), BMODES)?.items.map((t) => t.id) : state.browse === "recent" ? state.recent.filter((id) => byId.has(id)) : null) ?? [];
  const pageName = () => (state.open ? browse.detail(state.open, keptItems(), BMODES)?.name : "Recently opened");
  function playPage(id, shuffle = false) {
    let ids = pageIds(); if (!ids.length) return;
    if (shuffle) ids = browse.shuffled(ids);
    state.plist = { id: "page:" + (state.open ?? state.browse), name: pageName(), ids }; state.radio = null; state.queue = "playlist";
    if (shuffle) toast(`Shuffling “${state.plist.name}”`);
    select(id ?? ids[0], { play: true, fly: true, keepScroll: true });
  }
  function openPage(open) { state.view = lastView = "library"; state.open = open; const m = open.split(":")[0]; if (state.browse === "groups" && BMODES.some((M) => M.id === m)) state.browse = m; renderViews(); renderBody(true); saveHash(); if (!wide() && sh.target === "peek") sheetTo("half"); }
  // Similar: one flat list around a seed. The seed stays put while you play through its list; "Re-centre" re-seeds.
  function similarHTML() {
    const seed = byId.get(simSeed), cur = byId.get(state.sel);
    if (!seed || !sim.length) return `<div class="sum"><b>Like “${esc(cur.name)}”</b></div><div class="empty">Nothing to compare yet.</div>`;
    return `<div class="sum"><b>Like “${esc(seed.name)}”</b><span>${sim.length}</span></div>
      ${simSeed !== state.sel ? `<button class="more" data-act="reseed">Re-centre on “${esc(cur.name)}”</button>` : ""}
      <section class="grp" style="--c:${tone(seed)}"><h3><i></i>${esc(V.similar)}<small>${esc(AD.similarLegend ?? "")}</small></h3>${[seed, ...sim.map((n) => n.t)].map((t, i) => rowHTML(t, i, i ? sim[i - 1].why : "the seed")).join("")}</section>`;
  }
  // Community: who is here, what they're opening, the radio, published lists, the charts (needs the relay).
  function communityHTML() {
    const R = social.room, rows = (ids, w) => ids.map((id) => byId.get(id)).filter(Boolean).map((t, i) => rowHTML(t, i, w(t))).join("");
    const radio = `<section class="room"><div class="radio-row"><button data-radio="ear" class="${state.radio === "ear" ? "on" : ""}"><b>Similar radio</b><small>${state.sel ? `from “${esc(byId.get(state.sel)?.name)}”, endless` : "endless, drifting by similarity"}</small></button>${R.on ? `<button data-radio="crowd" class="${state.radio === "crowd" ? "on" : ""}"><b>Crowd radio</b><small>what people here like and open</small></button>` : ""}</div></section>`;
    if (!R.on) return `<div class="sum"><b>${esc(V.community)}</b></div>${radio}<div class="empty">${online() ? "The shared layer is offline right now." : "The shared layer isn't deployed for this site, so live presence, everyone's likes and published lists are off."} Your ${esc(PICKS.label.replace(/^♥\s*/, "").toLowerCase())} still works on this device.</div>`;
    const nowIds = R.now.map(([id]) => id), cnt = Object.fromEntries(R.now);
    const liked = Object.entries(R.likes).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([id]) => id);
    const pl = R.playlists.map((p) => `<div class="pl-card ${state.plist?.id === p.id ? "on" : ""}" data-pl="${p.id}"><button class="pl-go" data-plplay="${p.id}" aria-label="Play ${esc(p.name)}">${ICON.play}</button>
      <span class="tt"><b>${esc(p.name)}</b><small>${p.tracks.length} · ${p.plays} play${p.plays === 1 ? "" : "s"}${p.own ? " · yours" : ""}</small></span>
      <span class="hv ${p.liked ? "on" : ""}" data-plheart="${p.id}" role="button" aria-label="Like list">${ICON.heart}${p.likes ? `<small>${p.likes}</small>` : ""}</span>${p.own ? `<button class="pl-x" data-plx="${p.id}" aria-label="Unpublish">×</button>` : ""}</div>`).join("");
    return `<div class="sum"><b>${esc(V.community)}</b><span>${social.compact(R.views)} views · ${social.compact(R.visitors)} visitors · ${social.compact(R.plays)} plays</span></div>
      <section class="room"><div class="live-big"><i></i><b>${R.here}</b> here now<span>${R.listening} listening</span></div></section>${radio}
      ${nowIds.length ? `<section class="grp" style="--c:#4fd69a"><h3><i></i>Open right now<small>${R.listening}</small></h3>${rows(nowIds, (t) => `${cnt[t.id]} here now`)}</section>` : ""}
      <section class="grp" style="--c:#ffbf4d"><h3><i></i>Published lists<small>${R.playlists.length}</small></h3>
        <form class="pub" id="pub"><input id="pubname" maxlength="60" placeholder="${state.picks.size ? `Name a list of your ${state.picks.size}…` : "Heart some to publish a list"}" ${state.picks.size ? "" : "disabled"} /><button ${state.picks.size ? "" : "disabled"}>Publish</button></form>
        ${pl || `<div class="empty">No lists yet.</div>`}</section>
      ${liked.length ? `<section class="grp" style="--c:#ff86b8"><h3><i></i>Most liked</h3>${rows(liked, (t) => `♥ ${R.likes[t.id]}`)}</section>` : ""}`;
  }
  function renderLive() {
    const R = social.room, el = $("#live"); if (!el) return;
    el.hidden = !R.on;
    el.innerHTML = `<i></i><b>${R.here}</b><span>here</span><span class="sep"></span><b>${social.compact(R.views)}</b><span>visits</span>`;
    el.classList.remove("tight"); const row = el.parentElement; if (row.scrollWidth > row.clientWidth + 1) el.classList.add("tight");
  }
  addEventListener("resize", () => renderLive(), appSig);
  let roomT = 0;
  social.onRoom(() => { renderLive(); renderPlayer(); clearTimeout(roomT); roomT = setTimeout(() => { if (tuning) return; if (state.view === "community" || state.view === "track") { const st = body.scrollTop; renderBody(false); body.scrollTop = st; } }, 120); });
  function startRadio(kind) {
    state.radio = state.radio === kind ? null : kind; state.plist = null; buzz();
    radioTrail.length = 0; if (state.sel) radioTrail.push(state.sel);
    if (state.radio) { state.queue = "radio"; toast(kind === "ear" ? "Similar radio: it keeps going, one neighbour at a time" : "Crowd radio: what the room likes"); if (!state.sel || audio.paused || kind === "crowd") step(1); }
    else { state.queue = "library"; toast("Radio off"); }
    renderViews(); renderBody(false); renderPlayer();
  }
  function playPlaylist(id) {
    const p = social.room.playlists.find((x) => x.id === id); if (!p) return;
    const ids = p.tracks.filter((x) => byId.has(x)); if (!ids.length) return toast(`None of these are in this atlas`);
    state.plist = { id: p.id, name: p.name, ids }; state.radio = null; state.queue = "playlist"; social.playlistPlayed(p.id);
    toast(`Playing “${p.name}”`); select(ids[0], { play: true, fly: true, keepScroll: true }); renderBody(false); saveHash();
  }
  function renderViews() {
    const has = !!state.sel, nav = $("#views");
    if (!has && needsSel(state.view)) state.view = HOME;
    nav.querySelectorAll("[data-view]").forEach((b) => { const v = b.dataset.view; b.classList.toggle("on", v === state.view); b.classList.toggle("queue", (v === state.queue || (v === "community" && ["radio", "playlist"].includes(state.queue))) && has); b.disabled = needsSel(v) && !has; b.setAttribute("aria-selected", v === state.view); });
    const k = TABS.indexOf(state.view); nav.style.setProperty("--k", Math.max(0, k)); nav.classList.toggle("off", k < 0);
    // The briefing page carries the name, pick and share itself; the title strip above it would only repeat them.
    // The global Ask page is about everything, so the selected item's strip would mislead there too.
    sheet.classList.toggle("briefed", (!!AD.briefing && state.view === "track" && has) || state.view === "ask");
    for (const id of ["#vn", "#pfn"]) { const el = $(id); if (el) el.textContent = result.hits.length.toLocaleString(); }
    const dxn = $("#dxn"); if (dxn) dxn.textContent = state.dissect.size ? String(state.dissect.size) : "";
  }
  let lastView = HOME;
  function setView(v, scroll = true) {
    if (!VIEWS.includes(v) || (needsSel(v) && !state.sel)) return;
    if (v === "community") social.loadPlaylists();
    if (v === "similar" && !simSeed) reseed();
    const d = TABS.indexOf(v) - TABS.indexOf(lastView); lastView = state.view = v;
    renderViews(); renderBody(scroll); saveHash();
    if (d && !reduced) { body.classList.remove("in-l", "in-r"); void body.offsetWidth; body.classList.add(d > 0 ? "in-r" : "in-l"); }
    if (!wide() && sh.target === "peek") sheetTo("half");
  }
  function reseed() { const t = byId.get(state.sel); simSeed = t?.id ?? null; sim = t ? nbr(t, all, 40) : []; }
  $("#views").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b && !b.disabled) { buzz(); setView(b.dataset.view); } });
  { let x0 = null, y0 = 0; // swipe the body sideways to move between views
    body.addEventListener("touchstart", (e) => { heldGesture = false; if (e.target.closest("input, textarea, .ask, .pfw")) { x0 = null; return; } x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    body.addEventListener("touchend", (e) => { if (x0 === null || heldGesture) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null; if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) setView(TABS[TABS.indexOf(state.view) + (dx < 0 ? 1 : -1)]); }, { passive: true }); }
  const SOURCES = AD.sources ?? {};
  const sourcesLine = () => { const n = {}; for (const t of all) n[t.src] = (n[t.src] ?? 0) + 1; return `Sources: ${Object.keys(n).map((k) => `${esc(SOURCES[k] ?? (k === "mine" ? "yours (this device)" : k))} ${n[k].toLocaleString()}`).join(" · ")}.${AD.sourcesNote ? " " + esc(AD.sourcesNote) : ""}`; };

  // --- the card: lineage, live counts, meters you can steer, layers, the adapter's own body, actions -------------
  const meters = AD.meters ?? [];
  const ord = (n) => { n = Math.round(n); const t = n % 100, u = n % 10; return n + (t > 10 && t < 14 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"); };
  const meterStyle = (M, x) => (M.stops ? ` style="--g:linear-gradient(90deg,${M.stops.map((s) => `rgb(${s})`).join(",")});--k:${rampOf(M.stops, x)}"` : "");
  const rampOf = (stops, x) => { x = Math.max(0, Math.min(1, x)) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(x)), k = x - i, a = stops[i], b = stops[i + 1]; return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(",")})`; };
  function metersHTML(t, tv0) {
    const ms = meters.filter((M) => t.p?.[M.key] != null); if (!ms.length) return "";
    const one = (M) => {
      const p = t.p[M.key], tv = tv0?.[M.key] ?? p, moved = Math.abs(tv - p) > 0.02;
      return `<div class="mt"${meterStyle(M, tv)}><span class="ml">${esc(M.label)}</span><span class="mb"><i style="left:${(p * 100).toFixed(1)}%"></i>${tv0 ? `<i class="tg" style="left:${(tv * 100).toFixed(1)}%"></i>` : ""}<input class="tune" type="range" min="0" max="100" value="${Math.round(tv * 100)}" data-k="${esc(M.key)}" aria-label="Find one with this ${esc(M.label.toLowerCase())}"></span><span class="mw"><span>${esc(M.lo)}</span><b>${moved ? `${ord(p * 100)} → ${ord(tv * 100)} pct` : `${ord(p * 100)} pct`}</b><span>${esc(M.hi)}</span></span><span class="mv">${esc(M.fmt ? M.fmt(t) : "")}</span></div>`;
    };
    return `<div class="meters${tv0 ? " tuning" : ""}"><p class="hint">${tv0 ? "Your settings · the closest are below" : AD.meterHint ?? "Drag a meter: it switches to the one that measures like that. pct = its rank among all"}</p>${ms.map(one).join("")}</div>`;
  }
  function cardHTML(t) {
    const c = tone(t), L = AD.levels, sub2 = AD.lineage?.(t) ?? [];
    const rows = [[t.path[0][1], AD.groups.find((G) => G.id === t.path[0][0])?.ask ?? ""], [t.path[1][1], sub2[1] ?? ""], [t.path[2][1], sub2[2] ?? ""], [`<em>${esc(t.name)}</em>`, esc(t.sub ?? "")]];
    const lk = social.room.likes[t.id] ?? 0, pl = social.room.streams[t.id] ?? 0;
    return `<article class="card" style="--c:${c}">
      ${AD.cardHero ? AD.cardHero(t, { esc, tone, byId }) : ""}
      <div class="lin">${L.map((l, i) => `<div class="lv"><b>0${i + 1}</b><span class="k">${esc(l)}</span><span class="v">${i === 3 ? rows[i][0] : esc(rows[i][0])}</span>${rows[i][1] ? `<span class="s">${i === 3 ? rows[i][1] : esc(rows[i][1])}</span>` : ""}</div>`).join("")}</div>
      ${askHTML(t)}
      ${social.room.on ? `<div class="pop"><span>♥ <b>${social.compact(lk)}</b> ${lk === 1 ? "like" : "likes"}</span><span>▶ <b>${social.compact(pl)}</b> ${pl === 1 ? "play" : "plays"}</span><small>from everyone</small></div>` : ""}
      ${metersHTML(t, tune ? tune.p : null)}
      ${tuneHTML(t)}
      ${nbrs.length ? `<button class="tease" data-act="similar"><b>${esc(AD.teaseLabel ?? "Similar")}</b><span>${nbrs.slice(0, 3).map((n) => `<em style="--c:${tone(n.t)}">${esc(n.t.name)}</em>`).join("")}</span><small>see ${Math.max(nbrs.length, sim.length)}+ →</small></button>` : ""}
      ${AD.card ? AD.card(t, { esc, tone, byId }) : ""}
      ${layersHTML(t)}
      <div class="acts"><button data-act="similar">More like this</button>${AD.dissect ? `<button data-act="dissect" class="${state.dissect.has(t.id) ? "on" : ""}">${state.dissect.has(t.id) ? "In Dissect ✓" : "+ Dissect"}</button>` : ""}${AD.lightbox ? `<button data-lightbox="${esc(t.id)}">Full screen</button>` : ""}<button data-act="pick" class="${state.picks.has(t.id) ? "on" : ""}">${state.picks.has(t.id) ? `${esc(PICKS.on ?? "♥ Picked")}` : `${esc(PICKS.add ?? "♥ Pick")}`}</button>${(t.links ?? []).filter((l) => safeHref(l.url)).slice(0, 3).map((l) => link(`${l.label} ↗`, l.url)).join("")}</div>
    </article>`;
  }
  // --- briefing page: the open item as a full-height, typeset page built from the adapter's sections ------------
  // adapter.briefing(item, { esc, tone, byId, link }) -> [section] (section types: src/ui/briefing.js). link(id) is
  // the in-app href of another item (its pretty path where the host rewrites one, else #t=<id>). A { type: "ask" }
  // section places the ask box; without one it follows the page's leading strip / status / callout sections.
  // adapter.briefingKicker?(t) -> [words] and briefingSub?(t) -> text dress the header. Long bodies fold; tap to open.
  function briefPageHTML(t) {
    const c = tone(t), S = (AD.briefing(t, { esc, tone, byId, link: itemHref }) ?? []).filter(Boolean);
    let at = S.findIndex((s) => s.type === "ask");
    if (at < 0) { at = 0; while (at < S.length && ["strip", "status", "callout"].includes(S[at].type)) at++; }
    const parts = S.map((s) => (s.type === "ask" ? "" : sectionHTML(s)));
    parts.splice(at, 0, askHTML(t));
    const kick = AD.briefingKicker?.(t) ?? t.path.map((p) => p[1]);
    const on = state.picks.has(t.id), aside = `<button class="ib sm heart${on ? " on" : ""}" data-act="pick" aria-label="${esc(on ? PICKS.on ?? "Picked" : PICKS.add ?? "Pick")}" aria-pressed="${on}">${ICON.heart}</button><button class="ib sm" data-act="share" aria-label="Share"><svg viewBox="0 0 20 20"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
    return `<article class="bpage" style="--c:${c}">${headerHTML({ kicker: kick, name: t.name, sub: AD.briefingSub?.(t) ?? t.sub, tone: c, aside })}${parts.join("")}
      ${nbrs.length ? `<button class="tease" data-act="similar"><b>${esc(AD.teaseLabel ?? V.similar)}</b><span>${nbrs.slice(0, 3).map((n) => `<em style="--c:${tone(n.t)}">${esc(n.t.name)}</em>`).join("")}</span><small>see ${Math.max(nbrs.length, sim.length)}+ →</small></button>` : ""}
      <div class="acts"><button data-act="similar">More like this</button><button data-act="pick" class="${state.picks.has(t.id) ? "on" : ""}">${state.picks.has(t.id) ? esc(PICKS.on ?? "♥ Picked") : esc(PICKS.add ?? "♥ Pick")}</button>${(t.links ?? []).filter((l) => safeHref(l.url)).slice(0, 3).map((l) => link(`${l.label} ↗`, l.url)).join("")}</div>
      ${AD.sourcesNote ? `<footer class="src">${esc(AD.sourcesNote)}</footer>` : ""}</article>`;
  }
  body.addEventListener("click", (e) => { const p = e.target.closest(".bbd.fold"); if (p) p.classList.toggle("open"); });
  // An in-app item link inside a page (/<noun>/<slug>) selects that item here instead of reloading the app.
  body.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]"); if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0 || a.target === "_blank") return;
    const k = inAppSlug(a.getAttribute("href"), { noun: AD.pretty ?? "item", origin: location.origin }), id = k && slugs?.bySlug.get(k)?.id;
    if (id && byId.has(id)) { e.preventDefault(); buzz(); select(id, { fly: true, view: "track" }); }
  });

  // --- portfolio: every kept item as a table row (core/portfolio.js), grouped by the lens's ring-1 group ----------
  // adapter.portfolio = { columns: [{ id, name, value(t), sort?(t), num?, mono?, fmt?(v, t) }], sort?: {col, dir} }.
  // Same filters as the map (chips, pins, search, lens). Tap a header to sort; tap a row to fly there and open it.
  const PF = AD.portfolio ?? null;
  state.pf = store.get("pf", null) ?? PF?.sort ?? null;
  const pfCell = (v, c, t) => (c.fmt ? c.fmt(v, t) : v == null ? "" : typeof v === "number" ? v.toLocaleString() : String(v));
  function portfolioHTML() {
    const items = result.hits.map((h) => h.t), cols = PF.columns;
    const M = portfolioModel(items, { columns: cols, sort: state.pf, groupOf: grpOf, order: org.groups.map((G) => G.id), fmt: pfCell });
    const sc = cols.find((c) => c.id === M.sort?.col), label = like ? `Like “${esc(like.name)}”` : state.q ? `“${esc(state.q)}”` : keepFn() || state.picksOnly ? "Filtered" : `Every ${NOUN[0]}`;
    const arrow = (c) => (M.sort?.col === c.id ? (M.sort.dir === "asc" ? "↑" : "↓") : "");
    const th = (c, i) => `<th scope="col" class="${c.num ? "n" : ""}${i === 0 ? " pf0" : ""}" aria-sort="${M.sort?.col === c.id ? (M.sort.dir === "asc" ? "ascending" : "descending") : "none"}"><button data-pfsort="${esc(c.id)}">${esc(c.name)}<i>${arrow(c)}</i></button></th>`;
    const row = (r) => `<tr class="pfr${state.sel === r.id ? " sel" : ""}" data-pf="${esc(r.id)}" tabindex="0" style="--c:${tone(r.t)}">${r.cells.map((v, i) => (i === 0 ? `<th scope="row" class="pf0"><i></i><b>${esc(v)}</b></th>` : `<td class="${cols[i].num ? "n" : ""}${cols[i].mono ? " m" : ""}">${esc(v)}</td>`)).join("")}</tr>`;
    const groups = M.groups.map((g) => { const G = grp(g.id); return `<tbody class="pfg" style="--c:${G?.night ?? "var(--ink)"}"><tr class="pfh"><th colspan="${cols.length}" scope="rowgroup"><span><i></i>${esc(G?.name ?? g.id)}<small>${g.n}</small></span></th></tr>${g.rows.map(row).join("")}</tbody>`; }).join("");
    return `<div class="sum pfsum"><b>${label}</b><span>${M.total.toLocaleString()} ${noun(M.total)} · ${M.groups.length} ${esc((LENSES.find((L) => L.id === state.lens)?.name ?? "").toLowerCase())} groups${sc ? ` · by ${esc(sc.name.toLowerCase())} ${arrow(sc)}` : ""}</span></div>
      ${ASK?.global ? `<button class="pfask" data-view-go="ask"><b>${esc(ASK.global.cta ?? `Ask about all ${NOUN[1]}`)}</b><small>${esc(ASK.global.ctaSub ?? "answers from the data, with sources")}</small><i>→</i></button>` : ""}
      ${M.total ? `<div class="pfw"><table class="pft"><thead><tr>${cols.map(th).join("")}</tr></thead>${groups}</table></div>` : `<div class="empty">Nothing matches. Try fewer filters${state.q ? " or other words" : ""}.</div>`}
      <footer class="src">${sourcesLine()}</footer>`;
  }
  const openRow = (id) => { buzz(); select(id, { fly: true, view: "track" }); if (!wide()) sheetTo("full"); };
  body.addEventListener("click", (e) => {
    const s = e.target.closest("[data-pfsort]"); if (s) { const c = PF.columns.find((x) => x.id === s.dataset.pfsort); if (!c) return; buzz(); state.pf = nextSort(state.pf, c); store.set("pf", state.pf); const st = body.scrollTop, sl = body.querySelector(".pfw")?.scrollLeft ?? 0; renderBody(false); body.scrollTop = st; const w = body.querySelector(".pfw"); if (w) w.scrollLeft = sl; return; }
    const r = e.target.closest("[data-pf]"); if (r) return openRow(r.dataset.pf);
    const g = e.target.closest("[data-view-go]"); if (g) { buzz(); return setView(g.dataset.viewGo); }
  });
  body.addEventListener("keydown", (e) => { const r = e.target.closest?.("[data-pf]"); if (r && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openRow(r.dataset.pf); } });

  // --- ask: a question about the open item (or every item), answered by an agent behind the page's own server -----
  // adapter.ask = { endpoint: "api/ask", title?, note?, placeholder?, context(t) -> text, refs?(t) -> [source refs],
  //                 examples?(t) -> [q], global?: { title, note, cta, placeholder, context(items) -> text, refs?(), examples?() } }.
  // GET endpoint -> { ready } decides "Ask is offline". POST { id, name, question, context, refs } -> text/event-stream
  // of status | delta {text} | done {ms} | error {message} (tools/ask-bridge.mjs proxies it to z0bridge -> Hermes ACP).
  // Stop aborts the request; the server cancels the turn. Answers stay per item for the visit. No token in the page.
  const ASK = AD.ask ?? null, asked = new Map();
  const GLOBAL = ASK?.global ? { id: "*", name: ASK.global.name ?? AD.title } : null;
  const itemOf = (id) => (id === "*" ? GLOBAL : byId.get(id));
  const askUrl = () => new URL(ASK.endpoint ?? "api/ask", document.baseURI);
  // ask.headers?() -> extra request headers for the host (a CSRF token on a session-cookie host such as Frappe).
  // Same-origin only, like the endpoint; never put a bridge token here (the token stays on the server).
  const askHeaders = (h) => ({ ...(ASK?.headers?.() ?? {}), ...h });
  let askReady = null, probing = false; // null: not checked yet
  function probeAsk() {
    if (!ASK || probing || askReady !== null) return; probing = true;
    fetch(askUrl(), { headers: askHeaders({ accept: "application/json" }) }).then((r) => (r.ok ? r.json() : { ready: false })).then((j) => { askReady = j?.ready === true; }, () => { askReady = false; })
      .finally(() => { probing = false; for (const el of body.querySelectorAll(".ask[data-ask]")) paintAsk(el.dataset.ask); });
  }
  const liveQ = (x) => !x.done && !x.err && !x.stopped;
  function qaHTML(x, i) {
    const st = x.err ? `<span class="as err">${esc(x.err)}</span>` : x.stopped ? `<span class="as">stopped${x.a ? " · partial answer" : ""}</span>` : x.done ? `<span class="as">${esc(x.meta ?? "answered")}</span>` : `<span class="as busy">${esc(x.status || "asking")}…</span>`;
    return `<div class="qa${liveQ(x) ? " asking" : ""}" data-i="${i}"><p class="aq">${esc(x.q)}</p><div class="aa">${x.a ? formatAnswer(x.a) : liveQ(x) ? `<span class="adots"><i></i><i></i><i></i></span>` : ""}</div>${st}</div>`;
  }
  function askHTML(t) {
    if (!ASK || !t) return "";
    if (askReady === null) queueMicrotask(probeAsk);
    const glob = t.id === "*", G = glob ? ASK.global : ASK, log = asked.get(t.id) ?? [], busy = log.some(liveQ), off = askReady === false;
    const ex = log.length || off ? [] : ((glob ? G.examples?.() : G.examples?.(t)) ?? []).slice(0, 3);
    const title = glob ? "" : `<h3 class="bh">${esc(ASK.title ?? `Ask about this ${NOUN[0]}`)}${ASK.note ? `<em>${esc(ASK.note)}</em>` : ""}</h3>`;
    return `<section class="ask bsec${off ? " off" : ""}" data-ask="${esc(t.id)}">${title}
      <div class="alog">${log.map(qaHTML).join("")}</div>
      ${off ? `<p class="aoff"><i></i><span><b>Ask is offline</b><small>${esc(ASK.offline ?? "This page's server has no agent behind it right now.")}</small></span><button type="button" data-askretry>Retry</button></p>` : ""}
      <form class="aform" data-askform="${esc(t.id)}"><textarea name="q" rows="2" maxlength="2000" placeholder="${esc(G.placeholder ?? `Ask anything about ${t.name}`)}" aria-label="${esc(glob ? G.title ?? "Ask" : `Question about ${t.name}`)}"${busy || off ? " disabled" : ""}></textarea>${busy ? `<button type="button" class="astop" data-askstop="${esc(t.id)}" aria-label="Stop the answer">Stop</button>` : `<button type="submit"${off ? " disabled" : ""}>Ask</button>`}</form>
      ${ex.length ? `<div class="aex">${ex.map((x) => `<button type="button" data-askex="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : ""}</section>`;
  }
  function globalAskHTML() {
    if (!GLOBAL) return "";
    const G = ASK.global, n = result.hits.length;
    return `<article class="bpage gask">${headerHTML({ kicker: [AD.title, `${n.toLocaleString()} ${noun(n)}${n < all.length ? " in view" : ""}`], name: G.title ?? `Ask about every ${NOUN[0]}`, sub: G.note ?? "" })}${askHTML(GLOBAL)}</article>`;
  }
  function paintAsk(id) {
    const el = body.querySelector(`.ask[data-ask="${CSS.escape(id)}"]`), t = itemOf(id); if (!el || !t) return;
    const ta = el.querySelector("textarea"), keep = ta && document.activeElement === ta ? ta.value : null;
    el.outerHTML = askHTML(t);
    const nt = body.querySelector(`.ask[data-ask="${CSS.escape(id)}"] textarea`); if (nt && keep != null) { nt.value = keep; nt.focus(); }
  }
  function paintQA(id, i) {
    const x = asked.get(id)?.[i], el = body.querySelector(`.ask[data-ask="${CSS.escape(id)}"] .qa[data-i="${i}"]`); if (!x || !el) return;
    el.outerHTML = qaHTML(x, i);
  }
  const OFFLINE = "Ask is offline";
  async function askSend(id, question) {
    const t = itemOf(id); question = String(question ?? "").trim(); if (!ASK || !t || !question) return;
    const log = asked.get(id) ?? []; asked.set(id, log);
    if (log.some(liveQ)) return toast("Still answering the last one");
    const ac = new AbortController(), x = { q: question, a: "", status: "asking", done: false, err: null, stopped: false, t0: performance.now(), ac }, i = log.push(x) - 1;
    paintAsk(id); buzz();
    const end = (err, ms) => { x.ac = null; if (err) x.err = err; else if (!x.stopped) { x.done = true; x.meta = `answered in ${Math.max(1, Math.round((ms ?? performance.now() - x.t0) / 1000))} s`; } paintAsk(id); };
    try {
      const G = id === "*" ? ASK.global : ASK, items = result.hits.map((h) => h.t);
      const ctx = id === "*" ? G.context?.(items) ?? "" : G.context?.(t) ?? "", refs = (id === "*" ? G.refs?.(items) : G.refs?.(t)) ?? [];
      const res = await fetch(askUrl(), { method: "POST", signal: ac.signal, headers: askHeaders({ "content-type": "application/json", accept: "text/event-stream" }), body: JSON.stringify({ id, name: t.name, question, context: ctx, refs }) });
      if (!res.ok || !res.body) {
        let m = null; try { m = (await res.json()).error?.message ?? null; } catch { /* not JSON */ }
        if (res.status === 404 || res.status === 502 || res.status === 503 || res.status === 504) { askReady = false; return end(OFFLINE); }
        return end(m ?? `The ask service answered ${res.status}`);
      }
      askReady = true;
      const rd = res.body.getReader(), dec = new TextDecoder(), push = sseReader(); let paintT = 0;
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        for (const ev of push(dec.decode(value, { stream: true }))) {
          const d = ev.data ?? {};
          if (ev.event === "delta") { x.a += d.text ?? ""; x.status = "answering"; }
          else if (ev.event === "status") x.status = d.text ?? x.status;
          else if (ev.event === "error") { if (d.code === "offline") askReady = false; return end(d.message ?? "The agent stopped with an error"); }
          else if (ev.event === "done") return end(null, d.ms);
        }
        if (!paintT) paintT = requestAnimationFrame(() => { paintT = 0; paintQA(id, i); });
      }
      end(x.a ? null : "The connection closed before an answer");
    } catch (e) {
      if (e.name === "AbortError") { x.stopped = true; return end(null); }
      askReady = false; end(OFFLINE);
    }
  }
  body.addEventListener("submit", (e) => { const f = e.target.closest("[data-askform]"); if (!f) return; e.preventDefault(); askSend(f.dataset.askform, f.q.value); });
  body.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.matches?.(".aform textarea")) { e.preventDefault(); e.target.form.requestSubmit(); } });
  body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-askex]"); if (b) { e.stopPropagation(); const id = b.closest("[data-ask]")?.dataset.ask; if (id) askSend(id, b.dataset.askex); return; }
    const s = e.target.closest("[data-askstop]"); if (s) { e.stopPropagation(); buzz(); const x = (asked.get(s.dataset.askstop) ?? []).find(liveQ); x?.ac?.abort(); return; }
    if (e.target.closest("[data-askretry]")) { e.stopPropagation(); buzz(); askReady = null; probeAsk(); }
  }, true);

  // --- tune: the card's meters steer what is selected (drag one: the closest match takes over) -----------------
  let tune = null, tuneT = 0, tuning = false, tunePaint = false;
  const words = Object.fromEntries(meters.map((M) => [M.key, [M.lo, M.hi]]));
  function tuneHTML(t) {
    if (!tune?.rows) return "";
    const next = tune.rows.filter((r) => r.t.id !== t.id).slice(0, 5);
    return `<section class="tunes"><h4>Next closest<small>to your settings</small><button data-act="untune">Reset</button></h4>${next.length ? next.map((r, i) => rowHTML(r.t, i, r.why)).join("") : `<div class="empty">Nothing else measures like that.</div>`}</section>`;
  }
  function retune() {
    const seed = byId.get(tune?.seed); if (!seed) return;
    tune.rows = tuneMatch(seed, tune.p, all, { k: 6, withSeed: true, words });
    const best = tune.rows[0]?.t;
    if (best && best.id !== state.sel) { buzz(); toast(`Now “${best.name}” · ${tune.rows[0].why}`); select(best.id, { play: !audio.paused, keepScroll: true, tuned: true }); }
    else paintTune();
    const cur = byId.get(state.sel);
    A.setLinks(cur.id, tune.rows.filter((r) => r.t !== cur).map((r, i) => ({ id: r.t.id, w: 1 - i * 0.12 })));
    focusSel(700);
  }
  function paintTune() {
    const t = byId.get(state.sel); if (!t) return;
    const el = body.querySelector(".tunes"), html = tuneHTML(t);
    if (el) el.outerHTML = html.replace('class="tunes', 'class="tunes still'); else body.querySelector(".meters")?.insertAdjacentHTML("afterend", html);
    const hint = body.querySelector(".meters .hint"); if (hint) hint.textContent = "Your settings steer the selection · dim tick = this one";
    body.querySelector(".meters")?.classList.add("tuning");
    for (const inp of body.querySelectorAll("input.tune")) { const p = t.p?.[inp.dataset.k], tick = inp.parentElement.querySelector("i:not(.tg)"); if (p != null && tick) tick.style.left = `${(p * 100).toFixed(1)}%`; }
    const top = body.querySelector(".card .lin .lv:last-child .v"); if (top) top.innerHTML = `<em>${esc(t.name)}</em>`;
  }
  function untune() {
    tune = null; const t = byId.get(state.sel); if (!t) return;
    const top = nbrs[0]?.score || 1;
    A.setLinks(nbrs.length ? t.id : null, nbrs.map((n) => ({ id: n.t.id, w: Math.max(0, (n.score / top - 0.6) / 0.4) })));
    const st = body.scrollTop; renderBody(false); body.scrollTop = st; focusSel(600);
  }
  body.addEventListener("pointerdown", (e) => { if (e.target.closest("input.tune")) tuning = true; });
  addEventListener("pointerup", () => {
    if (!tuning) return; tuning = false; buzz();
    clearTimeout(tuneT); if (tune) retune();
    if (tunePaint) { tunePaint = false; const st = body.scrollTop; renderBody(false); body.scrollTop = st; }
  }, appSig);
  body.addEventListener("input", (e) => {
    const inp = e.target.closest("input.tune"), t = state.sel && byId.get(state.sel); if (!inp || !t?.p) return;
    if (!tune) tune = { seed: t.id, p: Object.fromEntries(Object.entries(t.p).filter(([k, v]) => v != null && words[k])), rows: null, notch: {}, step: {} };
    const k = inp.dataset.k, raw = +inp.value;
    // Magnetic sticky notches apply during pointer drag only so keyboard ArrowLeft/ArrowRight can reach every 1% value.
    const snap = tuning ? stickySnap(raw, [0, 25, 50, 75, 100], 2.5) : { value: raw, snapped: false, notch: null };
    if (snap.snapped) {
      inp.value = String(snap.value);
      if (tune.notch?.[k] !== snap.notch) {
        if (tune.notch) tune.notch[k] = snap.notch;
        haptic("detent", { pitch: 0.8 + (snap.value / 100) * 0.45 });
      }
    } else {
      if (tune.notch) tune.notch[k] = null;
      const bucket = Math.round(raw / 5);
      if (tune.step?.[k] !== bucket) {
        if (tune.step) tune.step[k] = bucket;
        haptic("micro", { pitch: 0.78 + (raw / 100) * 0.48 });
      }
    }
    const v = +inp.value / 100; tune.p[k] = v;
    const mb = inp.parentElement; let g = mb.querySelector(".tg"); if (!g) { g = document.createElement("i"); g.className = "tg"; mb.prepend(g); }
    g.style.left = `${v * 100}%`;
    const M = meters.find((x) => x.key === k); if (M?.stops) mb.parentElement.style.setProperty("--k", rampOf(M.stops, v));
    const b = mb.parentElement.querySelector(".mw b"), p0 = Math.round((t.p[k] ?? v) * 100), p1 = Math.round(v * 100);
    if (b) b.textContent = p0 === p1 ? `${ord(p0)} pct` : `${ord(p0)} → ${ord(p1)} pct`;
    if (!tune.leadT) tune.leadT = setTimeout(() => {
      if (!tune) return; tune.leadT = 0;
      const lead = tuneMatch(byId.get(tune.seed), tune.p, all, { k: 1, withSeed: true, words })[0]?.t.id;
      if (lead && lead !== tune.lead) { tune.lead = lead; buzz(); }
    }, 90);
    clearTimeout(tuneT); tuneT = setTimeout(retune, 260);
  });

  // A ring-2 or ring-3 node scopes the list to its own items under its own heading; a group jumps to its section.
  let scope = null;
  const scopeItems = (n) => (n.level === 3 ? n.items : n.children.flatMap((c) => c.items ?? []));
  function showNode(n) {
    const was = scope; scope = n && n.level >= 2 ? n.id : null;
    if (scope) { if (!wide() && sh.target === "peek") sheetTo("half"); state.view = "library"; state.browse = "groups"; state.open = null; renderViews(); renderBody(true);
      const hd = body.querySelector(".bhead.scope"); if (hd) body.scrollTop = hd.offsetTop - 10; return; }
    if (was) { if (state.view === "library") renderBody(true); }
    if (n?.level === 1) scrollToGroup(n.top);
  }
  function scopeHTML(n, hits) {
    const ids = new Set(scopeItems(n).map((t) => t.id)), rows = hits.filter((h) => ids.has(h.t.id)).map((h) => h.t);
    const top = n.parent?.level === 2 ? n.parent.parent : n.parent, F = grp(n.top);
    const path = [top?.name, n.level === 3 ? n.parent.name : null].filter(Boolean).map(esc).join(" · ");
    const kids = n.level === 2 && n.children.length > 1 ? `<em class="subs scopes">${n.children.map((c) => `<span data-scope="${esc(c.id)}" style="--t:${tinted(n.top, c.tint)}"><i></i>${esc(c.name)}</span>`).join("")}</em>` : "";
    return `<div class="bhead scope" style="--c:${F?.night ?? "var(--ink)"}"><button class="bback" data-scope="${esc(n.parent?.id ?? "root")}" aria-label="Back to ${esc(n.parent?.name ?? "everything")}">‹ ${esc(n.parent?.name ?? `Every ${NOUN[0]}`)}</button>
      <h2>${esc(n.name)}</h2><p>${path ? `${path} · ` : ""}${rows.length} ${noun(rows.length)}</p>${kids}</div>
      <section class="grp scoped" data-scope-id="${esc(n.id)}" style="--c:${F?.night ?? "var(--ink)"}">
      ${rows.length ? rows.map((t, i) => rowHTML(t, i)).join("") : `<div class="empty">No ${esc(n.name)} ${NOUN[1]} match these filters.</div>`}</section>`;
  }
  function scrollToGroup(gid) { if (state.view !== "library") setView("library", false); const g = body.querySelector(`.grp[data-g="${CSS.escape(gid)}"]`); if (g) { if (!wide() && sh.target === "peek") sheetTo("half"); body.scrollTo({ top: g.offsetTop - 8, behavior: reduced ? "auto" : "smooth" }); } }

  body.addEventListener("click", async (e) => {
    const heart = e.target.closest("[data-heart]"); if (heart) { e.stopPropagation(); return pick(heart.dataset.heart); }
    const dxBtn = e.target.closest("[data-dx]"); if (dxBtn) { e.stopPropagation(); return toggleDissect(dxBtn.dataset.dx); }
    const lbxBtn = e.target.closest("[data-lightbox]"); if (lbxBtn) { e.stopPropagation(); return openLightbox(lbxBtn.dataset.lightbox || state.sel); }
    const lm = e.target.closest("[data-libmode]"); if (lm) { buzz(); return setLibMode(lm.dataset.libmode); }
    const op = e.target.closest("[data-open]"); if (op) { e.stopPropagation(); buzz(); return openPage(op.dataset.open); }
    const bm = e.target.closest("[data-browse]"); if (bm) { buzz(); state.browse = bm.dataset.browse; state.open = null; renderBody(true); return saveHash(); }
    if (e.target.closest("[data-back]")) { buzz(); state.open = null; renderBody(true); return saveHash(); }
    const bp = e.target.closest("[data-bplay]"); if (bp) { buzz(); return playPage(null, bp.dataset.bplay === "shuffle"); }
    const lt = e.target.closest("[data-lane-t]"); if (lt) { buzz(); return toggleLane(lt.dataset.laneT); }
    const row = e.target.closest(".trk, .gcard");
    if (row && !MEDIA) { buzz(); return select(row.dataset.id, { fly: true, keepScroll: false, from: row.closest("[data-blist]") ? null : state.view, view: "track", tuned: !!row.closest(".tunes") }); }
    if (row && row.closest("[data-blist]")) { buzz(); return row.dataset.id === state.sel && state.plist?.id?.startsWith("page:") ? togglePlay() : playPage(row.dataset.id); }
    if (row) { buzz(); const id = row.dataset.id; return id === state.sel ? togglePlay() : select(id, { play: true, fly: true, keepScroll: true, from: state.view, tuned: !!row.closest(".tunes") }); }
    const sc = e.target.closest("[data-scope]"); if (sc) { e.stopPropagation(); buzz(); const n = A.graph.byId.get(sc.dataset.scope) ?? A.graph.root; A.focus(n.id); renderMetro(n); return showNode(n); }
    const h = e.target.closest("[data-focus]"); if (h) { buzz(); const n = A.graph.byId.get(h.dataset.focus); if (n) { A.focus(n.id); renderMetro(n); } return; }
    const desc = e.target.closest(".desc"); if (desc) return desc.classList.toggle("open");
    const more = e.target.closest("[data-more]"); if (more) { entrance.begin([], true); const rest = result.hits.filter((x) => grpOf(x.t) === more.dataset.more && !bestIds.has(x.t.id)).slice(result.ranked ? 40 : state.libMode === "grid" ? 48 : 30); more.outerHTML = state.libMode === "grid" && AD.thumbHTML ? `<div class="libgrid">${rest.map((x, i) => rowHTML(x.t, i)).join("")}</div>` : rest.map((x, i) => rowHTML(x.t, i)).join(""); return; }
    const mn = e.target.closest("[data-mine]"); if (mn) { buzz(); return importMenu(); }
    const mp = e.target.closest("[data-mpl]"); if (mp) { buzz(); return playMine(mp.dataset.mpl); }
    const goId = e.target.closest("[data-go]"); if (goId && byId.has(goId.dataset.go)) { buzz(); return select(goId.dataset.go, { fly: true, view: "track" }); }
    const ph = e.target.closest("[data-plheart]"); if (ph) { e.stopPropagation(); buzz(); const p = social.room.playlists.find((x) => x.id === ph.dataset.plheart); return p && social.likePlaylist(p.id, !p.liked); }
    const pp = e.target.closest("[data-plplay]"); if (pp) { buzz(); return playPlaylist(pp.dataset.plplay); }
    const px = e.target.closest("[data-plx]"); if (px) { buzz(); await social.unpublish(px.dataset.plx).catch(() => {}); return toast("List unpublished"); }
    const rb = e.target.closest("[data-radio]"); if (rb) return startRadio(rb.dataset.radio);
    const actEl = e.target.closest("[data-act]"), act = actEl?.dataset.act, t = state.sel && byId.get(state.sel);
    if (!act) return;
    if (act === "clear-dissect") return clearDissect();
    if (act === "clear-project") return setProject(null);
    if (act === "dissect" && (actEl.dataset.id || t)) return toggleDissect(actEl.dataset.id ?? t.id);
    if (AD.onAction && await AD.onAction(act, actEl, { item: t, dissect: [...state.dissect].map((id) => byId.get(id)).filter(Boolean), all, byId, graph: A.graph, copy, toast, select, setFacet, setLens, setLayout, setProject, toggleDissect, openLightbox })) return;
    if (!t) return;
    if (act === "pick") pick(t.id);
    if (act === "share") return shareLink();
    if (act === "reseed") { reseed(); return renderBody(true); }
    if (act === "untune") { buzz(); return untune(); }
    if (act === "similar") { if (scorers.length) return setView("similar"); like = t; q.value = ""; state.view = "library"; run({ fly: true }); }
  });
  function pick(id) {
    const on = !state.picks.has(id);
    haptic(on ? "keep" : "release");
    on ? state.picks.add(id) : state.picks.delete(id);
    store.set("picks", [...state.picks]);
    social.like(id, on);
    renderChips(); renderBody(false); renderPlayer(); saveHash(); A.kick();
  }

  // --- bring your own: paste names, a link or a CSV; matched or added as items on this device only -------------
  // adapter.importer = { title, hint, placeholder, cta, parse(text, all) -> { matched: [ids], added: [items] } }
  const mine = { ids: [], busy: false };
  const mineIds = () => all.filter((t) => t.src === "mine").map((t) => t.id);
  const IMP = AD.importer;
  function addMine(r, quiet = false) {
    const fresh = (r.added ?? []).filter((t) => !byId.has(t.id)).map((t) => prepHay({ ...t, src: "mine" }, hayFn));
    if (fresh.length) { all = [...all, ...fresh]; fresh.forEach((t) => byId.set(t.id, t)); for (const k in orgs) delete orgs[k]; measure(all, AD); org = orgFor(state.lens); lensFn = org.color ?? null; atlasIds = ""; }
    const have = new Set(mine.ids); for (const id of [...(r.matched ?? []), ...fresh.map((t) => t.id)]) if (!have.has(id)) { mine.ids.push(id); have.add(id); }
    store.set("mine", { items: all.filter((t) => t.src === "mine").map(({ hay, v, p, ...t }) => t), ids: mine.ids });
    if (fresh.length && modelReady()) embed(fresh.map((t) => t.text ?? t.name)).then((vs) => vs?.forEach((v, i) => (fresh[i].v = v))).catch(() => {});
    if (!quiet) toast(`${(r.matched ?? []).length} matched · ${fresh.length} added on this device`);
    run({ fly: !quiet, scroll: false });
    if (!quiet && mine.ids.length) A.setLit(mine.ids);
  }
  function importMenu() {
    if (!IMP) return;
    const m = sheetUI("imp", `<b>${esc(IMP.title)}</b><small>${esc(IMP.hint)}</small>
      <textarea rows="5" placeholder="${esc(IMP.placeholder ?? "")}" aria-label="${esc(IMP.title)}"></textarea><input type="file" accept="${esc(IMP.accept ?? ".csv,.txt")}" aria-label="Or pick a file" /><button class="pcta" data-go-imp>Import</button>`);
    const ta = m.querySelector("textarea"), fi = m.querySelector("input[type=file]"); setTimeout(() => ta.focus(), 50);
    fi.onchange = async () => { const f = fi.files[0]; if (f) ta.value = await f.text(); };
    m.querySelector("[data-go-imp]").onclick = () => { const v = ta.value.trim(); if (!v) return; m.close(); buzz(); try { addMine(IMP.parse(v, all)); } catch (e) { toast(e.message); } };
  }
  addEventListener("dragover", (e) => { if (IMP && [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === "file")) e.preventDefault(); }, appSig);
  addEventListener("drop", async (e) => { const f = IMP && [...(e.dataTransfer?.files ?? [])].find((x) => /\.(csv|txt)$/i.test(x.name) || x.type.startsWith("text/")); if (f) { e.preventDefault(); try { addMine(IMP.parse(await f.text(), all)); } catch (err) { toast(err.message); } } }, appSig);
  function forgetMine() { all = all.filter((t) => t.src !== "mine"); byId = new Map(all.map((t) => [t.id, t])); mine.ids = []; store.set("mine", null); for (const k in orgs) delete orgs[k]; org = orgFor(state.lens); atlasIds = ""; toast("Your list is gone from this device"); run({ fly: true }); }
  const mineHTML = () => {
    if (!IMP || cast.isTV) return "";
    const n = mine.ids.length;
    return `<section class="mine"><button class="pcta minecta" data-mine="menu"><i></i><span><b>${n ? `Your list · ${n}` : esc(IMP.cta ?? IMP.title)}</b><small>${esc(n ? "Add more, or play through them" : IMP.ctaSub ?? IMP.hint)}</small></span></button>
      ${n ? `<div class="mpls"><button data-mpl="all">Play your list<small>${n}</small></button><button data-mpl="forget">Forget it</button></div>` : ""}</section>`;
  };
  function playMine(id) {
    if (id === "forget") return forgetMine();
    const ids = mine.ids.filter((x) => byId.has(x)); if (!ids.length) return;
    state.plist = { id: "mine:all", name: "Your list", ids }; state.radio = null; state.queue = "playlist";
    toast("Playing your list"); select(ids[0], { play: true, fly: true, keepScroll: true }); renderBody(false);
  }

  // --- player ---------------------------------------------------------------------------------------
  // item.media = { audio (URL relative to the data), dur, beats: {at, acc}, env: "0-9 digits", fps, peaks: [0..1] }
  const mediaUrl = (t) => new URL(t.media.audio, new URL(base, document.baseURI)).href;
  const beatOf = new WeakMap();
  function beatAt(time, t) {
    const M = t?.media; if (!M) return null;
    let f = beatOf.get(t); if (!f) { f = M.beats?.at?.length > 1 ? beatTrack({ ...M.beats, env: M.env, fps: M.fps }) : (x) => grid(x, { bpm: AD.tempo?.(t) ?? 100 }); beatOf.set(t, f); }
    return f(time);
  }
  const warmEl = new Audio(); warmEl.muted = true; warmEl.preload = "auto";
  function warm(t) { if (!t?.media?.audio || t.id === state.sel) return; const u = mediaUrl(t); if (warmEl.src !== u) { warmEl.src = u; warmEl.load(); } }
  function select(id, { play = false, fly = false, keepScroll = false, from = null, view = null, tuned = false, deep = false } = {}) {
    const t = byId.get(id); if (!t) return;
    if (!tuned && tune && id !== state.sel) tune = null;
    const changed = state.sel !== id;
    state.sel = id; A.focusId = id;
    if (from === "library" || from === "similar") { state.queue = from; state.radio = null; state.plist = null; }
    else if (from === null && view) state.queue = "library";
    if (view) state.view = lastView = view;
    if (changed && state.queue !== "similar") reseed();
    if (changed) { if (t.media?.audio) { audio.src = mediaUrl(t); audio.load(); } else { audio.pause(); audio.removeAttribute("src"); audio.load(); } paintWave(t); }
    if (changed && state.recent[0] !== id) { state.recent = browse.remember(state.recent, id); store.set("recent", state.recent); }
    if (play && t.media?.audio) { landAt = performance.now(); audio.play().catch((e) => { if (e.name === "NotAllowedError") toast("Tap ▶ to play"); }); }
    if (changed) {
      nbrs = nbr(t, all, 8);
      const top = nbrs[0]?.score || 1;
      A.setLinks(nbrs.length ? id : null, nbrs.map((n) => ({ id: n.t.id, w: Math.max(0, (n.score / top - 0.6) / 0.4) })));
    }
    if (fly) focusSel();
    A.setPlaying(playState());
    syncCrossLinks(); renderMetro();
    renderViews(); if (tuned && tuning) { tunePaint = true; paintTune(); } else { const st = body.scrollTop; renderBody(false); if (keepScroll) body.scrollTop = st; else body.scrollTop = 0; }
    renderPlayer(); saveHash();
    // The item opens in the sheet (side panel on desktop), never a separate page: a dot, a row, a deep link alike.
    const snap = snapOnSelect({ wide: wide(), target: sh.target, view: state.view, briefing: !!AD.briefing, play, media: MEDIA }); if (snap) sheetTo(snap);
  }
  let landAt = 0;
  function togglePlay() { if (!state.sel) { const first = result.hits[0]?.t; return first && select(first.id, { play: true, fly: true }); } const cur = byId.get(state.sel); if (!cur?.media?.audio) return toast(AD.noMedia ?? "Nothing to play for this one"); if (audio.paused) { landAt = performance.now(); audio.play().catch(() => {}); } else audio.pause(); }
  const radioTrail = [];
  function step(d) {
    if (state.radio && d > 0) {
      const t = social.radioNext({ kind: state.radio, cur: byId.get(state.sel), all: search(all, { keep: keepFn() }).hits.map((h) => h.t), byId, playedIds, neighbours: nbr });
      if (t) { radioTrail.push(t.id); return select(t.id, { play: true, fly: true, keepScroll: true }); }
    }
    if (state.radio && d < 0 && radioTrail.length > 1) { radioTrail.pop(); return select(radioTrail[radioTrail.length - 1], { play: true, fly: true, keepScroll: true }); }
    if (state.plist) { const L = state.plist.ids, i = L.indexOf(state.sel); return select(L[(i + d + L.length) % L.length], { play: true, fly: true, keepScroll: true }); }
    const list = state.queue === "similar" && simSeed ? [simSeed, ...sim.map((n) => n.t.id)] : result.hits.map((h) => h.t.id), i = list.indexOf(state.sel);
    const n = list[(i + d + list.length) % list.length]; if (n) select(n, { play: true, fly: true, keepScroll: true });
  }
  function renderPlayer() {
    const t = state.sel && byId.get(state.sel), p = $("#player");
    const c = t ? tone(t) : "#5fd3dc"; if (c !== renderPlayer.c) { renderPlayer.c = c; p.style.setProperty("--c", c); $("#views").style.setProperty("--c", c); }
    const pt = $("#pt"), fresh = (t?.id ?? null) !== renderPlayer.id; renderPlayer.id = t?.id ?? null;
    if (fresh) nowPlaying(t);
    if (fresh && !reduced && !pt.classList.contains("sw-l") && !pt.classList.contains("sw-r")) { pt.classList.remove("in"); void pt.offsetWidth; pt.classList.add("in"); }
    pt.innerHTML = t ? `<b>${esc(t.name)}</b><small>${esc(AD.playerSub?.(t) ?? t.sub ?? "")}</small>` : state.mapFeel && lit ? `<b>${lit.toLocaleString()} ${esc(grp(state.mapFeel)?.name ?? "")}</b><small>${esc(AD.emptyTitle ?? "tap a dot")}</small>` : `<b>${esc(AD.emptyTitle ?? "Tap a dot")}</b><small>${esc(AD.tapHint ?? "to open it")}</small>`;
    $("#pm").innerHTML = t ? (AD.playerMeta?.(t) ?? []).filter(Boolean).map((x, i) => `<span${i === 0 ? ' class="f"' : ""}>${i === 0 ? "<i></i>" : ""}${esc(x)}</span>`).join("") + (t.media?.dur ? `<span>${mmss(t.media.dur)}</span>` : "") : `<span>${esc(AD.idleHint ?? "Drag the map to wander · tap a dot to inspect")}</span>`;
    const pp = $("#pp"), paused = audio.paused; if (pp) { pp.innerHTML = paused ? ICON.play : ICON.pause; pp.setAttribute("aria-label", paused ? "Play" : "Pause"); }
    $("#ph").classList.toggle("on", !!t && state.picks.has(t.id));
    const pdx = $("#pdx"); if (pdx) { pdx.classList.toggle("on", !!t && state.dissect.has(t.id)); pdx.disabled = !t; }
    const pfs = $("#pfs"); if (pfs) pfs.disabled = !t;
    const lk = t && social.room.likes[t.id]; $("#ph").dataset.n = lk ? social.compact(lk) : "";
    const pr = $("#pr"); if (pr) { pr.classList.toggle("on", !!state.radio); pr.title = state.radio ? "Radio on" : "Radio"; }
  }
  // Waveform peaks under the scrub bar: the selected item's audio at a glance.
  function paintWave(t) {
    const w = $("#wave"), P = t?.media?.peaks; if (!w) return;
    if (!P?.length) { w.innerHTML = ""; return; }
    const N = P.length; let d = ""; P.forEach((v, i) => { const x = (i * 160) / N, h = Math.max(0.6, v * 10); d += `M${x.toFixed(2)} ${(5 - h / 2).toFixed(2)}v${h.toFixed(2)}`; });
    w.setAttribute("viewBox", "0 0 160 10"); w.innerHTML = `<path d="${d}" stroke="currentColor" stroke-width="${(0.62 * 160 / N).toFixed(2)}" fill="none"/>`;
  }
  const bar = $("#bar"), thumb = $("#thumb"), tc = $("#tc"); let scrubK = null;
  const playState = () => { const t = state.sel && byId.get(state.sel); return t ? { id: t.id, paused: audio.paused || wait, loading: wait && !audio.paused, beat: () => beatAt(audio.currentTime, t), progress: () => (audio.duration ? audio.currentTime / audio.duration : 0) } : null; };
  let pulse = null;
  const restPulse = () => { if (pulse) for (const el of pulse.all) el.style.scale = ""; pulse?.eq[0]?.parentNode.classList.remove("live"); pulse = null; };
  function beatFrame() {
    const t = state.sel && byId.get(state.sel); if (!t || reduced) return;
    if (!pulse) {
      const G = grpOf(t), dots = [...document.querySelectorAll(`.grp[data-g="${CSS.escape(G)}"] h3 i, .chip[data-g="${CSS.escape(G)}"] i`)], eq = [...body.querySelectorAll(".trk.sel .eq i")];
      pulse = { pp: $("#pp") ?? document.createElement("i"), dot: $(".brand .dot"), dots, eq, all: [$("#pp"), $(".brand .dot"), ...dots, ...eq].filter(Boolean) };
      eq[0]?.parentNode.classList.add("live");
    }
    const b = beatAt(audio.currentTime, t); if (!b) return;
    const e = Math.exp(-b.ph * 5) * b.acc * (b.e ?? 1), off = Math.exp(-((b.ph + 0.5) % 1) * 7);
    pulse.pp.style.scale = (1 + 0.06 * e).toFixed(3);
    pulse.dot.style.scale = (1 + 0.4 * e).toFixed(3);
    for (const d of pulse.dots) d.style.scale = (1 + 0.7 * e).toFixed(3);
    const [k, h, a] = pulse.eq; if (a) { k.style.scale = `1 ${(0.2 + 0.8 * Math.exp(-b.ph * 5)).toFixed(3)}`; h.style.scale = `1 ${(0.2 + 0.55 * off).toFixed(3)}`; a.style.scale = `1 ${(0.2 + 0.8 * e).toFixed(3)}`; }
  }
  function tick() {
    if (!bar) return;
    const d = audio.duration, c = scrubK != null && d ? scrubK * d : audio.currentTime;
    const k = d ? c / d : 0; bar.style.transform = `scaleX(${k})`; thumb.style.transform = `translate3d(${(k * 100).toFixed(2)}%, 0, 0)`;
    const label = `${mmss(c)} / ${mmss(d)}`; if (label !== tc.textContent) tc.textContent = label;
    if (!audio.paused) { if (!wait) beatFrame(); requestAnimationFrame(tick); }
  }
  let wait = false;
  const syncPlay = () => { A.setPlaying(playState()); renderPlayer(); $("#pp")?.classList.toggle("wait", wait && !audio.paused); if (audio.paused || wait) restPulse(); const r = body.querySelector(".trk.sel"); if (r) { const on = !audio.paused && !wait; r.classList.toggle("playing", on); r.classList.toggle("wait", wait && !audio.paused); r.querySelector(".pl").innerHTML = on ? `<span class="eq"><i></i><i></i><i></i></span>` : wait && !audio.paused ? `<span class="ld"></span>` : ICON.play; } tick(); };
  const meter = social.streamMeter(social.streamed), metered = () => state.sel && meter.time(state.sel, audio.currentTime, audio.duration, !audio.paused);
  audio.addEventListener("timeupdate", metered); audio.addEventListener("pause", metered);
  audio.addEventListener("play", () => { if (state.sel) { playedIds.add(state.sel); meter.time(state.sel, audio.currentTime, audio.duration, true); } social.pulse(); });
  audio.addEventListener("pause", () => social.pulse());
  audio.addEventListener("play", syncPlay); audio.addEventListener("pause", syncPlay); audio.addEventListener("loadedmetadata", tick);
  audio.addEventListener("ended", () => { metered(); meter.reset(); partyEnded(() => step(1)); });
  for (const k of ["play", "pause", "seeked", "loadstart"]) audio.addEventListener(k, () => heard(k));
  let deadRun = 0;
  audio.addEventListener("error", () => {
    wait = false; landAt = 0; if (!audio.getAttribute("src") || !state.sel) return; haptic("error");
    if ((state.radio || state.plist) && ++deadRun <= 5) { toast("Skipped one that won't play here", 2500); return step(1); }
    toast("This one won't play here", 4000); syncPlay();
  });
  audio.addEventListener("playing", () => { deadRun = 0; });
  audio.addEventListener("play", () => { wait = audio.readyState < 3; if (wait) syncPlay(); });
  audio.addEventListener("waiting", () => { if (!audio.paused) { wait = true; syncPlay(); } });
  audio.addEventListener("playing", () => { wait = false; if (landAt) { haptic("land"); landAt = 0; } syncPlay(); });
  audio.addEventListener("pause", () => { wait = false; landAt = 0; });
  const onTap = (s, f) => { const el = $(s); if (el) el.onclick = (e) => { e.stopPropagation(); f(e); }; };
  onTap("#pp", () => { if (!audio.paused) haptic("touch"); togglePlay(); });
  onTap("#pn", () => step(1));
  onTap("#pv", () => step(-1));
  $("#ph").onclick = (e) => { e.stopPropagation(); if (state.sel) pick(state.sel); };
  $("#pdx") && ($("#pdx").onclick = (e) => { e.stopPropagation(); if (state.sel) toggleDissect(state.sel); });
  $("#pfs") && ($("#pfs").onclick = (e) => { e.stopPropagation(); if (state.sel) openLightbox(state.sel); });
  $("#ps").onclick = (e) => { e.stopPropagation(); shareLink(); };
  onTap("#pr", () => startRadio(state.radio ?? "ear"));
  onTap("#pc", () => { buzz(); castMenu(); });
  $("#live").onclick = () => { buzz(); setView("community"); };
  { const mb = $("#motion"), on = store.get("motion", true) !== false;
    const set = (v) => { A.setMotion(v); mb.setAttribute("aria-pressed", String(v)); store.set("motion", !!v); };
    set(on); mb.hidden = reduced || CMD_MENU;
    mb.onclick = () => { const v = !A.motion; set(v); haptic("select"); toast(v ? "Motion on · labels hide while the map moves" : "Motion off · labels stay"); }; }
  body.addEventListener("submit", async (e) => {
    if (e.target.id !== "pub") return; e.preventDefault();
    const name = $("#pubname").value.trim(); if (!name || !state.picks.size) return toast("Name it first");
    try { const id = await social.publish(name, [...state.picks]); buzz(); toast(`Published “${name}”`); state.plist = null; renderBody(false); history.replaceState(null, "", location.pathname + location.search + "#pl=" + id); } catch (err) { toast(err.message === "limit" ? "20 lists per person" : "Couldn't publish right now"); }
  });
  { // scrub: the thumb items the finger every move with beat/bar/notch detents; the media seeks once, on release
    const sc = $(".scrub") ?? document.createElement("div"); let on = false, lastBucket = -1, lastX = 0, lastAt = 0;
    if (!sc.isConnected) sc.innerHTML = `<div class="track"></div>`;
    const tr = sc.querySelector(".track"), at = (e) => {
      const r = tr.getBoundingClientRect();
      const k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      scrubK = k;
      const now = performance.now(), vel = lastAt ? Math.min(1, Math.abs(e.clientX - lastX) / Math.max(16, now - lastAt) / 1.4) : 0;
      lastX = e.clientX; lastAt = now;
      const bucket = Math.round(k * 20);
      if (bucket !== lastBucket) {
        lastBucket = bucket;
        haptic(bucket % 5 === 0 ? "detent" : "micro", { velocity: vel, pitch: 0.8 + k * 0.45 });
      }
      tick();
    };
    sc.addEventListener("pointerdown", (e) => { e.stopPropagation(); on = true; lastBucket = -1; lastX = e.clientX; lastAt = performance.now(); try { sc.setPointerCapture(e.pointerId); } catch {} sc.classList.add("on"); haptic("touch"); at(e); });
    sc.addEventListener("pointermove", (e) => on && at(e));
    const off = (e) => { if (on && e.type === "pointerup" && audio.duration) { audio.currentTime = scrubK * audio.duration; haptic("land"); } on = false; scrubK = null; lastBucket = -1; sc.classList.remove("on"); tick(); };
    sc.addEventListener("pointerup", off); sc.addEventListener("pointercancel", off);
  }
  addEventListener("keydown", (e) => {
    if (e.target === q || e.target.closest?.("textarea, input, select")) return;
    if (sm.open) {
      if (e.key === "Escape") { e.preventDefault(); if (sm.panel !== "root") setMenuPanel("root"); else closeSort(true); return; }
      if (e.key === "ArrowLeft" && sm.panel !== "root") { e.preventDefault(); setMenuPanel("root"); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const pane = sortMenu.querySelector(sm.panel === "root" ? ".sm-root" : ".sm-sub") ?? sortMenu;
        const btns = [...pane.querySelectorAll("button:not([disabled])")];
        if (btns.length) {
          e.preventDefault();
          const i = btns.indexOf(document.activeElement);
          const next = e.key === "ArrowDown" ? (i < 0 ? 0 : (i + 1) % btns.length) : (i < 0 ? btns.length - 1 : (i - 1 + btns.length) % btns.length);
          btns[next]?.focus();
          return;
        }
      }
    }
    if (e.key === "/") { e.preventDefault(); q.focus(); }
    if (e.key === " " && MEDIA) { e.preventDefault(); togglePlay(); }
    if (e.key === "t" && AD.themes !== false && AD.themes != null) setTheme(state.theme === "dark" ? "light" : "dark");
    if (e.key === "1" && LAYOUTS.includes("radial")) setLayout("radial");
    if (e.key === "2" && LAYOUTS.includes("tree")) setLayout("tree");
    if (e.key === "3" && LAYOUTS.includes("wall")) setLayout("wall");
    if (e.key === "d" && AD.dissect && state.sel) toggleDissect(state.sel);
    if (e.key === "f" && AD.lightbox && state.sel) openLightbox(state.sel);
    if (e.key === "ArrowDown" || e.key === "j") step(1);
    if (e.key === "ArrowUp" || e.key === "k") step(-1);
    if (e.key === "ArrowRight" && audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
    if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 5);
    if (e.key === "Escape") { A.fitAll(650); showNode(null); renderMetro(A.graph.root); }
  }, appSig);

  // --- url state, pretty links & sharing ---------------------------------------------------------------
  const pretty = !!document.querySelector("base[href='/']") && !!AD.pretty; // served at a root that rewrites /<noun>/<slug>
  let slugs = { bySlug: new Map(), byId: new Map() };
  const prettyOn = () => pretty && !share?.base;
  const hashOpts = { defaultLens: "path", defaultView: HOME, defaultBrowse: "groups", defaultLayout: DEF_LAYOUT };
  const hashOf = () => encodeHash({ ...state, picks: state.picksOnly || sharedPicks ? state.picks : new Set(), plist: state.plist }, { ...hashOpts, selInPath: prettyOn() && !!slugs.byId.get(state.sel) });
  let hashT = 0, sharedPicks = false;
  function saveHash() { clearTimeout(hashT); hashT = setTimeout(() => { const h = hashOf(); history.replaceState(null, "", urlPath() + location.search + (h ? "#" + h : "")); }, 250); }
  function urlPath() {
    if (!prettyOn()) return location.pathname;
    if (party.on) return "/room/" + party.room;
    const s = state.sel && slugs.byId.get(state.sel); return s ? `/${AD.pretty}/${s}` : "/";
  }
  const appLink = () => (prettyOn() ? location.origin + "/" : share?.base ?? location.origin + location.pathname);
  const itemLink = (t) => (prettyOn() ? `${location.origin}/${AD.pretty}/${slugs.byId.get(t.id)}` : appLink() + "#t=" + encodeURIComponent(t.id));
  // In-app href for another item (briefing links): /<noun>/<slug> on a pretty host, else the #t= hash (hashchange opens it).
  const itemHref = (id) => { const t = byId.get(id); if (!t) return null; const sl = prettyOn() && slugs.byId.get(id); return sl ? `/${AD.pretty}/${sl}` : "#t=" + encodeURIComponent(id); };
  const picksLink = () => appLink() + "#p=" + [...state.picks].map(encodeURIComponent).join(",");
  const roomLink = (code) => (prettyOn() ? `${location.origin}/room/${code}` : appLink() + "#room=" + code);
  const hashSpec = () => ({ lenses: LENSES.map((L) => L.id), views: VIEWS, browse: MODES.map(([id]) => id), layouts: LAYOUTS, item: (id) => byId.has(id), pin: (id) => (AD.pins ?? []).some((P) => P.id === id), facet: (id) => FACETS.some((f) => f.id === id), project: (id) => projectList().some((p) => p.id === id) });
  function readHash() {
    const raw = location.hash;
    // Backwards compatibility with legacy #project:<id> and #<technique-id> hashes
    const pm = /^#project:([^&]+)$/.exec(raw);
    if (pm) { const pid = decodeURIComponent(pm[1]); if (projectList().some((p) => p.id === pid)) state.project = pid; }
    const h = decodeHash(raw, hashSpec());
    q.value = h.q; state.gs = h.gs; state.pins = h.pins;
    if (h.lens) state.lens = h.lens; if (h.view) state.view = h.view; if (h.browse) state.browse = h.browse; if (h.open) state.open = h.open;
    if (h.layout) state.layout = h.layout; if (h.facet) state.facet = h.facet; if (h.project) state.project = h.project;
    if (h.libMode) state.libMode = h.libMode;
    if (h.dissect?.length) state.dissect = new Set(h.dissect);
    if (h.picks.length) { h.picks.forEach((id) => state.picks.add(id)); state.picksOnly = true; sharedPicks = true; toast(`${h.picks.length} shared ${noun(h.picks.length)} · showing them; tap ${PICKS.label} for everything`); }
    pendingPlist = h.plist; pendingRoom = h.room;
    const p = readPath(location.pathname, AD.pretty ?? "item");
    if (p?.kind === "room") pendingRoom = p.k;
    if (p?.kind === "playlist") pendingPlist = p.k;
    if (p?.kind === "item") return slugs.bySlug.get(p.k)?.id ?? h.sel;
    return h.sel;
  }
  let pendingPlist = null, pendingRoom = null;
  // A followed in-app link (#t=<id>, e.g. a briefing's link(id)) opens that item; replaceState never fires this.
  addEventListener("hashchange", () => { const id = decodeHash(location.hash, hashSpec()).sel; if (id && id !== state.sel && byId.has(id)) select(id, { fly: true, view: "track", deep: true }); }, appSig);
  const qr = (text) => renderSVG(text, { border: 2, pixelSize: 8, whiteColor: "#ece8df", blackColor: "#0d1112" });
  const bare = (u) => u.replace(/^https?:\/\//, "");
  function shareLink() {
    const t = state.sel && byId.get(state.sel), url = t ? itemLink(t) : appLink(), title = t ? `${t.name} · ${AD.title}` : AD.title;
    buzz();
    const m = sheetUI("share", `
      <div class="shq" aria-label="QR code for the link">${qr(url)}</div>
      <div class="shn"><b>${esc(t ? t.name : AD.title)}</b><small>${esc(t ? t.sub ?? "" : `${all.length.toLocaleString()} ${NOUN[1]}`)}</small></div>
      <button class="shu" data-a="copy" title="Copy link">${esc(bare(url))}</button>
      <div class="sha"><button data-a="copy">Copy link</button>${navigator.share ? `<button data-a="send">Share…</button>` : ""}${state.picks.size ? `<button data-a="picks">Share your ${state.picks.size} ♥</button>` : ""}</div>
      ${online() ? `<button class="pcta" data-a="party"><i></i><span><b>${party.on ? `Room ${party.room.toUpperCase()} · invite` : "Listen together"}</b><small>${party.on ? `${party.peers} in sync` : "Every phone in the room plays this in sync"}</small></span></button>` : ""}`);
    m.onclick = async (e) => {
      const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return; buzz();
      if (a === "copy") { await copy(url); toast(t ? `Link to “${t.name}” copied` : "Link copied"); m.close(); }
      if (a === "send") { m.close(); sendLink(url, title, "Link"); }
      if (a === "picks") { const u = picksLink(); m.querySelector(".shq").innerHTML = qr(u); m.querySelector(".shu").textContent = bare(u); await copy(u); toast(`Link to your ${state.picks.size} ♥ copied`); }
      if (a === "party") { if (!party.on) await startParty(roomId()); roomSheet(); }
    };
  }
  const partyHooks = { sid: social.sid, audio, current: () => state.sel, apply: (st) => { if (byId.has(st.t)) select(st.t, { play: st.playing, fly: true, keepScroll: true }); }, onChange: () => renderParty(), blocked: () => toast("Tap ▶ to hear the room", 4000) };
  async function startParty(code) { try { await joinParty(code, partyHooks); haptic("keep"); saveHash(); renderParty(); } catch { toast("Couldn't reach the room right now"); } }
  function renderParty() {
    let b = $("#party");
    if (!b) { b = document.createElement("button"); b.id = "party"; b.className = "live party"; b.setAttribute("aria-label", "Listen together room"); $(".row1").insertBefore(b, $("#live")); b.onclick = () => { buzz(); roomSheet(); }; }
    b.hidden = !party.on;
    if (party.on) b.innerHTML = `<i></i><b>${party.room.toUpperCase()}</b><span class="sep"></span>${party.peers}`;
    const rs = document.querySelector(".shm.room .shs"); if (rs) rs.textContent = roomStatus();
  }
  const roomStatus = () => { const d = drift(); return `${party.peers} in the room${d != null && !audio.paused ? ` · this one within ${d} ms` : ""}`; };
  function roomSheet() {
    if (!party.on) return;
    const url = roomLink(party.room), code = party.room.toUpperCase();
    const m = sheetUI("room", `<div class="sht">Listen together</div><div class="shq" aria-label="QR code to join">${qr(url)}</div><div class="rcode">${code.slice(0, 3)}<span>${code.slice(3)}</span></div><p class="shs">${roomStatus()}</p>
      <label class="nudge"><span>Speaker delay</span><input type="range" min="-300" max="300" step="10" value="${party.nudge}" /><output>${party.nudge > 0 ? "+" : ""}${party.nudge} ms</output></label>
      <div class="sha"><button data-a="copy">Copy invite</button>${navigator.share ? `<button data-a="send">Share…</button>` : ""}<button data-a="leave" class="ghost">Leave</button></div>`);
    const r = m.querySelector("input"), o = m.querySelector("output");
    r.oninput = () => { const v = +r.value; o.textContent = `${v > 0 ? "+" : ""}${v} ms`; setNudge(v); };
    const live = setInterval(() => { if (!m.isConnected) return clearInterval(live); renderParty(); }, 1000);
    m.onclick = async (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return; buzz();
      if (a === "copy") { await copy(url); toast(`Invite to room ${code} copied`); }
      if (a === "send") sendLink(url, `Listen together · ${AD.title} room ${code}`, "Invite");
      if (a === "leave") { leaveParty(); m.close(); saveHash(); toast("Left the room"); } };
  }
  function joinPrompt(code) {
    const m = sheetUI("join", `<div class="sht">Listen together</div><div class="rcode">${code.slice(0, 3).toUpperCase()}<span>${code.slice(3).toUpperCase()}</span></div><p class="shs">Join and this device plays the same thing in sync.</p><div class="sha"><button data-a="join" class="go">Join the room</button><button data-a="no" class="ghost">Not now</button></div>`);
    m.onclick = async (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return; buzz(); m.close(); if (a === "join") await startParty(code); else saveHash(); };
  }
  // --- casting (cast.js; needs the relay) ----------------------------------------------------------------
  const castNote = () => ({ ready: "Picks a Cast screen", none: "Cast isn't available in this browser" })[cast.castSDKState()] ?? (window.chrome ? "Loading Cast…" : "Needs Chrome");
  function castMenu() {
    if (!online()) return toast("Casting needs the shared relay, which isn't deployed for this site");
    if (cast.send.on) { cast.stop(); return toast("Stopped casting"); }
    const m = document.createElement("div"); m.className = "castmenu";
    m.innerHTML = `<div class="cm"><b>Play on a TV</b><button data-c="google" ${cast.castSDKReady() ? "" : "disabled"}><i>⌁</i><span>Chromecast · Google TV<small>${castNote()}</small></span></button></div>`;
    document.body.append(m); requestAnimationFrame(() => m.classList.add("on"));
    const close = () => { m.classList.remove("on"); setTimeout(() => m.remove(), 250); };
    m.onclick = (e) => { const b = e.target.closest("button"); if (!b && e.target !== m) return; close(); if (!b) return; buzz(); if (b.dataset.c === "google") cast.castGoogle(); };
  }
  function nowPlaying(t) {
    if (!t || !window.MediaMetadata || !navigator.mediaSession) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.name, artist: t.sub ?? "", album: AD.title, artwork: AD.icon ? [{ src: new URL(AD.icon, document.baseURI).href, sizes: "512x512", type: "image/png" }] : [] });
  }
  if ("mediaSession" in navigator) { const ms = navigator.mediaSession, on = (a, f) => { try { ms.setActionHandler(a, f); } catch {} }; on("play", () => audio.play().catch(() => {})); on("pause", () => audio.pause()); on("nexttrack", () => step(1)); on("previoustrack", () => step(-1)); }
  function tvApply(cmd, cage) {
    audio.muted = !!cmd.mute;
    if (cmd.t && cmd.t !== state.sel && byId.has(cmd.t)) select(cmd.t, { fly: true, view: "track" });
    const pos = (cmd.pos ?? 0) + (cmd.playing ? cage / 1000 : 0), go = () => { if (isFinite(pos) && Math.abs(audio.currentTime - pos) > 1.5) audio.currentTime = pos; };
    if (audio.readyState >= 1) go(); else audio.addEventListener("loadedmetadata", go, { once: true });
    if (cmd.playing) audio.play().catch(() => {}); else audio.pause();
  }
  if (cast.isTV) document.documentElement.classList.add("tv", "tv-" + cast.tvKind);
  // ?film=1: a capture run. Looping decorations pause and __atlasWaitSettled() tells the recorder when a frame is final.
  if (filmMode(location.search)) document.documentElement.classList.add("film");
  const filmProbe = () => {
    const f = A.film, anims = document.getAnimations?.() ?? [];
    const running = anims.filter((a) => a.playState === "running"), loops = running.filter((a) => a.effect?.getComputedTiming?.().endTime === Infinity).length;
    const cssAnimations = running.length - loops;
    return { ...f, animating: f.animating || !!sh.raf || cssAnimations > 0, sheet: !!sh.raf, cssAnimations, loops };
  };
  function waitSettled({ timeout = 6000, quiet = 2 } = {}) {
    return new Promise((done) => {
      const t0 = performance.now(); let q = 0;
      const tick = () => {
        const s = filmProbe(); q = filmSettled(s) ? q + 1 : 0;
        if (q >= quiet) return done(s);
        if (performance.now() - t0 > timeout) return done({ ...s, timedOut: true });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  // --- boot ---------------------------------------------------------------------------------------
  observeRO(() => { measureGeo(); if (!wide() && !sh.drag) sheetTo(sh.target); atlasRefit(); }, $(".top"), $(".dock"), rail);
  observeRO(() => fitSubs(), body);
  observeRO(() => { measureGeo(); if (!wide() && !sh.drag && !sh.raf) sh.raf = requestAnimationFrame(sheetStep); }, $("#player"));
  addEventListener("resize", () => { measureGeo(); if (!wide()) { sh.y = snaps()[sh.target]; setSheetY(sh.y); } else { sheet.style.transform = rail.style.transform = ""; } atlasRefit(); }, appSig);
  if (!cast.isTV && matchMedia("(pointer: coarse)").matches && !matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches && document.documentElement.requestFullscreen && AD.fullscreenHint !== false) {
    const off = () => store.get("fs", "") === "no", FSH_MS = 3500;
    const fsHint = (delay, armNow) => {
      if (off() || document.fullscreenElement || $(".fsh")) return;
      const hint = document.createElement("div"); hint.className = "fsh";
      hint.innerHTML = `<span>Tap anywhere to go fullscreen</span><button type="button">Never mind</button>`; document.body.append(hint);
      const done = () => { removeEventListener("click", go, true); removeEventListener("pointerup", go, true); hint.classList.remove("on"); setTimeout(() => hint.remove(), 400); };
      const go = (e) => { if (hint.contains(e.target)) return; done(); if (!document.fullscreenElement) document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {}); };
      hint.querySelector("button").onclick = (e) => { e.stopPropagation(); buzz(); store.set("fs", "no"); done(); };
      setTimeout(() => {
        if (!hint.isConnected) return; const a = $(".top").getBoundingClientRect().bottom, z = rail.getBoundingClientRect().top;
        hint.style.top = `${Math.round((a + z) / 2 - hint.offsetHeight / 2)}px`; hint.classList.add("on"); if (!armNow) arm();
        setTimeout(() => { hint.classList.remove("on"); setTimeout(() => hint.remove(), 400); }, FSH_MS);
      }, delay);
      const arm = () => { addEventListener("click", go, true); addEventListener("pointerup", go, true); };
      if (armNow) arm();
    };
    fsHint(700, true);
  }

  measureGeo(); sheetPointer();
  setTheme(state.theme);
  sh.y = innerHeight; sheetTo("peek");
  const cat = typeof AD.data === "function"
    ? await AD.data({ base, root })
    : await fetch(new URL(AD.data ?? "data/atlas.json", new URL(base, document.baseURI)).href).then((r) => { if (!r.ok) throw new Error(`${AD.data} ${r.status}`); return r.json(); }).catch((e) => { body.innerHTML = `<div class="empty">Could not load the data (${esc(e.message)}).</div>`; throw e; });
  if (cat.projects) projects = cat.projects;
  const ierr = validateItems(cat.items, AD); if (ierr.length) console.warn("atlas items:", ierr.slice(0, 10));
  const vecBuf = AD.vectors ? await fetch(new URL(AD.vectors, new URL(base, document.baseURI)).href).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null) : null;
  const dim = cat.dim ?? DIM;
  share = await fetch(new URL("share.json", new URL(base, document.baseURI)).href).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  all = cat.items.map((t) => prepHay(t, hayFn));
  // Vectors for every item (a static build) or for the leading ones only (a host that merges live records after the
  // embedded ones); items without one are embedded in the browser once the model loads (adapter.embedMissing !== false).
  hasVectors = attachVectors(all, vecBuf, dim) > 0;
  if (!hasVectors && AD.embedMissing === false && ai) ai.hidden = true;
  const kept = store.get("mine", null); if (kept?.items?.length) for (const t of kept.items) all.push(prepHay({ ...t, src: "mine" }, hayFn)); mine.ids = (kept?.ids ?? []).filter(Boolean);
  byId = new Map(all.map((t) => [t.id, t])); mine.ids = mine.ids.filter((id) => byId.has(id)); slugs = slugIndex(all.filter((t) => t.src !== "mine"), AD.slug);
  measure(all, AD); // percentiles for every lens key and meter (t.p)
  $("#count").textContent = all.length.toLocaleString();
  await document.fonts?.ready;
  org = orgFor("path");
  A.setTracks(all, org); A.fitAll(1);
  const t0 = readHash(), v0 = state.view;
  if (state.layout !== A.layoutMode) setLayout(state.layout, false);
  if (state.facet) setFacet(state.facet, false);
  setLens(state.lens, false);
  await run({ fly: !!(state.q || keepFn() || state.picksOnly) });
  if (t0 && byId.has(t0)) select(t0, { fly: true, view: v0 === HOME || v0 === "library" ? "track" : v0, deep: true }); else renderViews();
  syncCrossLinks(); renderMetro();
  if (state.q) warmModel(); else if (!cast.isTV && !matchMedia("(pointer: coarse)").matches && hasVectors) setTimeout(warmModel, 2500);
  renderPlayer();
  if (online()) {
    if (cast.isTV) cast.receive({ sid: social.sid, audio, current: () => state.sel, apply: tvApply, next: () => step(1), onStatus: () => {} });
    else cast.attach({ sid: social.sid, audio, mute: (k, on) => { audio.muted = on; }, current: () => state.sel, follow: () => {}, toast, haptic, onChange: () => $("#pc")?.classList.toggle("on", cast.send.on) });
    if (!cast.isTV && pendingRoom && /^[a-z0-9]{6}$/i.test(pendingRoom)) joinPrompt(pendingRoom.toLowerCase());
    social.join(() => ({ track: state.sel, playing: !audio.paused })).then(async () => { const back = await social.syncLikes(new Set(store.get("picks", []))); if (back.length) { back.forEach((id) => state.picks.add(id)); store.set("picks", [...state.picks]); renderChips(); } renderBody(false); });
  }
  function destroy() {
    appAC.abort();
    for (const ro of appROs) ro.disconnect();
    appROs.length = 0;
    clearTimeout(hashT);
    clearTimeout(tuneT);
    if (sh.raf) { cancelAnimationFrame(sh.raf); sh.raf = 0; }
    try { audio.pause(); } catch {}
    A.destroy();
    if (window.__atlas === api) { delete window.__atlas; delete window.__atlasFilm; delete window.__atlasWaitSettled; }
  }
  const api = { A, state, adapter: AD, get all() { return all; }, get result() { return result; }, audio, select, run, setView, setLens, setLayout, setTheme, setFacet, setProject, toggleDissect, clearDissect, openLightbox, setLibMode, openSort, closeSort, setMenuPanel, sheetTo, modelReady, addMine, startRadio, toggleLane, destroy };
  window.__atlas = api;
  Object.defineProperty(window, "__atlasFilm", { configurable: true, get: filmProbe });
  window.__atlasWaitSettled = waitSettled;
  return api;
}
