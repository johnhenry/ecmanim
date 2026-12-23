// #138 (first slice): public NumberLine tick / number / rotation methods.
// The constructor's own ticks and labels are unchanged.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { NumberLine } from "../src/mobject/coordinate_systems.ts";
import { Line } from "../src/mobject/geometry.ts";

before(async () => {
  const { loadVectorFont } = await import("../src/renderer/fonts-node.ts");
  await loadVectorFont();
});

const near = (a: number[], b: number[], eps = 1e-9) => a.every((x, i) => Math.abs(x - b[i]) < eps);
const snapshot = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => [f.constructor.name, f.points, f.text ?? null]));

test("getTickMarks returns the tick group; getTick builds a matching tick", () => {
  const nl = new NumberLine({ xRange: [-2, 2, 1] }) as any;
  assert.equal(nl.getTickMarks(), nl.ticks);
  const tick = nl.getTick(1);
  assert.ok(tick instanceof Line);
  const built = nl.ticks.submobjects[3]; // the tick at x = 1
  assert.ok(near(tick.getStart(), built.getStart()) && near(tick.getEnd(), built.getEnd()), "same segment as the constructor's tick at 1");
  assert.ok(!nl.getFamily().includes(tick), "not added to the line");
  const big = nl.getTick(0.5, 0.4);
  assert.ok(near(big.getStart(), [0.5, -0.4, 0]) && near(big.getEnd(), [0.5, 0.4, 0]));
});

test("getTick stays perpendicular after the line is rotated", () => {
  const nl = new NumberLine({ xRange: [-2, 2, 1] }) as any;
  nl.rotateAboutZero(Math.PI / 2);
  assert.ok(near(nl.numberToPoint(2), [0, 2, 0]), "rotated about the point for 0");
  const tick = nl.getTick(1, 0.1);
  assert.ok(near(tick.getStart(), [0.1, 1, 0]) && near(tick.getEnd(), [-0.1, 1, 0]), `${tick.getStart()} -> ${tick.getEnd()}`);
});

test("rotateAboutNumber keeps that number's point fixed", () => {
  const nl = new NumberLine({ xRange: [0, 4, 1] }) as any;
  const pivot = [...nl.numberToPoint(3)];
  assert.equal(nl.rotateAboutNumber(3, Math.PI), nl);
  assert.ok(near(nl.numberToPoint(3), pivot));
  assert.ok(near(nl.numberToPoint(4), [pivot[0] - 1, pivot[1], 0]));
});

test("getUnitVector is one unit along the line as it is now", () => {
  const nl = new NumberLine({ xRange: [0, 4, 1], length: 8 }) as any;
  assert.ok(near(nl.getUnitVector(), [2, 0, 0]));
  nl.rotateAboutZero(Math.PI / 2);
  assert.ok(near(nl.getUnitVector(), [0, 2, 0]));
});

test("getNumberMobject(s) build the same labels includeNumbers does, without adding them", () => {
  const withNumbers = new NumberLine({ xRange: [-1, 1, 1], includeNumbers: true }) as any;
  const bare = new NumberLine({ xRange: [-1, 1, 1] }) as any;
  const before = snapshot(bare);
  const labels = bare.getNumberMobjects();
  assert.equal(labels.submobjects.length, 3);
  labels.submobjects.forEach((l: any, i: number) => {
    const ref = withNumbers.numbers.submobjects[i];
    assert.equal(l.text, ref.text);
    assert.ok(near(l.getCenter(), ref.getCenter()), `label ${i} placed like the built-in one`);
  });
  assert.equal(bare.getNumberMobject(1).text, "1");
  assert.deepEqual(bare.getNumberMobjects(0, 1).submobjects.map((l: any) => l.text), ["0", "1"]);
  assert.equal(snapshot(bare), before, "the line itself is untouched");
});

test("addNumbers adds labels, honours xValues and excluding, and replaces earlier ones", () => {
  const nl = new NumberLine({ xRange: [-2, 2, 1] }) as any;
  assert.equal(nl.addNumbers(), nl);
  assert.deepEqual(nl.numbers.submobjects.map((l: any) => l.text), ["-2", "-1", "0", "1", "2"]);
  assert.ok(nl.submobjects.includes(nl.numbers));
  const first = nl.numbers;
  nl.addNumbers([-1, 0, 1], { excluding: [0] });
  assert.deepEqual(nl.numbers.submobjects.map((l: any) => l.text), ["-1", "1"]);
  assert.ok(!nl.submobjects.includes(first), "the earlier labels were replaced");
  assert.deepEqual(nl.numbersToExclude, [], "excluding applies to this call only");
});

test("a NumberLine built with includeNumbers is the same as before", () => {
  const a = new NumberLine({ xRange: [-3, 3, 1], includeNumbers: true, numbersToExclude: [0] }) as any;
  const b = new NumberLine({ xRange: [-3, 3, 1], numbersToExclude: [0] }) as any;
  b.addNumbers();
  assert.equal(snapshot(a), snapshot(b));
});
