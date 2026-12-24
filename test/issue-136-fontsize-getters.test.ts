// #136 slices 2-4: getters, Text.setColorByText, and a settable `fontSize` on Text and MathTex (scene units).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Text, MarkupText, fontSizePt } from "../src/mobject/text/Text.ts";
import { MathTex, Tex, initMathTex } from "../src/mobject/mathtex.ts";
import { measureText, textMeasurementKey } from "../src/measure/index.ts";
import { getDefaultFont, setDefaultFontSync } from "../src/mobject/vectorized_text.ts";
import { loadVectorFont, resolveFontPath } from "../src/node.ts";

const fingerprint = (m: any) =>
  createHash("sha1").update(JSON.stringify(m.getFamily().map((x: any) => [x.constructor.name, x.points]))).digest("hex").slice(0, 16);
const allPoints = (m: any): number[][] => m.getFamily().flatMap((x: any) => x.points);
function assertSamePoints(a: any, b: any, eps = 1e-9) {
  const pa = allPoints(a), pb = allPoints(b);
  assert.equal(pa.length, pb.length);
  for (let i = 0; i < pa.length; i++) for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(pa[i][k] - pb[i][k]) < eps, `point ${i}[${k}]: ${pa[i][k]} vs ${pb[i][k]}`);
  }
}

before(async () => { await initMathTex(); });

/** Run `fn` with no vector font, so Text is in its estimate (raster) mode, which is the same on every machine. */
function withoutFont(fn: () => void) {
  const font = getDefaultFont(); // also uses up the one automatic system-font lookup
  setDefaultFontSync(null);
  try { fn(); } finally { setDefaultFontSync(font); }
}

test("a Text whose fontSize is never assigned builds the points it built before (no font loaded)", () => withoutFont(() => {
  assert.equal(getDefaultFont(), null);
  // Values recorded on main at 9d0aa0d, before `fontSize` became an accessor.
  assert.deepEqual(new Text("Hi").points, [[-0.385, 0.42, 0], [0.385, 0.42, 0], [0.385, -0.42, 0], [-0.385, -0.42, 0]]);
  assert.equal(fingerprint(new Text("Hello\nWorld")), "d5ba619af50d9c3c");
  assert.equal(fingerprint(new Text("abc", { fontSize: 1.3, width: 2 })), "8a343e88c7222a54");
}));

test("a MathTex whose fontSize is never assigned builds the points and metrics it built before", () => {
  // Values recorded on main at 9d0aa0d.
  const m = new MathTex("x^2", "+", "y");
  assert.equal(fingerprint(m), "ef4cd3d549a4d133");
  assert.equal(fingerprint(new MathTex("\\frac{a}{b}", { fontSize: 1.1 })), "62133c0e6ccc3b8b");
  assert.equal(fingerprint(new Tex("hello")), "be65774089c1f55d");
  // measureText() never reported a font size for a formula, and its key had none: both stay so.
  assert.equal(textMeasurementKey(m), "95aba8c6");
  assert.equal(measureText(m).fontSize, 0);
});

test("Text.fontSize reads the option, in scene units, and survives copy() and become()", () => {
  assert.equal(new Text("a").fontSize, 0.7);
  assert.equal(new Text("a").fontSize, fontSizePt(48));
  const t = new Text("abc", { fontSize: 0.5 });
  assert.equal(t.fontSize, 0.5);
  assert.equal(t.copy().fontSize, 0.5);
  const big = new Text("abc", { fontSize: 1.5 });
  const before = allPoints(big).map((p) => [...p]);
  t.become(big);
  assert.equal(t.fontSize, 1.5);
  assert.deepEqual(allPoints(t), before, "become() copies the size without rescaling the copied points");
});

test("assigning Text.fontSize scales the text about its centre (no font loaded)", () => withoutFont(() => {
  const t = new Text("Hello\nWorld", { fontSize: 0.5 }).moveTo([1, 2, 0]);
  const w = t.getWidth(), h = t.getHeight();
  t.fontSize = 1.0;
  assert.equal(t.fontSize, 1.0);
  assert.ok(Math.abs(t.getWidth() - 2 * w) < 1e-9);
  assert.ok(Math.abs(t.getHeight() - 2 * h) < 1e-9);
  const c = t.getCenter();
  assert.ok(Math.abs(c[0] - 1) < 1e-9 && Math.abs(c[1] - 2) < 1e-9);
  // Same box as building at that size.
  assertSamePoints(t, new Text("Hello\nWorld", { fontSize: 1.0 }).moveTo([1, 2, 0]));
  // Assigning the same size does nothing; the size is the one last given, not changed by scale().
  const pts = JSON.stringify(t.points);
  t.fontSize = 1.0;
  assert.equal(JSON.stringify(t.points), pts);
  t.scale(3);
  assert.equal(t.fontSize, 1.0);
  // A copy keeps a working setter.
  const c2 = t.copy();
  const cw = c2.getWidth();
  c2.fontSize = 0.5;
  assert.ok(Math.abs(c2.getWidth() - cw / 2) < 1e-9);
  assert.equal(t.fontSize, 1.0);
}));

