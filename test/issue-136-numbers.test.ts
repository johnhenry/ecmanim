// Numbers that change: in a formula, complex ones, with a background, set by another class (#136).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChangeDecimalToValue, DecimalNumber, Integer, MathTex, Scene, Text, initMathTex } from "../src/index.ts";
import { loadVectorFont } from "../src/node.ts";

await initMathTex();
await loadVectorFont();
const near = (a: number, b: number, what = "", by = 1e-6): void => assert.ok(Math.abs(a - b) < by, `${what}: ${a}, not ${b}`);
const box = (m: any): number[] => { const { min, max } = m.getBoundingBox(); return [min[0], min[1], max[0], max[1]]; };
const same = (a: number[], b: number[], what: string, by = 1e-6): void => a.forEach((v, i) => near(v, b[i], `${what}[${i}]`, by));

test("a number of a formula can change: first it looks the same, and its neighbors stay", () => {
  for (const [tex, value, leaves] of [["x = 3.14 y", "3.14", 7], ["\\frac{12}{x}", 12, 4], ["x^{25}", 25, 3], ["a + 1234 - 7", 1234, 8]] as const) {
    const m = new MathTex(tex), before = m.glyphs().map(box), at = m.selectPart(String(value))!.submobjects.map((g: any) => m.glyphs().indexOf(g));
    const n = m.makeNumberChangeable(value)!;
    assert.ok(n instanceof DecimalNumber);
    const now = m.familyMembersWithPoints().map(box);
    assert.equal(now.length, leaves, tex);
    now.forEach((b, i) => same(b, before[i], `${tex} ${i}`, 2e-3));
    const others = () => m.glyphs().filter((g: any) => g !== n).map(box), still = others(), left = n.getLeft()[0], low = n.getBottom()[1];
    n.setValue(987.6);
    assert.deepEqual(others(), still);
    near(n.getLeft()[0], left, "left");
    near(n.getBottom()[1], low, "baseline", 0.01);
    assert.equal(at.length, String(value).length);
  }
});

test("a formula with such a number: the other parts are still found, and a copy has its own", () => {
  const m = new MathTex("x = 12 + y + 12"), all = m.makeNumberChangeable(12, { replaceAll: true, color: "#ff0000" });
  assert.equal(all.submobjects.length, 2);
  assert.equal(m.selectPart("y")!.submobjects.length, 1);
  assert.equal(m.selectPart("12")!.submobjects[0], all.submobjects[0]);
  assert.equal(m.makeNumberChangeable(12, { index: 1 }), all.submobjects[1]);
  const c = m.copy();
  (c.selectPart("12")!.submobjects[0] as DecimalNumber).setValue(5);
  assert.equal((all.submobjects[0] as DecimalNumber).getTex(), "12");
  assert.equal(c.glyphs().length, m.glyphs().length);
  assert.equal(m.makeNumberChangeable(99), null);
  assert.equal(m.makeNumberChangeable(99, { replaceAll: true }).submobjects.length, 0);
  assert.throws(() => m.makeNumberChangeable("y"), /is not a number/);
});

test("it counts in a play()", async () => {
  const scene = new Scene({ fps: 10 }), m = new MathTex("n = 10"), n = m.makeNumberChangeable(10)!, seen: string[] = [];
  scene.frameHandler = Object.assign(async () => { seen.push(n.getTex()); }, {}) as any;
  scene.add(m);
  await scene.play(new ChangeDecimalToValue(n, 20), { runTime: 1, rateFunc: (t: number) => t });
  assert.deepEqual([seen.length, seen[4], seen[9], n.getTex()], [10, "15", "20", "20"]);
});

test("complex values", () => {
  const n = new DecimalNumber({ re: 1.5, im: -2 }, { unit: " V" });
  assert.equal(n.getTex(), "1.50-2.00i V");
  assert.deepEqual(n.getValue(), { re: 1.5, im: -2 });
  assert.equal(n.setValue([1234, 0.001]).getTex(), "1,234.00+0.00i V");
  assert.equal(n.incrementValue({ re: 1, im: 1 }).getTex(), "1,235.00+1.00i V");
  assert.equal(n.incrementValue(1).getTex(), "1,236.00+1.00i V");
  assert.equal(n.setValue(2).getTex(), "2.00 V");
  assert.equal(n.getValue(), 2);
  assert.equal(new DecimalNumber({ re: 0, im: 1 }, { includeSign: true, showEllipsis: true }).getTex(), "+0.00+1.00i…");
  assert.equal(new Integer({ re: 1.6, im: -0.2 }).getTex(), "2+0i");
});

test("a number that is rounded to zero has no minus, as in Manim", () => {
  assert.equal(new DecimalNumber(-0.001).getTex(), "0.00");
  assert.equal(new DecimalNumber(-0.001, { includeSign: true }).getTex(), "+0.00");
  assert.equal(new DecimalNumber(-0.006).getTex(), "-0.01");
});

test("includeBackgroundRectangle: behind the number, and as wide as it", () => {
  const n = new DecimalNumber(5, { includeBackgroundRectangle: true, point: [1, 2, 0] }), rect = n.backgroundRectangle!;
  const digits = () => box({ getBoundingBox: () => { const b = n.submobjects.filter((m) => m !== rect).map(box); return { min: [Math.min(...b.map((x) => x[0])), Math.min(...b.map((x) => x[1]))], max: [Math.max(...b.map((x) => x[2])), Math.max(...b.map((x) => x[3]))] }; } });
  assert.equal(n.submobjects[0], rect);
  same(box(rect), digits(), "first");
  const left = digits()[0];
  n.setValue(123456);
  same(box(rect), digits(), "wider");
  near(digits()[0], left, "left");
  n.fontSize *= 2;
  n.setValue(1);
  same(box(rect), digits(), "larger");
  const wide = new DecimalNumber(5).addBackgroundRectangle({ buff: 0.3 }) as DecimalNumber;
  const gap = (): number => wide.submobjects[1].getLeft()[0] - wide.backgroundRectangle!.getLeft()[0];
  near(gap(), 0.3, "margin");
  near((wide.setValue(777), gap()), 0.3, "margin after");
});

test("mobClass: another class sets the characters, as large as those of the font", () => {
  const plain = new DecimalNumber(0, { numDecimalPlaces: 0 });
  for (const Class of [MathTex, Text] as any[]) {
    near(new DecimalNumber(0, { numDecimalPlaces: 0, mobClass: Class }).getHeight(), plain.getHeight(), Class.name, 0.02);
    const n = new DecimalNumber(-1234.5, { mobClass: Class, numDecimalPlaces: 1, showEllipsis: Class === MathTex });
    assert.equal(n.submobjects.length, Class === MathTex ? 11 : 8);
    n.setValue(7);
    assert.equal(n.submobjects.length, Class === MathTex ? 6 : 3);
  }
  const unit = new DecimalNumber(3, { mobClass: MathTex, unit: "\\,\\text{cm}^2" });
  assert.equal(unit.submobjects.length, 7);
});
