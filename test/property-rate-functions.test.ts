// #177: property tests for the rate functions (src/animation/rate_functions.ts).
// Each property is stated for the functions it is true of, by name; a function
// left out of a list is left out on purpose (the comment says why).

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, unit, orderedPair, same } from "./_strategies.ts";
import * as R from "../src/animation/rate_functions.ts";

type Rate = (t: number) => number;
const pick = (names: string[]): Array<[string, Rate]> => names.map((name) => {
  const fn = R.RATE_FUNCTIONS[name];
  assert.equal(typeof fn, "function", `RATE_FUNCTIONS.${name}`);
  return [name, fn];
});
const rateOf = (names: string[]) => fc.constantFrom(...pick(names));

const FAMILIES = ["Sine", "Quad", "Cubic", "Quart", "Quint", "Expo", "Circ", "Back", "Elastic", "Bounce"];
const EASES = FAMILIES.flatMap((f) => [`easeIn${f}`, `easeOut${f}`, `easeInOut${f}`]);

// Go from 0 to 1.
const ZERO_TO_ONE = [
  "linear", "smooth", "rushInto", "rushFrom", "slowInto", "doubleSmooth",
  "smoothstep", "smootherstep", "smoothererstep", "runningStart", "overshoot", "lingering",
  ...EASES,
];
// Return to 0.
const THERE_AND_BACK = ["thereAndBack", "thereAndBackWithPause", "wiggle"];
// Never leave [0, 1] and never go backwards. Back, Elastic, runningStart and
// overshoot leave the interval by design; Bounce stays inside but is not monotonic.
const MONOTONE = [
  "linear", "smooth", "rushInto", "rushFrom", "slowInto", "doubleSmooth",
  "smoothstep", "smootherstep", "smoothererstep", "lingering", "exponentialDecay",
  ...["Sine", "Quad", "Cubic", "Quart", "Quint", "Expo", "Circ"].flatMap((f) => [`easeIn${f}`, `easeOut${f}`, `easeInOut${f}`]),
];
const IN_UNIT_RANGE = [...MONOTONE, "easeInBounce", "easeOutBounce", "easeInOutBounce", "thereAndBack", "thereAndBackWithPause"];

const EPS = 1e-9;

test("every name in the lists is a registered rate function, and every registered one is in a list", async () => {
  const listed = new Set([...ZERO_TO_ONE, ...THERE_AND_BACK, "exponentialDecay"]);
  assert.deepEqual(Object.keys(R.RATE_FUNCTIONS).filter((name) => !listed.has(name)), []);
});

test("endpoints: f(0) = 0 and f(1) = 1", async () => {
  for (const [name, f] of pick(ZERO_TO_ONE)) {
    assert.ok(Math.abs(f(0)) < EPS, `${name}(0) = ${f(0)}`);
    assert.ok(Math.abs(f(1) - 1) < EPS, `${name}(1) = ${f(1)}`);
  }
  for (const [name, f] of pick(THERE_AND_BACK)) {
    assert.ok(Math.abs(f(0)) < EPS, `${name}(0) = ${f(0)}`);
    assert.ok(Math.abs(f(1)) < EPS, `${name}(1) = ${f(1)}`);
  }
  // exponentialDecay starts at 0 and stops short of 1 by exp(-1 / halfLife).
  assert.equal(R.exponentialDecay(0), 0);
  assert.ok(Math.abs(R.exponentialDecay(1) - (1 - Math.exp(-10))) < EPS);
});

test("every rate function is finite on [0, 1]", async () => {
  await check(fc.property(rateOf(Object.keys(R.RATE_FUNCTIONS)), unit(), ([name, f], t) => {
    assert.ok(Number.isFinite(f(t)), `${name}(${t}) = ${f(t)}`);
  }));
});

test("range: the non-overshooting functions stay in [0, 1]", async () => {
  await check(fc.property(rateOf(IN_UNIT_RANGE), unit(), ([name, f], t) => {
    const y = f(t);
    assert.ok(y >= -EPS && y <= 1 + EPS, `${name}(${t}) = ${y}`);
  }));
});

test("monotonic: the plain easings never go backwards", async () => {
  await check(fc.property(rateOf(MONOTONE), orderedPair(0), ([name, f], [a, b]) => {
    assert.ok(f(a) <= f(b) + EPS, `${name}(${a}) = ${f(a)} > ${name}(${b}) = ${f(b)}`);
  }));
});

test("easeOut is easeIn mirrored: out(t) = 1 - in(1 - t)", async () => {
  await check(fc.property(fc.constantFrom(...FAMILIES), unit(), (family, t) => {
    const easeIn = R.RATE_FUNCTIONS[`easeIn${family}`], easeOut = R.RATE_FUNCTIONS[`easeOut${family}`];
    assert.ok(Math.abs(easeOut(t) - (1 - easeIn(1 - t))) < 1e-7, `${family} at ${t}: ${easeOut(t)} vs ${1 - easeIn(1 - t)}`);
  }));
});

