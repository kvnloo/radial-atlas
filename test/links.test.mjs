// Links with kinds (src/ui/briefing.js) and the selection -> sheet rule (src/core/sheet.js).
import test from "node:test";
import assert from "node:assert/strict";
import { sectionHTML, linkGroups, hostOf } from "../src/ui/briefing.js";
import { snapOnSelect, inAppSlug } from "../src/core/sheet.js";

const S = (links, x = {}) => ({ type: "links", title: "Links", primary: ["website", "demo_live"], kinds: [["website", "Website"], ["demo_live", "Live demo"], ["film", "Films"], ["research", "Research"]], links, ...x });

test("primary kinds become buttons in primary order; the rest group by kind in kinds order", () => {
  const g = linkGroups(S([
    { kind: "film", label: "Film 1", href: "https://v.example/f1.mp4" },
    { kind: "demo_live", label: "Live demo", href: "/demos/lab/#garden" },
    { kind: "website", label: "Website", href: "https://www.acme.example/" },
    { kind: "demo_live", label: "Hosted copy", href: "https://acme-preview.example/" },
    { kind: "research", label: "Due diligence", href: "https://git.example/dd.md" },
    { kind: "pr", label: "PR #3", href: "https://git.example/pull/3" },
  ]));
  assert.deepEqual(g.primary.map((l) => l.kind), ["website", "demo_live"]);
  assert.deepEqual(g.groups.map((x) => x.kind), ["demo_live", "film", "research", "pr"], "kinds order, then first seen");
  assert.equal(g.groups[0].links[0].label, "Hosted copy", "a second link of a primary kind stays in its group");
  assert.equal(g.groups.find((x) => x.kind === "pr").name, "pr", "an unnamed kind shows its id");
  assert.equal(g.total, 6);
});

test("same href is listed once; unsafe hrefs are text and never a primary button", () => {
  const g = linkGroups(S([
    { kind: "website", label: "Website", href: "javascript:alert(1)" },
    { kind: "website", label: "Site again", href: "https://a.example/" },
    { kind: "film", label: "Dup", href: "https://a.example/" },
  ]));
  assert.equal(g.primary[0].label, "Site again");
  assert.equal(g.total, 2);
  const h = sectionHTML(S([{ kind: "website", label: "Bad", href: "javascript:alert(1)" }, { kind: "film", label: "<b>x</b>", href: "data:text/html,x" }]));
  assert.ok(!/href="(javascript|data)/i.test(h) && !h.includes("<b>x</b>"));
  assert.match(h, /<span class="lrow off"><span>Bad<\/span>/);
});

test("renders buttons, host names, badges, new-tab external links and a fold past the limit", () => {
  const h = sectionHTML(S([
    { kind: "website", label: "Website", href: "https://www.acme.example/about" },
    { kind: "demo_live", label: "Live demo", href: "/demos/lab/#garden", badge: "hosted here" },
    ...[1, 2, 3, 4].map((i) => ({ kind: "film", label: `Film ${i}`, href: `https://v.example/${i}.mp4`, badge: i === 2 ? "protected" : null })),
  ], { limit: 3 }));
  assert.match(h, /<section class="bsec b-links">/);
  assert.match(h, /<div class="lprim"><a class="lbtn" href="https:\/\/www.acme.example\/about" target="_blank" rel="noopener"><b>Website ↗<\/b><small>acme.example<\/small><\/a>/);
  assert.match(h, /<a class="lbtn" href="\/demos\/lab\/#garden" target="_blank" rel="noopener"><b>Live demo ↗<\/b><small>\/demos\/lab\/<\/small><em class="lbadge">hosted here<\/em><\/a>/, "same-site link: a new tab too, path as host");
  assert.match(h, /<em class="lbadge">protected<\/em>/);
  assert.match(h, /<details class="bmore"><summary>1 more<\/summary>/);
  assert.match(h, /<h3 class="bh">Links<small>6<\/small>/);
  assert.equal((h.match(/target="_blank" rel="noopener"/g) ?? []).length, 6);
});

test("plain links (no kinds) keep the old chip rendering", () => {
  assert.match(sectionHTML({ type: "links", title: "Demos", links: [{ label: "a", href: "https://a.example" }] }), /<ul class="blk">/);
});

test("hostOf", () => {
  assert.equal(hostOf("https://www.a.example:8443/x?y"), "a.example:8443");
  assert.equal(hostOf("/demos/x/?a#b"), "/demos/x/");
  assert.equal(hostOf("javascript:x"), "");
});

test("selecting an item opens it in the sheet: half from peek, full stays full, desktop panel untouched", () => {
  assert.equal(snapOnSelect({ target: "peek", view: "track", briefing: true, play: true }), "half", "tap a dot");
  assert.equal(snapOnSelect({ target: "half", view: "track", briefing: true }), "half");
  assert.equal(snapOnSelect({ target: "full", view: "track", briefing: true }), null, "a portfolio row at full stays full");
  assert.equal(snapOnSelect({ wide: true, target: "peek", view: "track", briefing: true }), null);
  assert.equal(snapOnSelect({ target: "peek", view: "track", briefing: false, play: true, media: true }), null, "a player keeps its peek");
  assert.equal(snapOnSelect({ target: "peek", view: "track", briefing: false, play: true, media: false }), "half");
});

test("inAppSlug finds same-origin /<noun>/<slug> links only", () => {
  const o = { noun: "company", origin: "https://atlas.example:8830" };
  assert.equal(inAppSlug("/company/Acme-Co", o), "acme-co");
  assert.equal(inAppSlug("https://atlas.example:8830/company/acme/", o), "acme");
  assert.equal(inAppSlug("https://other.example/company/acme", o), null);
  assert.equal(inAppSlug("/demos/lab/", o), null);
  assert.equal(inAppSlug(null, o), null);
});
