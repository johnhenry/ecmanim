// A part of a formula by its place in the source, isolated or not (#136).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MathTex, Tex, initMathTex } from "../src/index.ts";

await initMathTex();

/** The numbers of the glyphs in each part. */
const at = (m: MathTex, selector: any): number[][] => m.selectParts(selector).submobjects.map((p: any) => p.submobjects.map((g: any) => m.glyphs().indexOf(g)));

test("every place of a text, a RegExp, a range, and several of them", () => {
  const m = new MathTex("x^2 + y^2 = x + \\frac{x}{2}"); // x 2 + y 2 = x + x - 2
  const frac = at(m, "\\frac{x}{2}")[0];
  assert.equal(frac.length, 3);
  const inX = at(m, "x");
  assert.equal(inX.length, 3);
  assert.deepEqual(inX.slice(0, 2), [[0], [6]]);
  assert.ok(frac.includes(inX[2][0]));
  assert.deepEqual(at(m, "^2"), [[1], [4]]);
  assert.deepEqual(at(m, /[xy]\^2/), [[0, 1], [3, 4]]);
  assert.deepEqual(at(m, [0, 3]), [[0, 1]]);
  assert.deepEqual(at(m, [[0, 1], "y"]), [[0], [3]]);
});

test("signs keep their place: nothing in the formula moves", () => {
  const m = new MathTex("a + b = c"), before = m.glyphs().map((g: any) => g.getCenter());
  assert.deepEqual(at(m, "+"), [[1]]);
  assert.deepEqual(at(m, "+ b ="), [[1, 2, 3]]);
  assert.deepEqual(m.glyphs().map((g: any) => g.getCenter()), before);
  assert.equal(m.parts.length, 1);
});

test("places that take one thing, roots, sums and matrices", () => {
  assert.deepEqual(at(new MathTex("e^x"), "x"), [[1]]);
  assert.deepEqual(at(new MathTex("\\sum_{i=1}^n i"), "i").length, 2);
  assert.equal(at(new MathTex("\\sqrt{ab}"), "b").flat().length, 1);
  assert.equal(at(new MathTex("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}"), "c").length, 1);
});

test("a text in the name of a command is left out, a range there is an error", () => {
  const m = new MathTex("\\theta t");
  assert.deepEqual(at(m, "t"), [[1]]);
  assert.throws(() => m.selectParts([1, 3]), /cuts through a command: "th"/);
  assert.throws(() => new MathTex("\\frac{1}{2}").selectParts([5, 9]), /cuts through a command/);
  assert.throws(() => m.selectParts([3, 99]), RangeError);
  assert.throws(() => m.selectParts([2, 2]), RangeError);
  assert.throws(() => m.selectParts(5 as any), TypeError);
  assert.equal(m.selectPart("q"), null);
});

test("selectPart, colors, isolated texts, copies and sorted parts", () => {
  const m = new MathTex("x", "+ y", { substringsToIsolate: ["y"] });
  assert.equal(m.parts.length, 3);
  assert.equal(m.selectPart("y")!.submobjects[0], m.glyphs()[2]);
  const two = new MathTex("x x");
  assert.equal(two.selectPart("x", -1)!.submobjects[0], two.glyphs()[1]);
  assert.equal(two.selectPart("x", 2), null);
  const c = m.copy();
  assert.equal(c.setPartsColor("x", "#ff0000"), c);
  c.setPartsColorByDict({ "+": "#00ff00", y: "#0000ff" });
  assert.deepEqual(c.glyphs().map((g: any) => g.fillColor.toHex().toLowerCase()), ["#ff0000", "#00ff00", "#0000ff"]);
  assert.equal((m.glyphs()[0] as any).fillColor.toHex().toLowerCase(), "#ffffff");
  const sorted = new MathTex("c", "a", "b"), a = sorted.parts[1].submobjects[0];
  sorted.sortAlphabetically();
  assert.equal(sorted.selectPart("a")!.submobjects[0], a);
  assert.deepEqual(two.selectUnisolatedSubstring("x").submobjects.length, 2);
});

test("words of a Tex, and text of LaTeX's text mode", () => {
  const t = new Tex("one two $x^2$ one");
  assert.deepEqual(at(t, "one"), [[0, 1, 2], [8, 9, 10]]);
  assert.deepEqual(at(t, "two $x^2$"), [[3, 4, 5, 6, 7]]);
  assert.deepEqual(at(t, "2"), [[7]]);
  const lines = new Tex("\\textbf{one} two \\\\ two");
  assert.deepEqual(at(lines, "two"), [[3, 4, 5], [6, 7, 8]]);
  assert.deepEqual(at(lines, "\\textbf{one}"), [[0, 1, 2]]);
});
