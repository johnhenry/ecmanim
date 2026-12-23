// #177: property tests for the Bezier helpers (src/core/math/bezier.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, unit, interior, coord, point, cubic, orderedPair, distance } from "./_strategies.ts";
import {
  bezier, splitBezier, subdivideBezier, partialBezier, straightControlPoints, bezierRemap,
  interpolate, mid, inverseInterpolate, matchInterpolate, integerInterpolate,
} from "../src/core/math/bezier.ts";

// Coordinates are within +-100, so 1e-9 is about 1e-11 relative.
const EPS = 1e-9;
const at = (c: number[][], t: number): number[] => bezier(c[0], c[1], c[2], c[3], t);
const close = (a: number[], b: number[], what: string, eps = EPS): void => {
  assert.ok(distance(a, b) <= eps, `${what}: ${JSON.stringify(a)} vs ${JSON.stringify(b)} (off by ${distance(a, b)})`);
};

test("bezier: the curve starts on its first anchor and ends on its last", async () => {
  await check(fc.property(cubic(), (c) => {
    close(at(c, 0), c[0], "t = 0", 0);
    close(at(c, 1), c[3], "t = 1", 0);
  }));
});

test("bezier: every point lies inside the bounding box of the control points", async () => {
  await check(fc.property(cubic(), unit(), (c, t) => {
    const p = at(c, t);
    for (let k = 0; k < 3; k++) {
      const lo = Math.min(...c.map((q) => q[k])), hi = Math.max(...c.map((q) => q[k]));
      assert.ok(p[k] >= lo - EPS && p[k] <= hi + EPS, `axis ${k}: ${p[k]} outside [${lo}, ${hi}]`);
    }
  }));
});

test("bezier: reversing the control points reverses the parameter", async () => {
  await check(fc.property(cubic(), unit(), (c, t) => {
    close(at([...c].reverse(), t), at(c, 1 - t), "reversed");
  }));
});

test("splitBezier: the halves join, keep the ends, and trace the same curve", async () => {
  await check(fc.property(cubic(), unit(), unit(), (c, t, s) => {
    const out = splitBezier(c, t);
    assert.equal(out.length, 8);
    const left = out.slice(0, 4), right = out.slice(4);
    close(left[0], c[0], "left starts on the first anchor", 0);
    close(right[3], c[3], "right ends on the last anchor", 0);
    close(left[3], right[0], "the halves share the split point", 0);
    close(left[3], at(c, t), "the split point is on the curve");
    close(at(left, s), at(c, s * t), "left half");
    close(at(right, s), at(c, t + s * (1 - t)), "right half");
  }));
});

test("splitBezier does not mutate or alias its input", async () => {
  await check(fc.property(cubic(), unit(), (c, t) => {
    const before = JSON.stringify(c);
    const out = splitBezier(c, t);
    out[0][0] += 1; out[7][0] += 1;
    assert.equal(JSON.stringify(c), before);
  }));
});

test("subdivideBezier: n pieces that join end to end and each trace their share of the curve", async () => {
  await check(fc.property(cubic(), fc.integer({ min: 1, max: 12 }), unit(), (c, n, s) => {
    const out = subdivideBezier(c, n);
    assert.equal(out.length, 4 * n);
    close(out[0], c[0], "starts on the first anchor");
    close(out[out.length - 1], c[3], "ends on the last anchor");
    for (let k = 0; k < n; k++) {
      const piece = out.slice(4 * k, 4 * k + 4);
      if (k > 0) close(piece[0], out[4 * k - 1], `piece ${k} starts where piece ${k - 1} ends`);
      close(at(piece, s), at(c, (k + s) / n), `piece ${k} of ${n}`, 1e-8);
    }
  }));
});

test("partialBezier: the sub-curve over [t0, t1] starts and ends on the curve and traces it", async () => {
  await check(fc.property(cubic(), orderedPair(1e-3), unit(), (c, [t0, t1], s) => {
    const part = partialBezier(c[0], c[1], c[2], c[3], t0, t1);
    assert.equal(part.length, 4);
    close(part[0], at(c, t0), "start", 1e-8);
    close(part[3], at(c, t1), "end", 1e-8);
    close(at(part, s), at(c, t0 + s * (t1 - t0)), "inside", 1e-8);
  }));
});

test("partialBezier over the whole range is the curve itself", async () => {
  await check(fc.property(cubic(), (c) => {
    const part = partialBezier(c[0], c[1], c[2], c[3], 0, 1);
    for (let i = 0; i < 4; i++) close(part[i], c[i], `control point ${i}`);
  }));
});

