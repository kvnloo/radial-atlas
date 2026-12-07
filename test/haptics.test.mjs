import test from "node:test";
import assert from "node:assert/strict";
import {
  HAPTIC_VOCAB, ANDROID_CONSTANTS, SEM_HINTS,
  buildHapticEvent, stickySnap, createHapticEngine,
} from "../src/ui/haptics.js";

const S25_PRIMITIVES = new Set([
  "CLICK", "TICK", "LOW_TICK", "THUD", "SPIN", "QUICK_RISE", "SLOW_RISE", "QUICK_FALL",
]);

test("HAPTIC_VOCAB covers all 15 tactile intents within S25 Ultra HAL bounds", () => {
  const keys = Object.keys(HAPTIC_VOCAB);
  assert.ok(keys.length >= 15);
  for (const kind of keys) {
    const ev = buildHapticEvent(kind, { velocity: 0.6, intensity: 1 });
    assert.equal(ev.kind, kind);
    assert.ok(ev.composition.length >= 1 && ev.composition.length <= 10, `${kind} composition fits S25 max 10`);
    for (let i = 0; i < ev.composition.length; i++) {
      const step = ev.composition[i];
      assert.ok(S25_PRIMITIVES.has(step.primitive), `${kind} uses S25-supported primitive ${step.primitive}`);
      assert.ok(step.scale >= 0.05 && step.scale <= 1.0, `${kind} scale clamped`);
      assert.ok(step.delayMs >= 0 && step.delayMs <= 1000, `${kind} delay within primitiveDelayMax`);
      if (step.primitive === "THUD") {
        assert.equal(i, ev.composition.length - 1, `${kind}: THUD (300ms on S25) must be final primitive so trailing ticks never fire 300ms late`);
      }
    }
    assert.ok(Object.values(ANDROID_CONSTANTS).includes(ev.androidConstant), `${kind} uses documented Android constant`);
    assert.ok(Object.values(SEM_HINTS).includes(ev.semHint), `${kind} has valid SemHaptic hint`);
    assert.ok(ev.ios.intensity >= 0.05 && ev.ios.intensity <= 1);
    assert.ok(ev.ios.sharpness >= 0.05 && ev.ios.sharpness <= 1);
  }
  assert.equal(buildHapticEvent("tick").kind, "micro");
  assert.equal(buildHapticEvent("cancel").kind, "release");
});

test("velocity scaling sharpens timing and raises pitch/intensity within safe bounds", () => {
  const slow = buildHapticEvent("detent", { velocity: 0 });
  const fast = buildHapticEvent("detent", { velocity: 1 });
  assert.ok(fast.composition[0].scale > slow.composition[0].scale);
  assert.ok(fast.foley.freq > slow.foley.freq);
  assert.ok(fast.ios.sharpness > slow.ios.sharpness);
});

test("stickySnap pulls magnetically to preset notches without distorting values outside radius", () => {
  assert.deepEqual(stickySnap(24.1), { value: 25, snapped: true, notch: 25 });
  assert.deepEqual(stickySnap(52.0), { value: 50, snapped: true, notch: 50 });
  assert.deepEqual(stickySnap(37.4), { value: 37.4, snapped: false, notch: null });
  assert.deepEqual(stickySnap(98.2), { value: 100, snapped: true, notch: 100 });
});

test("priority preemption protects keep/press from being clipped by lower-rank ticks", () => {
  let t = 1000;
  const vibs = [];
  const eng = createHapticEngine({
    now: () => t,
    win: {},
    nav: { vibrate: (p) => vibs.push(p), userActivation: { hasBeenActive: true } },
  });
  const r1 = eng.trigger("keep");
  assert.equal(r1.played, true);
  t += 20;
  const r2 = eng.trigger("micro");
  assert.equal(r2.played, false);
  assert.equal(r2.reason, "preempted");
  // Higher-rank error can still preempt a lower-rank touch immediately
  t += 300;
  assert.equal(eng.trigger("touch").played, true);
  t += 5;
  assert.equal(eng.trigger("error").played, true);
  assert.equal(vibs.length, 3);
});

test("habituation refractory guard prevents rapid same-kind buzz smearing", () => {
  let t = 500;
  const eng = createHapticEngine({
    now: () => t,
    win: {},
    nav: { vibrate: () => {}, userActivation: { hasBeenActive: true } },
  });
  assert.equal(eng.trigger("micro").played, true);
  t += 10;
  assert.equal(eng.trigger("micro").played, false);
  t += 40;
  assert.equal(eng.trigger("micro").played, true);
});

test("native AndroidHaptics, iOS Core Haptics, and auto-ducked micro-foley dispatch cleanly", () => {
  let t = 1000;
  const androidCalls = [], iosCalls = [], foleyCalls = [];
  let playing = false;

  const aEng = createHapticEngine({
    now: () => (t += 300),
    win: { AndroidHaptics: { play: (s) => androidCalls.push(JSON.parse(s)) } },
    nav: { userActivation: { hasBeenActive: true } },
    soundFeel: true,
    isAudioPlaying: () => playing,
    foleySynth: { play: (f) => { foleyCalls.push(f); return true; } },
  });
  const res1 = aEng.trigger("drillIn");
  assert.equal(res1.channel, "androidBridge");
  assert.equal(res1.foley, true);
  assert.equal(androidCalls.length, 1);
  assert.equal(androidCalls[0].androidConstant, ANDROID_CONSTANTS.TOGGLE_ON);

  // Micro-foley automatically ducks while music is playing
  playing = true;
  const res2 = aEng.trigger("drillOut");
  assert.equal(res2.channel, "androidBridge");
  assert.equal(res2.foley, false);
  assert.equal(foleyCalls.length, 1);

  // iOS WKWebView messageHandler bridge
  const iEng = createHapticEngine({
    now: () => (t += 300),
    win: { webkit: { messageHandlers: { haptics: { postMessage: (ev) => iosCalls.push(ev) } } } },
    nav: { userActivation: { hasBeenActive: true } },
  });
  const res3 = iEng.trigger("press");
  assert.equal(res3.channel, "iosBridge");
  // Native bridge preemption respects full S25 primitive duration (e.g. THUD = 300ms)
  let t2 = 1000;
  const nCalls = [];
  const nEng = createHapticEngine({
    now: () => t2,
    win: { AndroidHaptics: { play: (s) => nCalls.push(JSON.parse(s)) } },
    nav: { userActivation: { hasBeenActive: true } },
  });
  assert.equal(nEng.trigger("press").played, true); // CLICK(20) + 14 + THUD(300) + 16 = 350ms nativeSpanMs
  t2 += 120;
  assert.equal(nEng.trigger("micro").played, false, "lower-rank micro must not clip running 300ms S25 THUD");
  t2 += 260;
  assert.equal(nEng.trigger("micro").played, true);
  assert.equal(nCalls.length, 2);
});
