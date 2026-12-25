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
