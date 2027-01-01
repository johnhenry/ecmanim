import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  DecimalNumber, Integer, RasterDecimalNumber, RasterInteger, RasterText, VectorDecimalNumber,
  Scene, Circle, Text, Transform, ChangeDecimalToValue, Color, RED, ValueTracker, VGroup,
  FadeIn, FadeOut, Create, Write, DrawBorderThenFill, GrowFromCenter, SpinInFromNothing, Indicate, Wiggle, ApplyWave, Blink, measureText,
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
      const want = uncachedGlyphs(n._format(value).replace(/^-/, "\u2212"), (config as any).fontSize);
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

test("RasterDecimalNumber and RasterInteger are canvas text", () => {
  for (const n of [new RasterDecimalNumber(1234.5, { numDecimalPlaces: 1, fontSize: 0.5, unit: "%", point: [1, 2, 0] }), new RasterInteger(7.6)]) {
    assert.ok(n instanceof RasterText);
    assert.equal(n.submobjects.length, 0);
  }
  const n = new RasterInteger(1).setColor(RED).setValue(9.6);
  assert.equal(n.text, "10");
  assert.equal(n.fillColor.toHex(), Color.parse(RED).toHex());
});

// --- DecimalNumber / Integer draw glyph outlines ----------------------------

const glyphs = (n: any): any[] => n.submobjects.filter((m: any) => m._isDigit);
/** Bottom of the first digit: the baseline for a 1, a bit below it for a round digit. Compare equal digits only. */
const baseline = (n: any) => Math.min(...glyphs(n)[0].points.map((p: number[]) => p[1]));

test("DecimalNumber and Integer are glyph outlines, centred where they are created", () => {
  for (const n of [new DecimalNumber(12.5), new Integer(12)]) {
    assert.ok(n instanceof VectorDecimalNumber && n instanceof DecimalNumber && !(n instanceof RasterText));
    n.getCenter().forEach((v) => near(v, 0));
    assert.ok(glyphs(n).length > 1);
  }
  const n = new DecimalNumber(1234.5, { numDecimalPlaces: 1, at: [1, 2, 0], opacity: 0.5, zIndex: 4, color: RED, name: "n" });
  assert.equal(n.text, "1,234.5");
  [1, 2].forEach((v, k) => near(n.getCenter()[k], v));
  assert.equal(n.name, "n");
  for (const g of glyphs(n)) {
    assert.equal(g.opacity, 0.5);
    assert.equal(g.zIndex, 4);
    assert.equal(g.fillColor.toHex(), Color.parse(RED).toHex());
  }
});

test("the digits have the size of canvas text, 1 / 1.4 of that of Text", () => {
  for (const fontSize of [0.7, 0.35]) {
    const digit = new DecimalNumber(8, { ...integer, fontSize }).getHeight();
    near(digit * 1.4, new VectorDecimalNumber(8, { ...integer, fontSize }).getHeight(), 1e-9);
    near(digit * 1.4, new Text("8", { fontSize }).getHeight(), 1e-6);
    const n: any = new DecimalNumber(8, { ...integer, fontSize });
    n.setValue(888);
    near(n.getHeight(), digit, 1e-9);
    n.fontSize = fontSize * 2;
    near(n.getHeight(), digit * 2, 1e-9);
  }
});

test("setValue keeps the pinned edge, the baseline, the style and a background; it drops scale, as canvas text did", () => {
  const n: any = new Integer(111, { at: [1, 1, 0] });
  const y = baseline(n), left = n.getBoundaryPoint([-1, 0, 0])[0];
  n.setValue(1111); // the comma reaches below the baseline
  near(baseline(n), y, 1e-6);
  near(n.getBoundaryPoint([-1, 0, 0])[0], left);

  const right: any = new Integer(9, { edgeToFix: [1, 0, 0] });
  const edge = right.getBoundaryPoint([1, 0, 0])[0];
  right.setValue(12345);
  near(right.getBoundaryPoint([1, 0, 0])[0], edge);

  const s: any = new Integer(42);
  glyphs(s)[0].setColor(RED);
  s.setOpacity(0.4);
  s.addBackgroundRectangle();
  const rect = s.submobjects[0], box = structuredClone(rect.points), h = new Integer(142).getHeight();
  s.setValue(142);
  assert.equal(s.submobjects[0], rect);
  assert.deepEqual(rect.points, box);
  assert.equal(glyphs(s).length, 3);
  assert.equal(glyphs(s)[0].fillColor.toHex(), Color.parse(RED).toHex());
  for (const g of glyphs(s)) near(g.fillOpacity, 0.4);
  const big: any = new Integer(42).scale(3);
  big.setValue(142);
  near(big.getHeight(), h, 1e-9);
});

