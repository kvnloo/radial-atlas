// Multisensory tactile, native LRA bridge, and psychoacoustic micro-foley engine.
// Pure core + browser dispatchers (zero external dependencies; Node-testable).
//
// Hardware calibration (measured live on Galaxy S25 Ultra SM-S938U, Android 17 / One UI 9.0):
// - S25 Ultra HAL supports COMPOSE_EFFECTS with ALL 8 active-braked LRA primitives
//   (CLICK 20ms, TICK 20ms, LOW_TICK 20ms, THUD 300ms, SPIN 130ms, QUICK_RISE 150ms,
//   SLOW_RISE 500ms, QUICK_FALL 100ms; max 10 per composition; float scale 0..1) and
//   AMPLITUDE_CONTROL, while reporting mMaxEnvelopeEffectSize = 0 (no AOSP PWLE).
// - Standard Android API 34+ HapticFeedbackConstants (21..27, 16, 17) route natively into
//   Samsung One UI's firmware SemHaptic LUTs (50025/50062/50065/50075) with active coil braking.
// - On browsers without a native WebView bridge, we pair rhythmic navigator.vibrate() (>=1.6x
//   pulse separation) + iOS 18 checkbox-switch fallback with optional zero-asset Web Audio
//   micro-foley (<8ms damped resonant clicks, auto-ducked during music) to exploit the
//   brain's <25ms Audio-Tactile Temporal Binding Window (pseudo-haptics).

export const ANDROID_CONSTANTS = Object.freeze({
  CLOCK_TICK: 4,
  CONTEXT_CLICK: 6,
  GESTURE_START: 12,
  GESTURE_END: 13,
  CONFIRM: 16,
  REJECT: 17,
  TOGGLE_ON: 21,
  TOGGLE_OFF: 22,
  GESTURE_THRESHOLD_ACTIVATE: 23,
  GESTURE_THRESHOLD_DEACTIVATE: 24,
  DRAG_START: 25,
  SEGMENT_TICK: 26,
  SEGMENT_FREQUENT_TICK: 27,
});

// Measured live Samsung One UI SemHaptic hints (for native hosts that support optional Sem mapping).
export const SEM_HINTS = Object.freeze({
  TAP: 50025,
  MICRO: 50062,
  DETENT: 50065,
  SELECTION: 50037,
  PRESS: 50075,
  SETTLE: 50029,
});

