// The briefing renderer (src/ui/briefing.js): every section type, escaping, safe links, sources, folding.
import test from "node:test";
import assert from "node:assert/strict";
import { sectionHTML, sectionsHTML, headerHTML, srcHTML, safeHref, link } from "../src/ui/briefing.js";

test("safeHref passes http(s), relative paths and anchors only", () => {
  for (const ok of ["https://a.example/x", "http://127.0.0.1:1/", "/company/acme", "./data/x.json", "../up", "#t=1"]) assert.equal(safeHref(ok), ok, ok);
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:x", "data:text/html,x", "//evil.example/x", "mailto:a@b.c", "vbscript:x", "", null, 3]) assert.equal(safeHref(bad), null, String(bad));
  assert.equal(link("x<y", "javascript:alert(1)"), "x&lt;y");
  assert.match(link("site", "https://a.example"), /^<a href="https:\/\/a.example" target="_blank" rel="noopener">site<\/a>$/);
  assert.equal(link("in app", "/company/acme"), '<a href="/company/acme">in app</a>');
});

test("every section escapes its text", () => {
  const evil = `<img src=x onerror=alert(1)>"'&`;
  const S = [
    { type: "strip", items: [{ k: evil, v: evil }] },
    { type: "status", title: evil, steps: [{ id: "a", name: evil }], at: "a", note: evil },
    { type: "rows", title: evil, rows: [{ k: evil, v: evil, src: evil }] },
    { type: "list", title: evil, items: [{ title: evil, tag: evil, meta: evil, body: evil, src: { label: evil, href: "javascript:x" } }] },
    { type: "timeline", title: evil, items: [{ date: evil, title: evil, body: evil }] },
    { type: "table", title: evil, columns: [{ k: "a", name: evil }], rows: [{ a: evil }] },
    { type: "meters", title: evil, items: [{ title: evil, value: evil, meta: evil, meters: [{ k: evil, v: 3, max: 5 }], links: [{ label: evil, href: "https://x.example" }] }] },
    { type: "links", title: evil, links: [{ label: evil, href: "https://x.example", note: evil }] },
    { type: "callout", title: evil, text: evil },
    { type: "text", title: evil, text: evil },
  ];
  const h = sectionsHTML(S) + headerHTML({ kicker: [evil], name: evil, sub: evil, tone: "#fff" });
  assert.ok(!h.includes("<img"), "no raw tag");
  assert.ok(!/href="javascript/i.test(h), "no script links");
  assert.equal((h.match(/b-(strip|status|rows|list|timeline|table|meters|links|callout|text)"/g) ?? []).length, 10, "all ten types render");
});

test("empty sections render nothing; untyped sections keep working", () => {
  assert.equal(sectionHTML({ type: "rows", title: "x", rows: [{ k: "a", v: "" }, { k: "b", v: null }] }), "");
  assert.equal(sectionHTML({ type: "list", title: "x", items: [] }), "");
  assert.equal(sectionHTML({ type: "nope", text: "x" }), "");
  assert.equal(sectionHTML(null), "");
  assert.match(sectionHTML({ title: "Old", rows: [{ k: "a", v: "1" }] }), /b-rows/);
  assert.match(sectionHTML({ title: "Old", items: [{ title: "i" }] }), /b-list/);
  assert.match(sectionHTML({ title: "Old", text: "words" }), /b-text/);
});

test("status lights the current step and marks the past", () => {
  const h = sectionHTML({ type: "status", title: "Pipeline", steps: ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase() })), at: "c" });
  assert.equal((h.match(/class="past"/g) ?? []).length, 2);
  assert.match(h, /<li class="now" aria-current="step"><i><\/i><span>C<\/span>/);
});

test("lists fold past their limit and long bodies fold", () => {
  const items = Array.from({ length: 11 }, (_, i) => ({ title: `fact ${i}`, body: i === 0 ? "x".repeat(400) : "short", src: { label: "crm/a.csv:" + (i + 2), href: "https://h.example/a.csv#L" + (i + 2), date: "2026-11-20" } }));
  const h = sectionHTML({ type: "list", title: "Observed", items, limit: 4 });
  assert.match(h, /<small>11<\/small>/);
  assert.match(h, /<details class="bmore"><summary>7 more<\/summary>/);
  assert.match(h, /class="bbd fold"/);
  assert.match(h, /<span class="bs"><a href="https:\/\/h.example\/a.csv#L2" target="_blank" rel="noopener">crm\/a.csv:2<\/a> · 2026-11-20<\/span>/);
});

test("meters clamp to 0..max and show the value", () => {
  const h = sectionHTML({ type: "meters", title: "Opportunities", items: [{ title: "Aftercare", value: "score 18.0", meters: [{ k: "fit", v: 9, max: 5 }, { k: "risk", v: -1, max: 5 }, { k: "speed", v: 3, max: 5 }] }] });
  assert.match(h, /width:100%/); assert.match(h, /width:0%/); assert.match(h, /width:60%/);
  assert.match(h, /<code class="bv">score 18.0<\/code>/);
});

test("sources accept a string, an object or a list", () => {
  assert.equal(srcHTML(null), "");
  assert.equal(srcHTML("AGENTS.md rule"), '<span class="bs">AGENTS.md rule</span>');
  assert.match(srcHTML([{ label: "a" }, "b"]), /a · b/);
});
