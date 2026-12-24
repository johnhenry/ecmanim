import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  DecimalNumber, Integer, RasterDecimalNumber, RasterInteger, RasterText, VectorDecimalNumber,
  Scene, Circle, Transform, ChangeDecimalToValue, Color, RED,
} from "../src/index.ts";
import { VMobject } from "../src/mobject/VMobject.ts";
import { parsePathToSubpaths, subpathsToVMobject } from "../src/mobject/svg_path.ts";
import { glyphPathData } from "../src/mobject/text_shaping.ts";
import { getDefaultFont } from "../src/mobject/vectorized_text.ts";

before(async () => {
  await (await import("../src/renderer/fonts-node.ts")).loadVectorFont("sans-serif");
});

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const pts = (m: any) => m.submobjects.map((g: any) => g.points);
const integer = { numDecimalPlaces: 0, groupWithCommas: false };
function scene() {
  const s = new Scene({ fps: 10 });
  s.frameHandler = async () => {};
  return s;
}

/** The layout as VectorDecimalNumber built it before it had a glyph cache (0.20.0). */
function uncachedGlyphs(text: string, fontSize = 0.7): { points: number[][]; starts: number[] }[] {
  const font = getDefaultFont();
  const scale = (fontSize / 100) * 1.4, unit = 100 / font.unitsPerEm;
  const out: { points: number[][]; starts: number[] }[] = [];
  let x = 0;
  for (const ch of Array.from(text)) {
    const glyph = font.charToGlyph(ch);
    const d = glyphPathData(glyph.getPath(x, 0, 100));
    const mob = new VMobject();
    if (d && d.length) subpathsToVMobject(mob, parsePathToSubpaths(d), { scale, translate: [0, 0, 0], flipY: true });
    if (mob.points.length) out.push({ points: mob.points, starts: mob.subpathStarts });
    x += (glyph.advanceWidth ?? font.unitsPerEm * 0.5) * unit;
  }
  return out;
}

test("the glyph cache gives exactly the points of an uncached layout, on a miss and on a hit", () => {
  for (const [value, config] of [
    [0, {}], [-1234567.891, {}], [42, { unit: " kg", includeSign: true }], [9.5, { showEllipsis: true, fontSize: 1.3 }],
  ] as const) {
    for (let round = 0; round < 2; round++) {
      const n = new VectorDecimalNumber(value, config);
      const want = uncachedGlyphs(n._format(value), (config as any).fontSize);
      assert.deepEqual(n.submobjects.map((g: any) => ({ points: g.points, starts: g.subpathStarts })), want);
    }
  }
});

test("cached glyphs are not shared between numbers", () => {
  const a = new VectorDecimalNumber(8, integer);
  const before = structuredClone(pts(a));
  const b = new VectorDecimalNumber(8, integer);
  b.scale(3).shift([1, 2, 0]);
  (b.submobjects[0] as any).subpathStarts.push(99);
  assert.deepEqual(pts(a), before);
  assert.deepEqual(pts(new VectorDecimalNumber(8, integer)), before);
});

test("the cache stays correct past its size limit", () => {
  for (let i = 0; i < 400; i++) new VectorDecimalNumber(i * 1.01, { unit: String.fromCharCode(65 + (i % 26)).repeat(1 + (i % 9)) });
  const n = new VectorDecimalNumber(1234.5);
  assert.deepEqual(pts(n), uncachedGlyphs("1,234.50").map((g) => g.points));
});

test("fontSize scales a VectorDecimalNumber about its pinned edge; assigning before setValue lands where it did", () => {
  const n = new VectorDecimalNumber(12.5, { point: [2, 1, 0] });
  const left = n.getBoundaryPoint([-1, 0, 0]), h = n.getHeight();
  n.fontSize = 1.4;
  assert.equal(n.fontSize, 1.4);
  near(n.getHeight(), h * 2);
  n.getBoundaryPoint([-1, 0, 0]).forEach((v, i) => near(v, left[i]));
  // Before the setter this only took effect at the next setValue(), pinned to the same edge.
  n.setValue(12.5);
  near(n.getHeight(), h * 2);
  n.getBoundaryPoint([-1, 0, 0]).forEach((v, i) => near(v, left[i]));
  for (const bad of [-1, NaN, Infinity, "2" as any]) assert.throws(() => { n.fontSize = bad; }, RangeError);
  assert.equal(n.fontSize, 1.4);
});

