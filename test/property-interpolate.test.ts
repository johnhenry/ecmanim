// #177: property tests for interpolate() (src/animation/interpolate.ts), which maps a number from one range to another.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, coord, interior, unit } from "./_strategies.ts";
import { interpolate, type Extrapolation } from "../src/animation/interpolate.ts";

/** Knots that go up by 0.1 to 10 each, with a value for each. */
const ranges = () => fc.tuple(coord(), fc.array(fc.tuple(fc.double({ min: 0.1, max: 10, noNaN: true }), coord()), { minLength: 1, maxLength: 6 }), coord())
  .map(([start, steps, first]) => {
    const input = [start], output = [first];
    for (const [by, value] of steps) { input.push(input[input.length - 1] + by); output.push(value); }
    return { input, output, last: input.length - 1 };
  });
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const both = (how: Extrapolation) => ({ extrapolateLeft: how, extrapolateRight: how });

test("it hits every knot, and lies between two knots in between", async () => {
  await check(fc.property(ranges(), unit(), fc.nat(), ({ input, output, last }, t, pick) => {
    input.forEach((x, i) => near(interpolate(x, input, output), output[i]));
    const i = pick % last, y = interpolate(input[i] + t * (input[i + 1] - input[i]), input, output);
    near(y, output[i] + t * (output[i + 1] - output[i]));
    assert.ok(y >= Math.min(output[i], output[i + 1]) - 1e-6 && y <= Math.max(output[i], output[i + 1]) + 1e-6);
  }));
});

test("outside: clamp gives the end, identity the input, extend goes on straight, wrap begins again", async () => {
  await check(fc.property(ranges(), interior(1e-2), fc.integer({ min: 1, max: 3 }), ({ input, output, last }, t, turns) => {
    const width = input[last] - input[0], away = t * width;
    for (const [side, end, near2] of [[-1, 0, 1], [1, last, last - 1]] as const) {
      const x = input[end] + side * away;
      assert.equal(interpolate(x, input, output, both("clamp")), output[end]);
      assert.equal(interpolate(x, input, output, both("identity")), x);
      const slope = (output[end] - output[near2]) / (input[end] - input[near2]);
      near(interpolate(x, input, output), output[end] + slope * side * away, 1e-6 * Math.max(1, Math.abs(slope * away)));
    }
    const inside = input[0] + away;
    for (const by of [turns, -turns]) near(interpolate(inside + by * width, input, output, both("wrap")), interpolate(inside, input, output), 1e-6);
  }));
});

test("inside, the way of going on outside does not matter, and an easing keeps the knots", async () => {
  await check(fc.property(ranges(), interior(1e-6), ({ input, output, last }, t) => {
    const x = input[0] + t * (input[last] - input[0]), plain = interpolate(x, input, output);
    for (const how of ["clamp", "identity", "wrap", "extend"] as const) assert.equal(interpolate(x, input, output, both(how)), plain);
    input.forEach((k, i) => near(interpolate(k, input, output, { easing: (u) => u * u * u }), output[i]));
  }));
});

test("ranges of different length, too short ones, and ones that do not go up are refused", async () => {
  await check(fc.property(ranges(), fc.nat(), ({ input, output, last }, pick) => {
    assert.throws(() => interpolate(0, input, output.slice(1)), /same length/);
    assert.throws(() => interpolate(0, input.slice(0, 1), output.slice(0, 1)), /at least 2/);
    const i = pick % last, flat = [...input];
    flat[i + 1] = flat[i];
    assert.throws(() => interpolate(0, flat, output), /strictly monotonically increasing/);
    assert.throws(() => interpolate(0, [...input].reverse(), output), /strictly monotonically increasing/);
  }));
});
