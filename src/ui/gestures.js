// Touch feel: haptics, psychoacoustic micro-foley, native LRA bridge, and press-and-hold ("force touch")
// shared by the atlas, the list, the command menu, and the player.
//
// Haptics: native WebView hosts (S25 Ultra AndroidHaptics / iOS Core Haptics) receive full structured
// LRA primitive compositions & semantic constants. Browsers fall back to rhythmic navigator.vibrate()
// or iOS 18's hidden <input type=checkbox switch> tick, optionally paired with <8ms Web Audio micro-foley.
// Press: a hold of HOLD ms, or pressing harder where the screen reports pressure (old 3D Touch,
// some Android panels report contact growth), fires. A ring grows under the finger while arming;
// moving more than SLOP px first means a scroll or pan, so the press quietly cancels.
import { createHapticEngine, stickySnap, HAPTIC_VOCAB, ANDROID_CONSTANTS, SEM_HINTS } from "./haptics.js";

export const HOLD = 420, SLOP = 8, FORCE = 0.22;
export { stickySnap, HAPTIC_VOCAB, ANDROID_CONSTANTS, SEM_HINTS };

const ios = (() => {
  if (typeof document === "undefined" || (typeof navigator !== "undefined" && navigator.vibrate)) return null;
  const label = document.createElement("label"), input = document.createElement("input");
  input.type = "checkbox"; input.setAttribute("switch", ""); label.append(input);
  label.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9px;top:0";
  document.body.append(label);
  return label;
})();

const engine = createHapticEngine({
  iosTick: ios ? () => ios.click() : null,
  soundFeel: false,
});

export function haptic(kind = "touch", opts) {
  return engine.trigger(kind, opts);
}
export function setSoundFeel(on) { engine.setSoundFeel(on); }
export function getSoundFeel() { return engine.soundFeel; }
export function setHapticAudioGuard(fn) { engine.setAudioPlayingFn(fn); }

// The ring that grows under a finger. One element for the page; transform/opacity only.
// Arm haptic fires only after 240ms of sustained hold so slow taps/scroll-starts stay silent.
const ring = typeof document !== "undefined" ? Object.assign(document.createElement("div"), { className: "press" }) : null;
if (ring) {
  ring.setAttribute("aria-hidden", "true");
  document.body.append(ring);
}
let armHapticT = 0;
export const pressRing = {
  arm(x, y, color) {
    if (!ring) return;
    clearTimeout(armHapticT);
    ring.style.translate = `${x}px ${y}px`;
    if (color) ring.style.setProperty("--c", color);
    ring.classList.remove("on", "out");
    void ring.offsetWidth;
    ring.classList.add("arm");
    armHapticT = setTimeout(() => { armHapticT = 0; haptic("arm", { intensity: 0.72 }); }, 130);
  },
  fire(color) {
    clearTimeout(armHapticT); armHapticT = 0;
    if (!ring) return;
    if (color) ring.style.setProperty("--c", color);
    ring.classList.add("on");
  },
  move(x, y) { if (ring) ring.style.translate = `${x}px ${y}px`; },
  pulse(k) { if (ring) ring.style.scale = (1 + 0.22 * k).toFixed(3); },
  hide() {
    clearTimeout(armHapticT); armHapticT = 0;
    if (!ring) return;
    ring.classList.remove("arm", "on");
    ring.classList.add("out");
    ring.style.scale = "";
  },
};

// Press-and-hold on elements matching `sel` inside `root`. Callbacks get (el, event).
// After a fire the following click is swallowed, so a held row doesn't also "tap".
export function pressable(root, sel, { onFire, onEnd, color, fireHaptic = "press" }) {
  let p = null, swallow = false;
  const clear = () => { clearTimeout(p?.t); clearTimeout(p?.a); };
  const fire = () => {
    if (!p || p.on) return;
    p.on = true; swallow = true;
    haptic(fireHaptic);
    pressRing.fire(color?.(p.el));
    onFire?.(p.el, p.e);
  };
  root.addEventListener("pointerdown", (e) => {
    swallow = false;
    const el = e.target.closest(sel); if (!el || e.button > 0 || e.target.closest("[data-heart], input")) return;
    p = { el, e, x: e.clientX, y: e.clientY, p0: e.pressure, on: false };
    p.a = setTimeout(() => p && pressRing.arm(p.x, p.y, color?.(el)), 110);
    p.t = setTimeout(fire, HOLD);
  });
  root.addEventListener("pointermove", (e) => {
    if (!p) return;
    if (p.on) { pressRing.move(e.clientX, e.clientY); return; }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) { clear(); pressRing.hide(); p = null; return; }
    if (e.pointerType !== "mouse" && p.p0 > 0 && e.pressure - p.p0 > FORCE) { clear(); fire(); } // pressed harder
  });
  const up = (e) => { if (!p) return; clear(); const was = p; p = null; pressRing.hide(); if (was.on) onEnd?.(was.el, e, e.type === "pointercancel"); };
  root.addEventListener("pointerup", up); root.addEventListener("pointercancel", up);
  root.addEventListener("click", (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  root.addEventListener("contextmenu", (e) => { if (e.target.closest(sel)) e.preventDefault(); });
}