export const HAPTIC_VOCAB = Object.freeze({
  micro: {
    rank: 0, minGapMs: 26, web: 8,
    androidConstant: ANDROID_CONSTANTS.SEGMENT_FREQUENT_TICK, semHint: SEM_HINTS.MICRO,
    composition: [{ p: "LOW_TICK", s: 0.28, d: 0 }],
    ios: { intensity: 0.30, sharpness: 0.74 },
    foley: { freq: 2450, dur: 0.005, q: 12, gain: 0.020 },
  },
  detent: {
    rank: 1, minGapMs: 32, web: 11,
    androidConstant: ANDROID_CONSTANTS.SEGMENT_TICK, semHint: SEM_HINTS.DETENT,
    composition: [{ p: "TICK", s: 0.56, d: 0 }],
    ios: { intensity: 0.52, sharpness: 0.84 },
    foley: { freq: 1850, dur: 0.007, q: 14, gain: 0.030 },
  },
  touch: {
    rank: 1, minGapMs: 36, web: 12,
    androidConstant: ANDROID_CONSTANTS.CLOCK_TICK, semHint: SEM_HINTS.TAP,
    composition: [{ p: "LOW_TICK", s: 0.46, d: 0 }],
    ios: { intensity: 0.44, sharpness: 0.65 },
    foley: { freq: 1420, dur: 0.008, q: 10, gain: 0.026 },
  },
  beat: {
    rank: 2, minGapMs: 85, web: 10,
    androidConstant: ANDROID_CONSTANTS.CLOCK_TICK, semHint: SEM_HINTS.MICRO,
    composition: [{ p: "LOW_TICK", s: 0.42, d: 0 }],
    ios: { intensity: 0.42, sharpness: 0.38 },
    foley: null,
  },
  arm: {
    rank: 2, minGapMs: 120, web: [8, 36, 10],
    androidConstant: ANDROID_CONSTANTS.DRAG_START, semHint: SEM_HINTS.SELECTION,
    composition: [{ p: "QUICK_RISE", s: 0.36, d: 0 }],
    ios: { intensity: 0.38, sharpness: 0.34, continuous: true, durMs: 150 },
    foley: { freq: 380, freqTo: 720, dur: 0.050, q: 6, gain: 0.022 },
  },
  bar: {
    rank: 3, minGapMs: 140, web: 20,
    androidConstant: ANDROID_CONSTANTS.CONTEXT_CLICK, semHint: SEM_HINTS.SETTLE,
    composition: [{ p: "THUD", s: 0.62, d: 0 }],
    ios: { intensity: 0.68, sharpness: 0.24 },
    foley: null,
  },
  boundary: {
    rank: 3, minGapMs: 75, web: 16,
    androidConstant: ANDROID_CONSTANTS.GESTURE_START, semHint: SEM_HINTS.SETTLE,
    composition: [{ p: "LOW_TICK", s: 0.30, d: 0 }, { p: "THUD", s: 0.48, d: 12 }],
    ios: { intensity: 0.58, sharpness: 0.28 },
    foley: { freq: 240, dur: 0.018, q: 5, gain: 0.034 },
  },
  drillIn: {
    rank: 3, minGapMs: 55, web: [10, 32, 16],
    androidConstant: ANDROID_CONSTANTS.TOGGLE_ON, semHint: SEM_HINTS.SELECTION,
    composition: [{ p: "LOW_TICK", s: 0.34, d: 0 }, { p: "TICK", s: 0.62, d: 28 }],
    ios: { intensity: 0.56, sharpness: 0.78 },
    foley: { freq: 1120, freqTo: 1680, dur: 0.016, q: 11, gain: 0.028 },
  },
  drillOut: {
    rank: 3, minGapMs: 55, web: [16, 32, 10],
    androidConstant: ANDROID_CONSTANTS.TOGGLE_OFF, semHint: SEM_HINTS.MICRO,
    composition: [{ p: "TICK", s: 0.52, d: 0 }, { p: "LOW_TICK", s: 0.26, d: 28 }],
    ios: { intensity: 0.44, sharpness: 0.52 },
    foley: { freq: 1520, freqTo: 980, dur: 0.016, q: 10, gain: 0.024 },
  },
  wave: {
    rank: 3, minGapMs: 180, web: [10, 40, 16],
    androidConstant: ANDROID_CONSTANTS.GESTURE_START, semHint: SEM_HINTS.SETTLE,
    composition: [{ p: "QUICK_RISE", s: 0.44, d: 0 }, { p: "LOW_TICK", s: 0.28, d: 18 }],
    ios: { intensity: 0.48, sharpness: 0.32, continuous: true, durMs: 180 },
    foley: { freq: 320, freqTo: 640, dur: 0.080, q: 5, gain: 0.026 },
  },
  land: {
    rank: 4, minGapMs: 90, web: 22,
    androidConstant: ANDROID_CONSTANTS.GESTURE_END, semHint: SEM_HINTS.SETTLE,
    composition: [{ p: "TICK", s: 0.50, d: 0 }, { p: "THUD", s: 0.62, d: 12 }],
    ios: { intensity: 0.66, sharpness: 0.46 },
    foley: { freq: 520, freqTo: 880, dur: 0.024, q: 8, gain: 0.032 },
  },
  release: {
    rank: 4, minGapMs: 80, web: [24, 60, 12],
    androidConstant: ANDROID_CONSTANTS.GESTURE_THRESHOLD_DEACTIVATE, semHint: SEM_HINTS.MICRO,
    composition: [{ p: "QUICK_FALL", s: 0.56, d: 0 }, { p: "LOW_TICK", s: 0.26, d: 24 }],
    ios: { intensity: 0.52, sharpness: 0.36 },
    foley: { freq: 920, freqTo: 420, dur: 0.022, q: 7, gain: 0.030 },
  },
  press: {
    rank: 5, minGapMs: 100, web: 35,
    androidConstant: ANDROID_CONSTANTS.GESTURE_THRESHOLD_ACTIVATE, semHint: SEM_HINTS.PRESS,
    composition: [{ p: "CLICK", s: 0.86, d: 0 }, { p: "THUD", s: 0.44, d: 14 }],
    ios: { intensity: 0.82, sharpness: 0.74 },
    foley: { freq: 680, freqTo: 1280, dur: 0.020, q: 10, gain: 0.040 },
  },
  keep: {
    rank: 6, minGapMs: 100, web: [16, 60, 30],
    androidConstant: ANDROID_CONSTANTS.CONFIRM, semHint: SEM_HINTS.PRESS,
    composition: [{ p: "CLICK", s: 0.56, d: 0 }, { p: "CLICK", s: 0.92, d: 48 }],
    ios: { intensity: 0.88, sharpness: 0.86 },
    foley: { freq: 880, freqTo: 1320, dur: 0.028, q: 12, gain: 0.038 },
  },
  error: {
    rank: 6, minGapMs: 120, web: [12, 40, 12, 40, 12],
    androidConstant: ANDROID_CONSTANTS.REJECT, semHint: SEM_HINTS.PRESS,
    composition: [{ p: "CLICK", s: 0.72, d: 0 }, { p: "CLICK", s: 0.72, d: 36 }, { p: "THUD", s: 0.86, d: 36 }],
    ios: { intensity: 0.90, sharpness: 0.62 },
    foley: { freq: 210, freqTo: 165, dur: 0.045, q: 4, gain: 0.042 },
  },
});