test("a DecimalNumber counted by something else survives, and finishes, any animation it is in", async () => {
  const make = () => new DecimalNumber(8, { ...integer, at: [2, 0, 0] });
  const cases: Array<[string, (n: any) => any]> = [
    ["FadeIn", (n) => new FadeIn(n, { shift: [0, 1, 0] })], ["Create", (n) => new Create(n)], ["Write", (n) => new Write(n)],
    ["DrawBorderThenFill", (n) => new DrawBorderThenFill(n)], ["GrowFromCenter", (n) => new GrowFromCenter(n)],
    ["SpinInFromNothing", (n) => new SpinInFromNothing(n)], ["Indicate", (n) => new Indicate(n)], ["Wiggle", (n) => new Wiggle(n)],
    ["ApplyWave", (n) => new ApplyWave(n)], ["Blink", (n) => new Blink(n)], ["shift", (n) => n.animate.shift([0, 0, 0])],
  ];
  for (const [name, make1] of cases) {
    for (const counterFirst of [true, false]) {
      const n = make(), anim = make1(n), count = new ChangeDecimalToValue(n, 1057);
      await scene().play(...(counterFirst ? [count, anim] : [anim, count]));
      const label = `${name}, counter ${counterFirst ? "first" : "last"}`;
      assert.equal(n.text, "1057", label);
      const want = make().setValue(1057);
      assert.equal(glyphs(n).length, 4, label);
      near(n.getWidth(), want.getWidth(), 1e-6);
      near(n.getHeight(), want.getHeight(), 1e-6);
      n.getCenter().forEach((v, k) => assert.ok(Math.abs(v - want.getCenter()[k]) < 1e-6, `${label}: centre ${n.getCenter()} != ${want.getCenter()}`));
      for (const g of glyphs(n)) {
        assert.ok(Math.abs(g.fillOpacity - 1) < 1e-9 && (g.strokeEnd ?? 1) === 1, `${label}: opacity ${g.fillOpacity}, strokeEnd ${g.strokeEnd}`);
        assert.ok(g.points.flat().every(Number.isFinite), label);
      }
    }
  }
  const gone = make();
  await scene().play(new FadeOut(gone), new ChangeDecimalToValue(gone, 1057));
  assert.equal(gone.text, "1057");
});

test("an updater that counts during another mobject's animation, in a group", async () => {
  const t = new ValueTracker(9), n: any = new Integer(9), s = scene();
  n.addUpdater(() => n.setValue(t.getValue()));
  s.add(n);
  await s.play((t as any).animate.setValue(1234));
  assert.equal(n.text, "1,234");
  const group = new VGroup(new Circle(), n);
  await s.play(new FadeOut(group), (t as any).animate.setValue(5));
});

test("animate.setValue and Transform between DecimalNumbers end on the target's text and baseline", async () => {
  const n: any = new Integer(111), y = baseline(n);
  await scene().play(n.animate.setValue(1000));
  assert.equal(n.text, "1,000");
  near(baseline(n), y, 1e-6);
  n.setValue(111);
  near(baseline(n), y, 1e-6);
  assert.equal(glyphs(n).length, 3);
  await scene().play(new Transform(n, new Integer(1234567, { at: [1, 1, 0] })));
  assert.equal(n.text, "1,234,567");
  assert.equal(n.getValue(), 1234567);
});

test("copy() is independent, and the scene cache sees the text", () => {
  const a: any = new Integer(8), b: any = a.copy();
  b.setValue(18).setColor(RED);
  assert.equal(a.text, "8");
  assert.equal(glyphs(a).length, 1);
  assert.notEqual(glyphs(a)[0].fillColor.toHex(), Color.parse(RED).toHex());
  assert.notEqual(a._fingerprintExtra(), b._fingerprintExtra());
});

test("measureText accepts a DecimalNumber, as it did", () => {
  const m = measureText(new DecimalNumber(12.5) as any);
  assert.equal(m.lines[0].text, "12.50");
});

test("without a vector font DecimalNumber is canvas text", () => {
  const out = execFileSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `
    import { DecimalNumber, VMobject, FadeIn } from ${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)};
    const n = new DecimalNumber(9.5, { weight: "bold", font: "Georgia", at: [1, 0, 0] });
    const left = n.getBoundaryPoint([-1, 0, 0])[0];
    n.setValue(1000.5);
    const a = new FadeIn(n); a.begin(); n.setValue(3); a.interpolate(0.5); a.finish();
    console.log(JSON.stringify([n._isText, n.text, n.font, n.weight, n.points.length, Math.abs(n.getBoundaryPoint([-1, 0, 0])[0] - left) < 1, n.currentFontHeight() > 0]));
  `], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), [true, "3.00", "Georgia", "bold", 4, true, true]);
});
