// Transform between shapes with several outlines: both sides get the same
// outlines in the same order, so that the last frame is the target.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { ApplyMethod, Transform } from "../src/animation/Animation.ts";
import { TransformAnimations } from "../src/animation/transform_extra.ts";
import { Annulus } from "../src/mobject/geometry.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { VMobject } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { createCanvas } from "@napi-rs/canvas";
import { Camera, CanvasRenderer } from "../src/node.ts";

before(async () => { await loadVectorFont(); await initMathTex(); });

const glyph = (m: any): any => m.getFamily().find((p: any) => p.points.length);
/** The outlines as places and sizes, without those that are a single point. */
const outlines = (m: any): string[] => m.getSubpaths()
  .map((path: number[][]) => [0, 1].flatMap((k) => [Math.min, Math.max].map((f) => f(...path.map((p) => p[k])).toFixed(5) as any * 1)))
  .filter(([x0, x1, y0, y1]: number[]) => x1 > x0 || y1 > y0).map(String).sort();
const pairs: Array<[string, () => any, () => any]> = [
  ...["8a", "a8", "ig", "gi", "%B", "B%", "oi", "8l"].map(([a, b]): [string, () => any, () => any] => [`${a} to ${b}`, () => glyph(new Text(a)), () => glyph(new Text(b))]),
  ["phi to =", () => glyph(new MathTex("\\phi")), () => glyph(new MathTex("="))],
];

for (const [name, from, to] of pairs) {
  test(`${name}: starts as the one and ends as the other`, () => {
    const a = from(), b = to(), start = outlines(a), end = outlines(b);
    const t = new Transform(a, b, { rateFunc: (x: number) => x }).begin();
    t.interpolate(0);
    assert.deepEqual(outlines(a), start);
    assert.deepEqual(t.startCopy.subpathStarts, t.targetCopy.subpathStarts);
    t.finish();
    assert.deepEqual(outlines(a), end);
    assert.deepEqual(outlines(b), end, "the target is not touched");
  });
}

test("a word into a ring", () => {
  const word = new Text("hi"), ring = new Annulus();
  new Transform(word, ring).begin().finish();
  const seen = word.getFamily().filter((m: any) => m.points.length && m.fillOpacity > 0);
  assert.deepEqual([...new Set(seen.flatMap(outlines))].sort(), outlines(ring));
});

test("the same number of points in all, but not in each outline", () => {
  const shape = (...sides: number[]) => {
    const m = new VMobject();
    sides.forEach((n, k) => { m.startNewPath([3 * k, 0, 0]); for (let i = 1; i <= n; i++) m.addLineTo([3 * k + Math.sin(i), i, 0]); });
    return m;
  };
  const a = shape(2, 5), b = shape(5, 2), end = outlines(b);
  new Transform(a, b).begin().finish();
  assert.deepEqual(outlines(a), end);
});

test("ApplyMethod and TransformAnimations", () => {
  const a = glyph(new Text("i")), g = glyph(new Text("g")), end = outlines(g);
  const method = new ApplyMethod(a, "become", g);
  method.begin().finish();
  assert.deepEqual(outlines(a), end);
  const i = glyph(new Text("i"));
  const both = new TransformAnimations(new ApplyMethod(i, "shift", [1, 0, 0]), new ApplyMethod(g, "shift", [0, 0, 0]));
  both.begin().finish();
  assert.deepEqual(outlines(i), end);
});

// How much is filled: the outer outlines less the holes (glyphs, so no outline crosses itself at the ends).
const filled = (m: any): number => {
  const camera = new Camera({ pixelWidth: 80, pixelHeight: 80, frameWidth: 6, frameHeight: 6 }), canvas = createCanvas(80, 80);
  new CanvasRenderer(canvas.getContext("2d") as any, camera).renderScene([m]);
  const { data } = canvas.getContext("2d").getImageData(0, 0, 80, 80);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] > 127) n++;
  return n;
};
const big = (s: string): any => { const t = new Text(s, { fontSize: 3 }); return t.scale(4 / t.getHeight()).moveTo([0, 0, 0]); };

for (const set of ["04689", "abdegopq", "ABDOPQR", "ij%8oB"]) {
  test(`half way between the glyphs ${set} there is still a shape: holes meet holes`, () => {
    const thin: string[] = [];
    for (const a of set) for (const b of set) {
      if (a === b) continue;
      const from = big(a), to = big(b), ends = (filled(from) + filled(to)) / 2;
      new Transform(from, to, { rateFunc: (x: number) => x }).begin().interpolate(0.5);
      if (filled(from) < 0.4 * ends) thin.push(a + b);
    }
    assert.deepEqual(thin, []);
  });
}

test("the order of outlines: as given, unless a hole meets an outside or a turned order fits far better", () => {
  const ring = (x: number, r: number, hole = false): number[][] => {
    const path = [0, 1, 2, 3, 4].map((k) => [x + r * Math.cos((k * Math.PI) / 2), r * Math.sin((k * Math.PI) / 2), 0]);
    return hole ? path.reverse() : path;
  };
  const outer = ring(0, 2), hole = ring(0, 1, true), [p, q, r] = [0, 5, 10].map((x) => ring(x, 1)), point = [[0, 0, 0]];
  const order = (a: number[][][], b: number[][][]) => (VMobject as any)._pairOutlines(a, b).map((path: any) => b.indexOf(path));
  assert.deepEqual(order([outer, hole], [ring(0, 1.8), ring(0, 0.9, true)]), [0, 1]);
  assert.deepEqual(order([outer, hole], [hole, outer]), [1, 0]);
  // Drawn the other way round as a whole: still outer with outer.
  assert.deepEqual(order([outer, hole], [ring(0, 1, false), ring(0, 2, true)]), [1, 0]);
  assert.deepEqual(order([p, q, r], [q, r, p]), [2, 0, 1]);
  assert.deepEqual(order([p, q, r], [q, p, r]), [0, 1, 2]);
  assert.deepEqual(order([outer, hole, point], [outer, p, hole]), [0, 2, 1]);
});
