// #150: boolean operations keep curves as curves, unless `{ curves: false }`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  Union, Intersection, Difference, Exclusion, Circle, Square, Rectangle, Ellipse, Triangle, VMobject,
} from "../src/node.ts";

type P = number[];
const curves = { curves: true };
const segs = (m: any): P[][] => m.getSubpaths().flatMap((sp: P[]) =>
  Array.from({ length: Math.floor((sp.length - 1) / 3) }, (_, i) => sp.slice(3 * i, 3 * i + 4)));
const at = ([a, b, c, d]: P[], t: number): P => {
  const s = 1 - t;
  return [0, 1].map((k) => s * s * s * a[k] + 3 * s * s * t * b[k] + 3 * s * t * t * c[k] + t * t * t * d[k]);
};
// Exact area enclosed by the cubics (Green's theorem, Simpson is exact enough at n = 32).
const area = (m: any): number => m.getSubpaths().reduce((sum: number, sp: P[]) => {
  let a = 0;
  for (let i = 0; i + 3 < sp.length; i += 3) {
    let prev = sp[i];
    for (let k = 1; k <= 256; k++) { const q = at(sp.slice(i, i + 4), k / 256); a += prev[0] * q[1] - q[0] * prev[1]; prev = q; }
  }
  return sum + a / 2;
}, 0);
const isLine = ([a, b, c, d]: P[]): boolean => [b, c].every((p) =>
  Math.abs((p[0] - a[0]) * (d[1] - a[1]) - (p[1] - a[1]) * (d[0] - a[0])) < 1e-9);
const close = (a: number, b: number, eps: number, msg = "") => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);
const closed = (m: any) => {
  for (const sp of m.getSubpaths()) {
    assert.equal((sp.length - 1) % 3, 0);
    close(Math.hypot(sp[0][0] - sp[sp.length - 1][0], sp[0][1] - sp[sp.length - 1][1]), 0, 1e-12, "closed");
  }
};

const circle = () => new Circle({ radius: 1 });
const square = () => new Square({ sideLength: 2 }).shift([0.5, 0.5, 0]);
const corner = Math.sqrt(3) / 2;
const has = (m: any, x: number, y: number, eps = 1e-3) =>
  assert.ok(segs(m).some(([a]) => Math.hypot(a[0] - x, a[1] - y) < eps), `no corner at ${x}, ${y}`);

test("curves are the default", () => {
  for (const Op of [Union, Intersection, Difference, Exclusion] as any[]) {
    const m = new Op(circle(), square());
    assert.ok(segs(m).some((s) => !isLine(s)), Op.name);
    assert.deepEqual(m.points, new Op(circle(), square(), curves).points);
    assert.deepEqual(m.points, new Op(circle(), square(), { fillOpacity: 1 }).points);
  }
});

const polygon = { curves: false };
test("with curves: false the result is the same straight polygon as before", () => {
  const u = new Union(circle(), square(), polygon);
  assert.ok(segs(u).every(isLine));
  assert.equal(u._straightPath, true);
  // Digests of the points as they were before the option existed (0.20.0).
  const digest = (m: any) => createHash("sha256").update(JSON.stringify(m.points.map((q: P) =>
    q.map((v) => v.toFixed(9).replace(/^-0\.0+$/, "0.000000000"))))).digest("hex").slice(0, 16);
  assert.deepEqual([Union, Intersection, Difference, Exclusion].map((Op: any) => digest(new Op(circle(), square(), polygon))),
    ["79a21a0fc5f73a16", "12128003b1833e35", "318a2452543e862b", "6481397b1b6e3349"]);
});

