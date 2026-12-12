// Frame-stability helpers: pure pieces the app and renderer share so a captured film (or a TV) never shows
// a blank, half-faded or un-fitted frame.
//   createRowEntrance({ max })  decides which list rows get the "rise" entrance: only rows that were not
//                               already on screen, staggered among themselves, capped at `max`.
//   layoutMorphScale(a, b, e)   camera scale during a layout morph: harmonic, so a world extent that eases
//                               linearly from A to B (fitted at a, b) stays exactly fitted on every frame.
//   filmSettled(s)              is a film/state snapshot quiet enough to grab a frame from?
//   filmMode(search)            does the page URL ask for film mode (?film=1)?

export function createRowEntrance({ max = 14 } = {}) {
  let shown = new Set(), animate = true, n = 0;
  return {
    // Start a repaint. `prev` holds the ids already rendered in this same view (empty for a new view).
    begin(prev = [], on = true) { shown = new Set(prev); animate = !!on; n = 0; },
    // Stagger slot for this row, or -1 when it must not animate (already visible, or past the cap).
    next(id) {
      if (!animate || shown.has(id) || n >= max) return -1;
      return n++;
    },
    get entering() { return n; },
  };
}

export function layoutMorphScale(fromS, toS, e) {
  if (!(fromS > 0) || !(toS > 0)) return toS;
  const k = Math.min(1, Math.max(0, e));
  return 1 / ((1 - k) / fromS + k / toS);
}

export function filmSettled(s) {
  return !!s && !s.animating && !s.tween && !s.pending && !(s.cssAnimations > 0);
}

export function filmMode(search = "") {
  try { return new URLSearchParams(search).get("film") === "1"; } catch { return false; }
}
