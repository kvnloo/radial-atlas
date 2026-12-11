import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRowEntrance, layoutMorphScale, filmSettled, filmMode } from "../src/core/film.js";

test("row entrance: rows already on screen keep still, only entering rows rise, staggered among themselves", () => {
  const e = createRowEntrance({ max: 14 });
  e.begin([], true); // a fresh view: the first 14 rows rise, 0..13
  const first = Array.from({ length: 20 }, (_, i) => e.next("r" + i));
  assert.deepEqual(first.slice(0, 14), [...Array(14).keys()]);
  assert.ok(first.slice(14).every((n) => n === -1), "rows past the cap never animate");
  // a filter toggle in the same view keeps r0..r6 and brings in n1, n2: only those two animate, as slots 0 and 1
  e.begin(["r0", "r1", "r2", "r3", "r4", "r5", "r6"], true);
  const again = ["r0", "n1", "r1", "r2", "n2", "r3"].map((id) => e.next(id));
  assert.deepEqual(again, [-1, 0, -1, -1, 1, -1]);
  assert.equal(e.entering, 2);
  // a repaint that must not scroll animates nothing
  e.begin([], false);
  assert.equal(e.next("x"), -1);
});

test("layout morph scale: a linearly morphing extent stays exactly fitted on every frame (no overshoot)", () => {
  const W = 800, La = 1200, Lb = 3000, sa = W / La, sb = W / Lb;
  let prev = Infinity;
  for (let i = 0; i <= 20; i++) {
    const e = i / 20, L = La + (Lb - La) * e, s = layoutMorphScale(sa, sb, e);
    assert.ok(Math.abs(L * s - W) < 1e-9, `frame ${i}: on-screen extent ${L * s} ≠ ${W}`);
    assert.ok(s <= prev + 1e-12, "zoom moves monotonically towards the target");
    prev = s;
  }
  assert.equal(layoutMorphScale(sa, sb, -1), sa);
  assert.equal(layoutMorphScale(sa, sb, 2), sb);
  assert.equal(layoutMorphScale(0, sb, 0.5), sb, "a degenerate start falls back to the target");
});

test("film probe: settled only when nothing is queued, in flight or animating", () => {
  assert.equal(filmSettled({ animating: false, tween: false, pending: false, cssAnimations: 0 }), true);
  for (const k of ["animating", "tween", "pending"]) assert.equal(filmSettled({ [k]: true }), false, k);
  assert.equal(filmSettled({ cssAnimations: 2 }), false);
  assert.equal(filmSettled(null), false);
  assert.equal(filmMode("?film=1"), true);
  assert.equal(filmMode("?x=2&film=1"), true);
  assert.equal(filmMode("?film=0"), false);
  assert.equal(filmMode(""), false);
});

test("setLayoutMode refits in the same call and morphs nodes on the camera's clock (no un-fitted frame)", () => {
  // The renderer needs a canvas, so this pins the ordering at source level; test/e2e/film.e2e.mjs measures it live.
  const src = readFileSync(new URL("../src/render/atlas.js", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("function setLayoutMode("), src.indexOf("\n  }\n", src.indexOf("function setLayoutMode(")));
  const at = (s) => body.indexOf(s);
  assert.ok(at("setTracks(") > 0 && at("fitAll(") > at("setTracks("), "fit is requested right after the new layout");
  assert.ok(at("tween.morph = true") > at("fitAll("), "the fit tween drives the node morph");
  assert.ok(!/requestAnimationFrame|setTimeout/.test(body), "no frame can be drawn between the new layout and its fit");
  assert.match(src, /tween\.t0 \?\?= now/, "the tween clock starts on the first drawn frame, like the nodes");
  assert.match(src, /layoutMorphScale\(from\.s, to\.s, e\)/);
});

test("app: only entering rows animate and film mode is wired", () => {
  const app = readFileSync(new URL("../src/app/app.js", import.meta.url), "utf8");
  assert.match(app, /entrance\.begin\(kept, scroll\)/);
  assert.match(app, /__atlasWaitSettled = waitSettled/);
  assert.match(app, /classList\.add\("film"\)/);
  const css = readFileSync(new URL("../src/ui/style.css", import.meta.url), "utf8");
  assert.match(css, /html\.film [^{]*\.eq i[^{]*\{ animation-play-state: paused; \}/);
  const ptIn = css.match(/@keyframes pt-in \{ from \{ opacity: ([\d.]+)/);
  assert.ok(ptIn && +ptIn[1] >= 0.3, "the drawer title cross-fades on inspect, never from blank");
});