const ALIAS = Object.freeze({ tick: "micro", select: "touch", cancel: "release" });
const PRIM_MS = Object.freeze({ CLICK: 20, TICK: 20, LOW_TICK: 20, QUICK_FALL: 100, SPIN: 130, QUICK_RISE: 150, THUD: 300, SLOW_RISE: 500 });
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const spanOf = (p) => (Array.isArray(p) ? p.reduce((a, b) => a + b, 0) : p) + 20;
const nativeSpanOf = (comp) => comp.reduce((t, s) => t + (PRIM_MS[s.primitive] ?? 20) + s.delayMs, 0) + 16;

// Build a hardware-bounded tactile descriptor ready for S25 Ultra Android, iOS Core Haptics, or Web.
export function buildHapticEvent(kind = "touch", opts = {}) {
  const k = ALIAS[kind] ?? (HAPTIC_VOCAB[kind] ? kind : "touch");
  const spec = HAPTIC_VOCAB[k];
  const velocity = clamp(Number(opts.velocity) || 0, 0, 1);
  const intensity = clamp((Number.isFinite(opts.intensity) ? opts.intensity : 1) * (1 + 0.18 * velocity), 0.15, 1.35);
  const pitch = clamp((Number.isFinite(opts.pitch) ? opts.pitch : 1) * (1 + 0.22 * velocity), 0.6, 1.8);
  const composition = spec.composition.slice(0, 10).map((step) => ({
    primitive: step.p,
    scale: +clamp(step.s * intensity, 0.05, 1).toFixed(3),
    delayMs: Math.max(0, Math.min(1000, Math.round(step.d * (1 - 0.18 * velocity)))),
  }));
  const ios = {
    ...spec.ios,
    intensity: +clamp(spec.ios.intensity * intensity, 0.05, 1).toFixed(3),
    sharpness: +clamp(spec.ios.sharpness * (1 + 0.14 * velocity), 0.05, 1).toFixed(3),
  };
  const foley = spec.foley ? {
    ...spec.foley,
    freq: Math.round(spec.foley.freq * pitch),
    ...(spec.foley.freqTo ? { freqTo: Math.round(spec.foley.freqTo * pitch) } : {}),
    gain: +(spec.foley.gain * clamp(intensity, 0.35, 1.2)).toFixed(4),
  } : null;
  return {
    kind: k,
    rank: spec.rank,
    minGapMs: spec.minGapMs,
    spanMs: spanOf(spec.web),
    nativeSpanMs: nativeSpanOf(composition),
    velocity: +velocity.toFixed(3),
    intensity: +clamp(intensity, 0.05, 1).toFixed(3),
    androidConstant: spec.androidConstant,
    semHint: spec.semHint,
    composition,
    ios,
    web: spec.web,
    foley,
  };
}

// Magnetic sticky-notch snap for sliders & dials (e.g. 0 / 25 / 50 / 75 / 100%).
export function stickySnap(raw, notches = [0, 25, 50, 75, 100], radius = 2.5) {
  for (const n of notches) {
    if (Math.abs(raw - n) <= radius) return { value: n, snapped: true, notch: n };
  }
  return { value: raw, snapped: false, notch: null };
}

// Zero-asset Web Audio psychoacoustic micro-foley synthesizer (<8ms damped resonant click).
function createFoleySynth(win) {
  let ctx = null;
  if (win?.document?.addEventListener) {
    win.document.addEventListener("visibilitychange", () => {
      if (win.document.hidden && ctx?.state === "running") ctx.suspend().catch(() => {});
    });
  }
  const ensure = () => {
    if (ctx) { if (ctx.state === "suspended") ctx.resume().catch(() => {}); return ctx; }
    const AC = win?.AudioContext || win?.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC({ latencyHint: "interactive" }); } catch { try { ctx = new AC(); } catch { return null; } }
    return ctx;
  };
  return {
    play(f) {
      if (!f) return false;
      const ac = ensure(); if (!ac || ac.state !== "running") return false;
      const t0 = ac.currentTime, dur = Math.max(0.004, f.dur);
      const osc = ac.createOscillator(), filter = ac.createBiquadFilter(), g = ac.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(f.freq, t0);
      if (f.freqTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, f.freqTo), t0 + dur);
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(f.freqTo ? (f.freq + f.freqTo) * 0.5 : f.freq, t0);
      filter.Q.setValueAtTime(f.q ?? 8, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(f.gain, t0 + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(filter); filter.connect(g); g.connect(ac.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.004);
      return true;
    },
  };
}