test("curves: circle and square give the exact outline, with CE's corners", () => {
  // The circle's cubics are themselves off a true circle by up to 3e-4.
  const results = [
    [new Union(circle(), square(), curves), "union"],
    [new Intersection(circle(), square(), curves), "intersection"],
    [new Difference(circle(), square(), curves), "difference"],
    [new Exclusion(circle(), square(), curves), "exclusion"],
  ] as const;
  for (const [m, name] of results) {
    closed(m);
    has(m, -0.5, corner);
    has(m, corner, -0.5);
    assert.equal(m._straightPath, false, name);
    for (const s of segs(m)) {
      if (isLine(s)) continue;
      for (const t of [0, 0.3, 0.5, 0.9, 1]) close(Math.hypot(...(at(s, t) as [number, number])), 1, 3e-4, name);
    }
  }
  const [u, i, d, x] = results.map(([m]) => Math.abs(area(m)));
  const disc = Math.abs(area(circle()));
  close(u + i, disc + 4, 1e-4, "union + intersection");
  close(d, disc - i, 1e-4, "difference");
  close(x, u - i, 1e-4, "exclusion");
  // The union needs few pieces: the arcs of the circle outside, and 4 sides.
  assert.ok(segs(results[0][0]).length <= 12, String(segs(results[0][0]).length));
});

test("curves: a corner lies on both input curves", () => {
  const a = circle(), b = new Ellipse({ width: 3, height: 1 });
  const i = new Intersection(a, b, curves);
  closed(i);
  // x^2 + y^2 = 1 and x^2/2.25 + 4 y^2 = 1.
  const y = Math.sqrt((1 - 1 / 2.25) / (4 - 1 / 2.25)), x = Math.sqrt(1 - y * y);
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) has(i, sx * x, sy * y);
  const onOutline = (m: any, p: P) => Math.min(...segs(m).flatMap((s) =>
    Array.from({ length: 2001 }, (_, k) => { const q = at(s, k / 2000); return Math.hypot(q[0] - p[0], q[1] - p[1]); })));
  for (const [p] of segs(i)) if (Math.abs(Math.abs(p[1]) - y) < 1e-3) {
    assert.ok(onOutline(a, p) < 1e-3 && onOutline(b, p) < 1e-3, String(p));
  }
});

test("curves: straight inputs stay straight, with the same area as without", () => {
  const a = () => new Square({ sideLength: 2 }), b = () => new Triangle().scale(1.5).shift([0.4, 0.3, 0]);
  for (const Op of [Union, Intersection, Difference, Exclusion] as any[]) {
    const c = new Op(a(), b(), curves), p = new Op(a(), b(), polygon);
    closed(c);
    assert.ok(segs(c).every(isLine));
    assert.equal(c._straightPath, true);
    close(Math.abs(area(c)), Math.abs(area(p)), 1e-9, Op.name);
    assert.equal(c.getSubpaths().length, p.getSubpaths().length);
  }
});

test("curves: shapes that do not meet, contain each other or are equal", () => {
  const far = () => circle().shift([5, 0, 0]);
  const small = () => new Circle({ radius: 0.4 });
  const disc = Math.abs(area(circle())), dot = Math.abs(area(small()));
  assert.equal(new Union(circle(), far(), curves).getSubpaths().length, 2);
  assert.equal(new Intersection(circle(), far(), curves).points.length, 0);
  close(Math.abs(area(new Difference(circle(), far(), curves))), disc, 1e-6);
  const ring = new Difference(circle(), small(), curves);
  assert.equal(ring.getSubpaths().length, 2);
  close(Math.abs(area(ring)), disc - dot, 1e-6, "ring");
  close(Math.abs(area(new Union(circle(), small(), curves))), disc, 1e-6);
  close(Math.abs(area(new Intersection(circle(), small(), curves))), dot, 1e-6);
  close(Math.abs(area(new Union(circle(), circle(), curves))), disc, 1e-6, "itself");
  assert.equal(new Difference(circle(), circle(), curves).points.length, 0);
  assert.equal(new Exclusion(circle(), circle(), curves).points.length, 0);
});

test("curves: an untouched outline comes back as its own curves", () => {
  const c = circle();
  const u = new Union(c, new Square({ sideLength: 0.5 }), curves);
  assert.equal(segs(u).length, segs(c).length);
  const seen = segs(c);
  for (const s of segs(u)) assert.ok(seen.some((o) => [o, [...o].reverse()].some((w) =>
    w.every((p, k) => Math.hypot(p[0] - s[k][0], p[1] - s[k][1]) < 1e-9))));
});

