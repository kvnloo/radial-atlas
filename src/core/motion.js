// Motion physics. Motion always MEANS something: a pulse is a
// real event (a commit, a timer firing, a message), its decay is the group's energy.
//   att(ph, A, d)   event envelope with an eased attack: rises over A (smoothstep), peaks ON the event, decays at d.
//   tuft(s, k, da)  damped spring chasing (k, da) in fixed 4 ms substeps, so it reads the same at 30/60/120 fps.
//   zoomDamp(s)     on-screen motion shrinks as you zoom in, and is still once labels are readable.
//   seedOf(id)      stable per-item seed in [0,1) for phase offsets.
const TAU = Math.PI * 2;
const frac = (x) => x - Math.floor(x);
const smooth = (x) => x * x * (3 - 2 * x);
export const att = (ph, A, d) => { const p = frac(ph + A); return p < A ? smooth(p / A) : Math.exp(-(p - A) * d); };

export const TUFT = Object.freeze({ hz: 2.2, zeta: 0.32, gain: 14 });
export function tuft(s, k, da, dt, hz = TUFT.hz, zeta = TUFT.zeta) {
  if (!s) return { y: k, v: 0, a: da, va: 0, spread: 0 };
  const w = TAU * hz, c = 2 * zeta * w, t = Math.min(Math.max(dt, 0), 0.1), n = Math.ceil(t / 0.004), h = n ? t / n : 0;
  for (let j = 0; j < n; j++) { // semi-implicit Euler: stable for w*h < 2 (here <= 0.25)
    s.v += (w * w * (k - s.y) - c * s.v) * h; s.y += s.v * h;
    s.va += (w * w * (da - s.a) - c * s.va) * h; s.a += s.va * h;
  }
  const e = TUFT.gain * (s.y - k); // stalks are cords: they stretch freely but barely push
  s.spread = Math.max(-0.3, Math.min(1, (e < 0 ? e / 2 : e) + 6 * Math.abs(s.a - da)));
  return s;
}

export const zoomDamp = (s, fit = 0.12) => {
  if (s <= fit) return 1;
  const fade = s <= 0.95 ? 1 : Math.max(0, 1 - Math.log(s / 0.95) / Math.log(2.6 / 0.95));
  return (fit / s) ** 1.5 * fade;
};

export function seedOf(id) { let h = 2166136261; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; }

// Spring settings for an energy 0..1 (calm lingers and never bounces, high energy snaps and rings).
// Tune springs to rate AND meaning: one fixed spring resonates at some rates and never settles at others.
export const springOf = (energy, rate = 1.67) => {
  const e = Math.max(0, Math.min(1, energy)), base = Math.min(3.6, Math.max(1.2, 1.32 * rate));
  return { hz: base * (0.5 + 1.1 * e), zeta: 0.9 - 0.7 * e };
};