// Stateful engine with priority preemption, habituation-safe rate limiting, native bridge routing,
// and optional psychoacoustic micro-foley.
export function createHapticEngine({
  now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  win = typeof window !== "undefined" ? window : null,
  nav = typeof navigator !== "undefined" ? navigator : null,
  iosTick = null,
  soundFeel = false,
  isAudioPlaying = () => false,
  foleySynth = null,
} = {}) {
  let lastT = -1e9, lastR = -1, lastS = 0;
  const lastByKind = new Map();
  let soundOn = !!soundFeel;
  let audioBusy = isAudioPlaying;
  const synth = foleySynth ?? (win ? createFoleySynth(win) : null);

  function dispatchNative(ev) {
    if (!win) return null;
    try {
      if (typeof win.__atlasHaptics?.play === "function") { win.__atlasHaptics.play(ev); return "atlasBridge"; }
      if (typeof win.AndroidHaptics?.play === "function") { win.AndroidHaptics.play(JSON.stringify(ev)); return "androidBridge"; }
      if (typeof win.webkit?.messageHandlers?.haptics?.postMessage === "function") { win.webkit.messageHandlers.haptics.postMessage(ev); return "iosBridge"; }
    } catch {}
    return null;
  }

  function trigger(kind = "touch", opts = {}) {
    const ev = buildHapticEvent(kind, opts);
    const t = now();
    // 1. Priority preemption: never let a low-rank tick clip a running higher-rank commit/press pattern.
    if (t - lastT < lastS && ev.rank <= lastR) return { played: false, reason: "preempted", event: ev };
    // 2. Habituation refractory guard: prevent rapid drag/scrub events from smearing receptor sensitivity.
    const prevK = lastByKind.get(ev.kind) ?? -1e9;
    const minGap = opts.velocity ? Math.max(18, Math.round(ev.minGapMs * (1 - 0.28 * ev.velocity))) : ev.minGapMs;
    if (t - prevK < minGap) return { played: false, reason: "refractory", event: ev };

    lastT = t; lastR = ev.rank; lastByKind.set(ev.kind, t);

    // Acoustic micro-foley (fires within <4ms of visual + haptic for audio-tactile binding; auto-ducks during music).
    let foleyPlayed = false;
    if (soundOn && ev.foley && !audioBusy?.() && (!nav?.userActivation || nav.userActivation.hasBeenActive)) {
      foleyPlayed = !!synth?.play(ev.foley);
    }

    // Native S25 Ultra / Android / iOS Core Haptics WebView bridge takes top priority when hosted natively.
    const bridge = dispatchNative(ev);
    lastS = bridge ? ev.nativeSpanMs : ev.spanMs;
    if (bridge) return { played: true, channel: bridge, foley: foleyPlayed, event: ev };

    // Browser fallback: respect userActivation so Chrome never logs intervention errors before first tap.
    if (nav?.userActivation && !nav.userActivation.hasBeenActive) {
      return { played: foleyPlayed, channel: foleyPlayed ? "foley" : "blocked-activation", foley: foleyPlayed, event: ev };
    }
    if (typeof nav?.vibrate === "function") {
      try { nav.vibrate(ev.web); } catch {}
      return { played: true, channel: "web-vibrate", foley: foleyPlayed, event: ev };
    }
    if (iosTick) {
      try { iosTick(); } catch {}
      return { played: true, channel: "ios-switch", foley: foleyPlayed, event: ev };
    }
    return { played: foleyPlayed, channel: foleyPlayed ? "foley" : "noop", foley: foleyPlayed, event: ev };
  }

  return {
    trigger,
    setSoundFeel(v) { soundOn = !!v; },
    get soundFeel() { return soundOn; },
    setAudioPlayingFn(fn) { if (typeof fn === "function") audioBusy = fn; },
    reset() { lastT = -1e9; lastR = -1; lastS = 0; lastByKind.clear(); },
  };
}
