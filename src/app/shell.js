// The page shell: the canvas, header, sort + filter rail, the sheet (search dock, player, paired tabs, body) and
// toast, with the adapter's words. Markup and ids follow Sound Atlas exactly so style.css applies unchanged.
import { esc } from "../ui/dom.js";

// The sheet's tabs, in order. adapter.tabs picks and orders them; views not listed still open from links (e.g.
// "More like this" opens similar). portfolio and ask exist only when the adapter declares them.
export const ALL_VIEWS = ["track", "similar", "library", "dissect", "portfolio", "ask", "community"];
export function tabsOf(A) {
  const ok = (v) => ALL_VIEWS.includes(v) && (v !== "portfolio" || !!A.portfolio) && (v !== "ask" || !!A.ask?.global) && (v !== "dissect" || !!A.dissect);
  return (A.tabs ?? ["track", "similar", "library", ...(A.dissect ? ["dissect"] : []), ...(A.portfolio ? ["portfolio"] : []), ...(A.ask?.global ? ["ask"] : []), "community"]).filter(ok);
}

const LAYOUT_LABELS = { radial: "Radial", tree: "Tree", wall: "Wall" };

export function shellHTML(A) {
  const V = { track: "Track", similar: "Similar", library: "Library", dissect: "Dissect", portfolio: "Portfolio", ask: "Ask", community: "Community", ...(A.views ?? {}) };
  const TABS = tabsOf(A);
  const noun = A.noun?.[0] ?? "item", media = A.media !== false; // media: false -> no transport at all
  const cmdMenu = !!A.commandMenu;
  const layouts = !cmdMenu && Array.isArray(A.layouts) && A.layouts.length > 1 ? A.layouts : null;
  const defLayout = A.defaultLayout ?? A.layouts?.[0] ?? "radial";
  const hasFacets = !cmdMenu && Array.isArray(A.facets) && A.facets.length > 0;
  const hasDissect = !!A.dissect;
  const hasLightbox = !!A.lightbox;
  const hasTheme = !cmdMenu && A.themes !== false && A.themes != null;
  return `<canvas id="atlas" aria-label="${esc(A.ariaMap ?? `${A.title}: every ${noun} filed by ${A.levels.slice(0, 3).join(", ").toLowerCase()}`)}"></canvas>
<header class="top${cmdMenu ? " calm" : ""}">
  <div class="row1">
    <a class="brand" href="./"><span class="dot"></span><b>${esc(A.title)}</b><small id="count"></small></a>
    ${layouts ? `<div id="modes" class="modes" role="group" aria-label="Canvas layout">${layouts.map((m) => `<button type="button" data-layout="${esc(m)}" class="${m === defLayout ? "on" : ""}" aria-pressed="${m === defLayout}">${esc(LAYOUT_LABELS[m] ?? m)}</button>`).join("")}</div>` : ""}
    <button id="live" class="live" hidden aria-label="Community: who is here"></button>
    ${hasTheme ? `<button id="theme" class="theme-btn" type="button" aria-label="Toggle dark and light theme" title="Toggle theme (t)">◐</button>` : ""}
    <button id="motion" class="motion" ${cmdMenu ? "hidden" : ""} aria-pressed="true" aria-label="${esc(A.motionLabel ?? "Map moves with what plays")}"><svg viewBox="0 0 20 20"><path d="M2 10c2-5 4-5 6 0s4 5 6 0 3-4 4-2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Motion</span></button>
  </div>
</header>
${A.metroCard ? `<aside id="metro" class="metro" aria-label="Focused taxonomy path" hidden></aside>` : ""}
<div id="rail" class="rail${cmdMenu ? " cmdrail" : ""}">
  <div class="railrow">
    <button id="sortbtn" class="sortbtn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(cmdMenu ? "Organize, view, and filter" : "Sort the atlas by")}"><span class="sk">${esc(cmdMenu ? (A.menuPillLabel ?? "Atlas") : "Sort")}</span><b id="sortname"></b><i id="sortdot" class="sdot" hidden></i><svg viewBox="0 0 10 10"><path d="M2 6.5 5 3.5l3 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    ${hasFacets ? `<button id="facetbtn" class="facetbtn" type="button" aria-haspopup="menu" aria-label="Filter"><b id="facetname">${esc(A.facetLabel ?? "Filter")}</b><svg viewBox="0 0 10 10"><path d="M2 3.5 5 6.5l3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>` : ""}
    <div class="filt"><nav id="chips" class="chips" aria-label="Filter"></nav></div>
    <nav id="pins" class="chips pins" aria-label="Active filters"></nav>
  </div>
  <div id="sortmenu" class="sortmenu" role="menu" hidden></div>
  ${hasFacets ? `<div id="facetmenu" class="facetmenu" role="menu" hidden></div>` : ""}
</div>
<section id="sheet" class="sheet">
  <div class="grab" role="button" aria-label="Drag to resize the panel; tap to expand"><i></i></div>
  <div class="dock">
    <div class="search">
      <svg viewBox="0 0 20 20" class="mag"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M13 13l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      <input id="q" type="search" placeholder="${esc(A.searchPlaceholder ?? "Search…")}" autocomplete="off" enterkeyhint="search" spellcheck="false" />
      <span id="ai" class="ai" data-state="idle" title="Semantic search loads when you search">AI</span>
      <button id="clear" aria-label="Clear">×</button>
    </div>
  </div>
  <div id="player" class="player${media ? "" : " nomedia"}${hasDissect ? " hasdx" : ""}">
    ${media ? `<button id="pv" class="ib sm" aria-label="Previous"><svg viewBox="0 0 20 20"><path d="M14 5v10l-7-5zM5 5h2v10H5z" fill="currentColor"/></svg></button>
    <button id="pp" class="ib pp" aria-label="Play"></button>
    <button id="pn" class="ib sm" aria-label="Next"><svg viewBox="0 0 20 20"><path d="M6 5v10l7-5zM13 5h2v10h-2z" fill="currentColor"/></svg></button>` : ""}
    <div id="pt" class="pt"></div>
    ${hasDissect ? `<button id="pdx" class="ib sm dxbtn" aria-label="Add to dissect comparison" title="Toggle dissect (d)"><svg viewBox="0 0 20 20"><rect x="3" y="4" width="6" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="11" y="4" width="6" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>` : ""}
    ${hasLightbox && !media ? `<button id="pfs" class="ib sm" aria-label="Open full screen viewer" title="Full screen (f)"><svg viewBox="0 0 20 20"><path d="M3 8V3h5M17 8V3h-5M3 12v5h5M17 12v5h-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ""}
    <button id="ph" class="ib sm heart" aria-label="Pick"><svg viewBox="0 0 20 20"><path d="M10 16.5s-6-3.7-6-8.2A3.3 3.3 0 0 1 10 6a3.3 3.3 0 0 1 6 2.3c0 4.5-6 8.2-6 8.2z" fill="currentColor"/></svg></button>
    ${media ? `<button id="pr" class="ib sm radio" aria-label="Radio"><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="1.8" fill="currentColor"/><path d="M6.5 6.5a5 5 0 0 0 0 7M13.5 6.5a5 5 0 0 1 0 7M4 4a8.5 8.5 0 0 0 0 12M16 4a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    <button id="pc" class="ib sm castb" aria-label="Play on a TV" title="Play on a TV"><svg viewBox="0 0 20 20"><path d="M2.5 13.5V5.2c0-.7.5-1.2 1.2-1.2h12.6c.7 0 1.2.5 1.2 1.2v9.6c0 .7-.5 1.2-1.2 1.2H11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M2.5 16h.01M2.5 13a3 3 0 0 1 3 3M2.5 10a6 6 0 0 1 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>` : ""}
    <button id="ps" class="ib sm" aria-label="Share"><svg viewBox="0 0 20 20"><path d="M10 3v10M6 7l4-4 4 4M4 12v4h12v-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div id="pm" class="pm"></div>
    ${media ? `<div class="scrub"><div class="track"><svg id="wave" class="wave" viewBox="0 0 160 10" preserveAspectRatio="none" aria-hidden="true"></svg><div id="bar" class="bar"></div><span id="thumb" class="thumbw"><i class="thumb"></i></span></div><span id="tc" class="tc">0:00 / –:––</span></div>` : ""}
  </div>
  <nav id="views" class="views" role="tablist" aria-label="Sheet view" style="--n:${TABS.length}">
    ${TABS.map((v) => `<button data-view="${v}" role="tab">${esc(V[v])}${v === "library" ? `<small id="vn"></small>` : v === "portfolio" ? `<small id="pfn"></small>` : v === "dissect" ? `<small id="dxn"></small>` : ""}</button>`).join("")}<i class="vk"></i>
  </nav>
  <div id="body" class="body"></div>
</section>
${hasLightbox ? `<div id="lbx" class="lbx" role="dialog" aria-modal="true" aria-label="Visual viewer" hidden></div>` : ""}
<div id="toast" class="toast" role="status"></div>
<audio id="audio" preload="none"></audio>`;
}
