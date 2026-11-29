// A media clock for motion: where playback sits in its pulse. Sound Atlas reads a song's metre; any other
// media (a spoken brief, a recording) supplies event times instead: onsets measured from its loudness. Pure.
//
//   grid(t, {bpm, down})       a steady pulse (accents: phrase 1 > bar 0.7 > beat 3 0.45 > other 0.28)
//   track(B)                   B = { at: [s...], acc?: [0..1...], env?: "0-9 string", fps? } -> stateful walker
//   onsets(env, fps, opts)     peaks of a loudness envelope -> event times, each with an accent by its height
// Each returns { ph (0 at the event), i, len (s to the next), acc (0..1), e (loudness 0..1 now) }.
export function grid(t, { bpm = 100, down = 0 } = {}) {
  const len = 60 / (bpm || 100), n = (t - down) / len, i = Math.floor(n), pos = ((i % 16) + 16) % 16;
  return { ph: n - i, i, len, acc: pos === 0 ? 1 : pos % 4 === 0 ? 0.7 : pos % 2 === 0 ? 0.45 : 0.28, e: 1 };
}

export const envAt = (env, fps, t) => { if (!env?.length || !fps) return 1; const f = Math.min(env.length - 1, Math.max(0, Math.round(t * fps))); return +env[f] / 9; };

export function track(B) {
  const a = B.at, n = a.length; let k = 0;
  return (t) => {
    const e = envAt(B.env, B.fps, t);
    if (n < 2) return { ...grid(t), e };
    if (t < a[0]) { const len = a[1] - a[0], x = (t - a[0]) / len, j = Math.floor(x); return { ph: x - j, i: j, len, acc: 0.28, e }; }
    if (!(a[k] <= t && (k === n - 1 || t < a[k + 1]))) { let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; a[m] <= t ? (lo = m) : (hi = m - 1); } k = lo; }
    const len = k < n - 1 ? a[k + 1] - a[k] : a[n - 1] - a[n - 2];
    const ph = Math.min(1, (t - a[k]) / len);
    return { ph, i: k, len, acc: B.acc?.[k] ?? 0.45, e };
  };
}

// env: digits 0-9 (or numbers) per frame. A local maximum above `min` and at least `gap` s after the last one is an
// event; its accent is its height against the envelope's top (so stressed syllables read stronger).
export function onsets(env, fps, { min = 3, gap = 0.16 } = {}) {
  const xs = [...env].map(Number), top = Math.max(1, ...xs), at = [], acc = [];
  let last = -1e9;
  for (let i = 1; i < xs.length - 1; i++) {
    const t = i / fps;
    if (xs[i] >= min && xs[i] >= xs[i - 1] && xs[i] > xs[i + 1] && t - last >= gap) { at.push(+t.toFixed(3)); acc.push(+(0.28 + 0.72 * (xs[i] / top)).toFixed(2)); last = t; }
  }
  return { at, acc };
}