test("fontSize can go to 0 and back", () => {
  const n = new VectorDecimalNumber(7, integer);
  const h = n.getHeight();
  n.fontSize = 0;
  near(n.getHeight(), 0);
  n.fontSize = 0.7;
  near(n.getHeight(), h);
});

test("getTex is the displayed string on both kinds of number", () => {
  const config = { numDecimalPlaces: 1, includeSign: true, unit: " m" };
  assert.equal(new VectorDecimalNumber(1234.56, config).getTex(), "+1,234.6 m");
  assert.equal(new DecimalNumber(1234.56, config).getTex(), "+1,234.6 m");
  assert.equal(new Integer(3).setValue(4.4).getTex(), "4");
});

test("animate.setValue on a VectorDecimalNumber ends on the new number, also with another digit count", async () => {
  for (const [from, to] of [[9, 100], [100, 9], [12, 34]] as const) {
    const n = new VectorDecimalNumber(from, integer);
    await scene().play((n as any).animate.setValue(to));
    const want = new VectorDecimalNumber(from, integer).setValue(to);
    assert.equal(n.getValue(), to);
    assert.equal(n.getTex(), String(to));
    assert.equal(n.submobjects.length, want.submobjects.length);
    near(n.getWidth(), want.getWidth(), 1e-6);
    for (const g of n.submobjects as any[]) near(g.fillOpacity, 1);
  }
});

test("interpolate fades surplus digits, can run backwards, and blends value and fontSize", () => {
  const a = new VectorDecimalNumber(5, { ...integer, fontSize: 1 }), b = new VectorDecimalNumber(505, { ...integer, fontSize: 2 });
  const live = a.copy();
  live.interpolate(a, b, 0.5);
  assert.equal(live.getValue(), 255);
  assert.equal(live.fontSize, 1.5);
  assert.deepEqual(live.submobjects.map((g: any) => g.fillOpacity), [1, 0.5, 0.5]);
  live.interpolate(a, b, 0);
  assert.equal(live.submobjects.length, 1);
  live.interpolate(a, b, 1);
  assert.equal(live.submobjects.length, 3);
  const back = b.copy();
  back.interpolate(b, a, 1);
  assert.equal(back.submobjects.length, 1);
  back.interpolate(b, a, 0);
  assert.deepEqual(pts(back), pts(b));
  // The endpoints themselves are not touched.
  assert.equal(a.submobjects.length, 1);
  assert.ok((b.submobjects as any[]).every((g) => g.fillOpacity === 1));
});

test("an animation that does not change the value leaves a value driven meanwhile alone", async () => {
  const n = new VectorDecimalNumber(0, integer);
  await scene().play((n as any).animate.shift([1, 0, 0]), new ChangeDecimalToValue(n, 7));
  assert.equal(n.getValue(), 7);
  assert.equal(n.getTex(), "7");
});

test("a Transform into something that is not a number keeps value and size", async () => {
  const n = new VectorDecimalNumber(3, integer);
  await scene().play(new Transform(n, new Circle()));
  assert.equal(n.getValue(), 3);
  assert.equal(n.fontSize, 0.7);
});

test("an unregistered font name falls back to the default font", () => {
  assert.deepEqual(pts(new VectorDecimalNumber(3, { font: "No Such Family" })), pts(new VectorDecimalNumber(3)));
});

test("RasterDecimalNumber and RasterInteger are the canvas-text numbers DecimalNumber and Integer are", () => {
  const config = { numDecimalPlaces: 1, fontSize: 0.5, color: RED, unit: "%", point: [1, 2, 0] };
  const plain = ({ id, name, ...rest }: any) => rest;
  assert.deepEqual(plain(new RasterDecimalNumber(1234.5, config)), plain(new DecimalNumber(1234.5, config)));
  assert.deepEqual(plain(new RasterInteger(7.6)), plain(new Integer(7.6)));
  for (const n of [new RasterDecimalNumber(1), new RasterInteger(1), new DecimalNumber(1), new Integer(1)]) {
    assert.ok(n instanceof RasterText && n instanceof RasterDecimalNumber);
  }
  assert.ok(new Integer(1) instanceof DecimalNumber);
  assert.equal(new DecimalNumber(1).name, "DecimalNumber");
  const n = new RasterInteger(1).setColor(RED).setValue(9.6);
  assert.equal(n.text, "10");
  assert.equal(n.fillColor.toHex(), Color.parse(RED).toHex());
});