test("Text.fontSize and MathTex.fontSize reject sizes that are not positive finite numbers", () => {
  const t = new Text("a");
  const m = new MathTex("x");
  for (const bad of [0, -1, NaN, Infinity, "2" as any, undefined as any]) {
    assert.throws(() => { t.fontSize = bad; }, RangeError);
    assert.throws(() => { m.fontSize = bad; }, RangeError);
  }
  assert.equal(t.fontSize, 0.7);
  assert.equal(m.fontSize, 0.7);
});

test("MathTex.fontSize is the built size and assigning it rescales the formula", () => {
  const m = new MathTex("x^2", "+", "y");
  assert.equal(m.fontSize, 0.7);
  assert.ok(Math.abs(m.getHeight() - 0.7) < 1e-9);
  m.moveTo([2, 1, 0]);
  m.fontSize = 1.4;
  assert.equal(m.fontSize, 1.4);
  assert.ok(Math.abs(m.getHeight() - 1.4) < 1e-9);
  assert.ok(Math.abs(m.getCenter()[0] - 2) < 1e-9 && Math.abs(m.getCenter()[1] - 1) < 1e-9);
  assertSamePoints(m, new MathTex("x^2", "+", "y", { fontSize: 1.4 }).moveTo([2, 1, 0]), 1e-6);
  assert.equal(m.parts.length, 3, "parts survive");
  assert.equal(new MathTex("x", { fontSize: 0.3 }).fontSize, 0.3);
  assert.equal(new Tex("hi", { fontSize: 0.4 }).fontSize, 0.4);
  const c = m.copy();
  c.fontSize = 0.7;
  assert.ok(Math.abs(c.getHeight() - 0.7) < 1e-9);
  assert.ok(Math.abs(m.getHeight() - 1.4) < 1e-9);
});

test("getTex / getTexString / getText return the source strings", () => {
  const m = new MathTex("a", "+", "b");
  assert.equal(m.getTex(), m.tex);
  assert.equal(m.getTexString(), m.tex);
  assert.equal(m.getTex(), "a + b");
  assert.equal(new Tex("hello", "world").getTex(), new Tex("hello", "world").tex);
  assert.equal(new Text("Hello\nWorld").getText(), "Hello\nWorld");
  assert.equal(new MarkupText("<b>bo</b>ld").getText(), new MarkupText("<b>bo</b>ld").text);
});

// From here on a vector font is loaded (when the machine has one).
const haveFont = !!resolveFontPath();

test("vector text: assigning fontSize matches building at that size, and the default build is untouched by it", { skip: !haveFont }, async () => {
  await loadVectorFont();
  const a = new Text("Hello\nWorld gy", { fontSize: 0.5 });
  const b = new Text("Hello\nWorld gy", { fontSize: 0.5 });
  assert.equal(fingerprint(a), fingerprint(b));
  a.fontSize = 1.25;
  assertSamePoints(a, new Text("Hello\nWorld gy", { fontSize: 1.25 }), 1e-9);
  assert.equal(fingerprint(b), fingerprint(new Text("Hello\nWorld gy", { fontSize: 0.5 })));
  assert.equal(a.chars.submobjects.length, b.chars.submobjects.length);
});

test("Text.setColorByText colours every occurrence after construction, like the t2c option", { skip: !haveFont }, async () => {
  await loadVectorFont();
  const viaOption = new Text("red fish, blue fish", { t2c: { fish: "#ff0000" } });
  const after = new Text("red fish, blue fish");
  const plain = fingerprint(after);
  assert.equal(after.setColorByText("fish", "#ff0000"), after);
  const hex = (t: Text) => t.chars.submobjects.map((g: any) => g.fillColor.toHex());
  assert.deepEqual(hex(after), hex(viaOption));
  assert.equal(hex(after).filter((h) => h.toLowerCase() === "#ff0000").length, 8);
  assert.equal(fingerprint(after), plain, "geometry is not touched");
  // A substring that does not occur changes nothing.
  const untouched = hex(after);
  after.setColorByText("shark", "#00ff00");
  assert.deepEqual(hex(after), untouched);

  const mapped = new Text("red fish, blue fish").setColorByTextToColorMap({ red: "#ff0000", blue: "#0000ff" });
  const viaMap = new Text("red fish, blue fish", { t2c: { red: "#ff0000", blue: "#0000ff" } });
  assert.deepEqual(hex(mapped), hex(viaMap));
});
