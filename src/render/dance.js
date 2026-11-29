// How the map moves while media plays. Pure: pose(...) -> how one ring-1 group is displaced at pulse position `pos`.
//   k radial scale about the hub · da sway (rad) · spread wedge widening · hop/jit per-dot screen px · tw twinkle 0..1
//   open extra fan of the tuft at the arm's end.
// The default is one verb for every group: a beat-locked swell whose size follows the media's loudness right now
// (tune.e, 0..1) and the event's accent, so a spoken brief moves the map syllable by syllable and goes still in its
// pauses. A data set with its own vocabulary (Sound Atlas: each emotion moves like it feels) passes its own pose.
import { att, TUFT } from "../core/motion.js";

export const REST = Object.freeze({ k: 1, da: 0, spread: 0, hop: 0, jit: 0, tw: 0, open: 0 });
const frac = (x) => x - Math.floor(x);
const attOf = (tune) => (0.045 * (tune.bpm > 0 ? Math.min(tune.bpm, 400) : 100)) / 60; // ~45 ms attack, in pulses

// lens: organisation id; gid: ring-1 group id; gi: its index; pos: pulses since the start; tune: { bpm, e, acc }
export function pose(lens, gid, gi, pos, tune = {}) {
  if (gid === "none" || !Number.isFinite(pos)) return REST;
  const e = Math.max(0, Math.min(1, tune.e ?? 1)), acc = tune.acc ?? 0.65, kick = att(frac(pos), attOf(tune), 6) * acc;
  return { ...REST, k: 1 + (0.015 + 0.05 * e) * kick, tw: 0.3 * e * kick };
}

// The tuft spring (the dots on their stalks), tuned to the pulse rate so its overshoot lands between events.
export function tuftOf(lens, gid, gi, bpm) {
  const base = Math.min(3.6, Math.max(1.2, (1.32 * (bpm > 0 ? Math.min(bpm, 200) : 100)) / 60));
  return { hz: base, zeta: TUFT.zeta + 0.1 };
}