test("curves: tangent circles, shared edges and nearly equal shapes", () => {
  const disc = Math.abs(area(circle()));
  const t = new Union(circle(), circle().shift([2, 0, 0]), curves);
  closed(t);
  close(Math.abs(area(t)), 2 * disc, 1e-4, "tangent");
  const e = new Union(new Square({ sideLength: 2 }), new Square({ sideLength: 2 }).shift([2, 0, 0]), curves);
  close(Math.abs(area(e)), 8, 1e-9, "shared edge");
  assert.equal(e.getSubpaths().length, 1);
  const n = new Difference(circle(), circle().shift([1e-6, 0, 0]), curves);
  close(Math.abs(area(n)), 0, 1e-3, "nearly equal");
  const cap = new Union(new Rectangle({ width: 4, height: 2 }), circle().shift([2, 0, 0]), curves);
  close(Math.abs(area(cap)), 8 + disc / 2, 1e-4, "cap");
});

test("curves: several shapes, holes and separate parts all count", () => {
  const ring = new Difference(circle(), new Circle({ radius: 0.5 }), curves);
  const bar = () => new Rectangle({ width: 4, height: 0.2 });
  const cut = new Intersection(ring, bar(), curves);
  assert.equal(cut.getSubpaths().length, 2, "a bar across a ring meets it twice");
  const pair = new Union(circle(), circle().shift([5, 0, 0]), curves);
  assert.equal(new Difference(pair, new Rectangle({ width: 14, height: 0.2 }), curves).getSubpaths().length, 4);
  const three = new Union(circle(), circle().shift([1, 0, 0]), circle().shift([2, 0, 0]), curves);
  assert.equal(three.getSubpaths().length, 1);
  assert.ok(segs(three).every((s) => !isLine(s)));
  const letter = new VMobject();
  for (const m of [new Ellipse({ width: 2, height: 3 }), new Ellipse({ width: 1, height: 2 })]) letter.appendBezierPoints(m.points);
  const slashed = new Difference(letter, new Rectangle({ width: 0.05, height: 9 }), curves);
  assert.equal(slashed.getSubpaths().length, 2, "an O with a hole, cut down the middle");
});

test("curves: style options work as before", () => {
  const u = new Union(circle(), square(), { curves: true, fillColor: "#FF0000", fillOpacity: 0.5, strokeWidth: 3 });
  assert.equal(u.fillOpacity, 0.5);
  assert.equal(u.strokeWidth, 3);
  assert.throws(() => new Union(circle(), curves as any));
});

test("curves: areas add up for 250 random pairs", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const shape = (): VMobject => {
    const k = Math.floor(rnd() * 4);
    const m = k === 0 ? new Circle({ radius: 0.4 + rnd() }) : k === 1 ? new Ellipse({ width: 0.5 + 2 * rnd(), height: 0.5 + rnd() })
      : k === 2 ? new Rectangle({ width: 0.5 + 2 * rnd(), height: 0.5 + rnd() }) : new Triangle().scale(0.5 + rnd());
    return m.rotate(rnd() * 6).shift([rnd() * 1.6 - 0.8, rnd() * 1.6 - 0.8, 0]) as VMobject;
  };
  for (let n = 0; n < 250; n++) {
    const a = shape(), b = shape();
    const A = Math.abs(area(a)), B = Math.abs(area(b));
    const [u, i, d, x] = [Union, Intersection, Difference, Exclusion].map((Op: any) => {
      const m = new Op(a, b, curves);
      closed(m);
      return Math.abs(area(m));
    });
    close(u + i, A + B, 2e-3, `pair ${n} union`);
    close(d, A - i, 2e-3, `pair ${n} difference`);
    close(x, u - i, 2e-3, `pair ${n} exclusion`);
  }
});