test("straightControlPoints: the cubic is the straight segment, at constant speed", async () => {
  await check(fc.property(point(), point(), unit(), (a, b, t) => {
    const [h1, h2] = straightControlPoints(a, b);
    close(bezier(a, h1, h2, b, t), interpolate(a, b, t), "on the segment");
  }));
});

test("bezierRemap: asks for more curves, gets exactly that many, tracing the same path", async () => {
  await check(fc.property(fc.array(cubic(), { minLength: 1, maxLength: 5 }), fc.integer({ min: 0, max: 12 }), (curves, extra) => {
    const wanted = curves.length + extra;
    const out = bezierRemap(curves, wanted);
    assert.equal(out.length, wanted);
    for (const c of out) assert.equal(c.length, 4);
    close(out[0][0], curves[0][0], "first point");
    close(out[out.length - 1][3], curves[curves.length - 1][3], "last point");
  }));
  // Asking for fewer returns the curves unchanged (a copy).
  await check(fc.property(fc.array(cubic(), { minLength: 2, maxLength: 5 }), (curves) => {
    const out = bezierRemap(curves, curves.length - 1);
    assert.deepEqual(out, curves);
    assert.notEqual(out[0], curves[0]);
  }));
});

test("interpolate: ends, midpoint, and points agree with scalars per axis", async () => {
  await check(fc.property(coord(), coord(), unit(), (a, b, alpha) => {
    assert.ok(interpolate(a, b, 0) === a, "alpha 0");
    assert.ok(interpolate(a, b, 1) === b, "alpha 1");
    const y = interpolate(a, b, alpha);
    assert.ok(y >= Math.min(a, b) - EPS && y <= Math.max(a, b) + EPS, `${y} outside [${a}, ${b}]`);
    assert.ok(Math.abs(interpolate(a, b, 0.5) - mid(a, b)) < EPS);
  }));
  await check(fc.property(point(), point(), unit(), (a, b, alpha) => {
    const p = interpolate(a, b, alpha);
    for (let k = 0; k < 3; k++) assert.ok(p[k] === interpolate(a[k], b[k], alpha), `axis ${k}`);
    close(mid(a, b), interpolate(a, b, 0.5), "mid");
  }));
});

test("inverseInterpolate undoes interpolate, and matchInterpolate maps ends to ends", async () => {
  const apart = fc.tuple(coord(), coord()).filter(([a, b]) => Math.abs(a - b) > 1e-3);
  await check(fc.property(apart, unit(), ([a, b], alpha) => {
    assert.ok(Math.abs(inverseInterpolate(a, b, interpolate(a, b, alpha)) - alpha) < 1e-9, `alpha ${alpha} for [${a}, ${b}]`);
  }));
  await check(fc.property(apart, apart, unit(), ([a, b], [c, d], alpha) => {
    assert.ok(Math.abs(matchInterpolate(c, d, a, b, a) - c) < EPS);
    assert.ok(Math.abs(matchInterpolate(c, d, a, b, b) - d) < EPS);
    const y = matchInterpolate(c, d, a, b, interpolate(a, b, alpha));
    assert.ok(Math.abs(y - interpolate(c, d, alpha)) < 1e-6, `${y} vs ${interpolate(c, d, alpha)}`);
  }));
});

test("integerInterpolate: an index in [start, end) and a residue in [0, 1) that rebuild the value", async () => {
  // Ranges from 0 up, which is how it is used (an index into a list). It
  // truncates toward zero, as CE's int() does, so a range that crosses zero
  // does not floor.
  const range = fc.tuple(fc.integer({ min: 0, max: 50 }), fc.integer({ min: 1, max: 50 })).map(([start, len]) => [start, start + len] as const);
  await check(fc.property(range, interior(1e-6), ([start, end], alpha) => {
    const [index, residue] = integerInterpolate(start, end, alpha);
    assert.ok(Number.isInteger(index));
    assert.ok(residue >= 0 && residue < 1, `residue ${residue}`);
    assert.ok(index >= start && index < end, `index ${index} for [${start}, ${end})`);
    // index + residue is the interpolated value. The two are computed
    // separately, so right at an integer they can land on opposite sides of it.
    const off = Math.abs(index + residue - interpolate(start, end, alpha));
    assert.ok(off < 1e-9 || Math.abs(off - 1) < 1e-9, `index ${index} + residue ${residue} vs ${interpolate(start, end, alpha)}`);
  }));
  await check(fc.property(range, ([start, end]) => {
    assert.deepEqual(integerInterpolate(start, end, 0), [start, 0]);
    assert.deepEqual(integerInterpolate(start, end, 1), [end - 1, 1]);
    assert.deepEqual(integerInterpolate(start, end, -1), [start, 0]);
    assert.deepEqual(integerInterpolate(start, end, 2), [end - 1, 1]);
  }));
});