test("easeInOut is point-symmetric about (1/2, 1/2): f(t) + f(1 - t) = 1", async () => {
  // easeInOutExpo and easeInOutElastic are left out: see the next two tests.
  const symmetric = ["smooth", "doubleSmooth", "smoothstep", "smootherstep", "smoothererstep", "linear", ...FAMILIES.filter((f) => f !== "Expo" && f !== "Elastic").map((f) => `easeInOut${f}`)];
  await check(fc.property(rateOf(symmetric), unit(), ([name, f], t) => {
    assert.ok(Math.abs(f(t) + f(1 - t) - 1) < 1e-7, `${name} at ${t}: ${f(t)} + ${f(1 - t)}`);
  }));
});

test("the Expo easings step at their flat end (the standard Penner formulas, as CE): pinned, not a law", () => {
  // 2^(10t - 10) is 2^-10 at t = 0, not 0; the functions special-case the end
  // point itself, so there is a step right next to it.
  const tiny = Number.MIN_VALUE;
  assert.equal(R.easeInExpo(0), 0);
  assert.equal(R.easeInExpo(tiny), 2 ** -10);
  assert.equal(R.easeOutExpo(1), 1);
  assert.equal(R.easeOutExpo(1 - Number.EPSILON / 2), 1 - 2 ** -10);
  assert.equal(R.easeInOutExpo(0), 0);
  assert.equal(R.easeInOutExpo(tiny), 2 ** -11);
  assert.equal(R.easeInOutExpo(1), 1);
  assert.equal(R.easeInOutExpo(1 - Number.EPSILON / 2), 1 - 2 ** -11);
});

test("easeInOutExpo and easeInOutElastic are point-symmetric away from their two end points", async () => {
  // easeInOutElastic has the same kind of step: 2^-11 times a sine, about 8.5e-5.
  assert.ok(Math.abs(R.easeInOutElastic(Number.MIN_VALUE)) > 5e-5);
  await check(fc.property(fc.constantFrom(R.easeInOutExpo, R.easeInOutElastic), fc.double({ min: 1e-12, max: 1 - 1e-12, noNaN: true }), (f, t) => {
    assert.ok(Math.abs(f(t) + f(1 - t) - 1) < 1e-7, `at ${t}`);
  }));
});

test("thereAndBack and thereAndBackWithPause are mirror-symmetric about t = 1/2 and peak at 1", async () => {
  // t and 1 - t are not exact mirrors in floating point, and smooth() is
  // steep in the middle (slope 2.5 there, times the 2x-3x rescale).
  await check(fc.property(unit(), (t) => {
    assert.ok(Math.abs(R.thereAndBack(t) - R.thereAndBack(1 - t)) < 1e-9, `thereAndBack at ${t}`);
    assert.ok(Math.abs(R.thereAndBackWithPause(t) - R.thereAndBackWithPause(1 - t)) < 1e-9, `thereAndBackWithPause at ${t}`);
  }));
  assert.equal(R.thereAndBack(0.5), 1);
  assert.equal(R.thereAndBackWithPause(0.5), 1);
});

test("unitInterval clamps to [0, 1] and zero clamps to >= 0, leaving in-range values alone", async () => {
  await check(fc.property(rateOf(Object.keys(R.RATE_FUNCTIONS)), unit(), ([name, f], t) => {
    const y = f(t), clamped = R.unitInterval(f)(t), floored = R.zero(f)(t);
    assert.ok(clamped >= 0 && clamped <= 1, `unitInterval(${name})(${t}) = ${clamped}`);
    assert.ok(floored >= 0, `zero(${name})(${t}) = ${floored}`);
    if (y >= 0 && y <= 1) assert.ok(same(clamped, y), `unitInterval(${name})(${t})`);
    if (y >= 0) assert.ok(same(floored, y), `zero(${name})(${t})`);
  }));
});

test("squishRateFunc(f, a, b) holds f(0) before a, f(1) after b, and runs f across [a, b]", async () => {
  await check(fc.property(rateOf(ZERO_TO_ONE), orderedPair(1e-3), unit(), ([name, f], [a, b], t) => {
    const squished = R.squishRateFunc(f, a, b);
    const y = squished(t);
    if (t < a) assert.equal(y, f(0), `${name} before a`);
    else if (t > b) assert.equal(y, f(1), `${name} after b`);
    else assert.equal(y, f((t - a) / (b - a)), `${name} inside`);
    assert.equal(squished(a), f(0));
    assert.equal(squished(b), f(1));
  }));
});

test("notQuiteThere(f, p) is f scaled by p", async () => {
  await check(fc.property(rateOf(ZERO_TO_ONE), unit(), unit(), ([name, f], p, t) => {
    assert.equal(R.notQuiteThere(f, p)(t), f(t) * p, name);
  }));
});

test("smooth, smoothstep and friends are clamped outside [0, 1]", async () => {
  await check(fc.property(fc.constantFrom(R.smooth, R.smoothstep, R.smootherstep, R.smoothererstep), fc.double({ min: -1e6, max: 1e6, noNaN: true }), (f, t) => {
    if (t <= 0) assert.equal(f(t), 0);
    if (t >= 1) assert.equal(f(t), 1);
  }));
});
