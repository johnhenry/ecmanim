// #138 (slices 2 and 3): NumberLine.addLabels / addTicks, direction and buff on
// getNumberMobject, and the config keys includeTicks, longerTickMultiple,
// unitSize, labelDirection and lineToNumberBuff. Defaults build the same line
// as before.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { NumberLine, Axes } from "../src/mobject/coordinate_systems.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Square } from "../src/mobject/geometry.ts";
import * as V from "../src/core/math/vector.ts";

before(async () => {
  const { loadVectorFont } = await import("../src/renderer/fonts-node.ts");
  await loadVectorFont();
  await initMathTex();
});

const near = (a: number[], b: number[], eps = 1e-9) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < eps), `${a} vs ${b}`);
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const snapshot = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => [f.constructor.name, f.points, f.text ?? null, f.getCenter()]));

test("ticks, elongated ticks and number labels sit where Manim CE has them", () => {
  const nl = new NumberLine({ xRange: [0, 4, 1], length: 8, numbersWithElongatedTicks: [2], includeNumbers: true, tickSize: 0.2, fontSize: 0.3 }) as any;
  assert.deepEqual(nl.submobjects, [nl.axisLine, nl.ticks, nl.numbers]);
  assert.equal(nl.ticks.submobjects.length, 5);
  nl.ticks.submobjects.forEach((t: any, i: number) => {
    const x = -4 + 2 * i, size = i === 2 ? 0.4 : 0.2;
    near(t.getStart(), [x, -size, 0]);
    near(t.getEnd(), [x, size, 0]);
  });
  nl.numbers.submobjects.forEach((l: any, i: number) => {
    assert.equal(l.text, String(i));
    close(l.getCenter()[0], -4 + 2 * i, 1e-6);
    close(l.getTop()[1], -0.25, 1e-6);
  });
  // Spelling the defaults out builds the same line.
  const explicit = new NumberLine({ xRange: [0, 4, 1], length: 8, numbersWithElongatedTicks: [2], includeNumbers: true, tickSize: 0.2, fontSize: 0.3, includeTicks: true, longerTickMultiple: 2, unitSize: 1 });
  assert.equal(snapshot(explicit), snapshot(nl));
  assert.equal(nl.includeTicks, true);
  assert.equal(nl.longerTickMultiple, 2);
  assert.deepEqual(nl.labelDirection, [...V.DOWN]);
  assert.equal(nl.lineToNumberBuff, 0.25);
});

test("includeTicks: false builds no ticks; addTicks adds them where the constructor would", () => {
  const bare = new NumberLine({ xRange: [-2, 2, 1], includeTicks: false }) as any;
  assert.deepEqual(bare.submobjects, [bare.axisLine]);
  assert.equal(bare.getTickMarks().submobjects.length, 0);
  assert.equal(bare.addTicks(), bare);
  const ref = new NumberLine({ xRange: [-2, 2, 1] }) as any;
  assert.deepEqual(bare.submobjects, [bare.axisLine, bare.ticks]);
  assert.equal(snapshot(bare), snapshot(ref));
});

test("addTicks replaces the ticks in place and follows the line and its settings", () => {
  const nl = new NumberLine({ xRange: [-2, 2, 1], includeNumbers: true }) as any;
  const old = nl.ticks;
  nl.tickSize = 0.3;
  nl.numbersWithElongatedTicks = [0];
  nl.longerTickMultiple = 3;
  nl.addTicks();
  assert.notEqual(nl.ticks, old);
  assert.deepEqual(nl.submobjects, [nl.axisLine, nl.ticks, nl.numbers], "same slot; the old group is gone");
  near(nl.ticks.submobjects[0].getStart(), [-2, -0.3, 0]);
  near(nl.ticks.submobjects[2].getEnd(), [0, 0.9, 0]);
  // After a rotation the new ticks are perpendicular to the line.
  nl.rotateAboutZero(Math.PI / 2);
  nl.addTicks();
  near(nl.ticks.submobjects[3].getStart(), [0.3, 1, 0]);
  near(nl.ticks.submobjects[3].getEnd(), [-0.3, 1, 0]);
});

test("longerTickMultiple and unitSize", () => {
  const nl = new NumberLine({ xRange: [0, 2, 1], numbersWithElongatedTicks: [1], longerTickMultiple: 4, unitSize: 3 }) as any;
  close(nl.length, 6);
  near(nl.numberToPoint(1), [0, 0, 0]);
  near(nl.getUnitVector(), [3, 0, 0]);
  near(nl.ticks.submobjects[1].getEnd(), [0, 0.4, 0]);
  near(nl.ticks.submobjects[0].getEnd(), [-3, 0.1, 0]);
  // An explicit length wins, as in CE.
  close((new NumberLine({ xRange: [0, 2, 1], unitSize: 3, length: 5 }) as any).length, 5);
});

test("getNumberMobject takes direction and buff (CE get_number_mobject)", () => {
  const nl = new NumberLine({ xRange: [-2, 2, 1] }) as any;
  const plain = nl.getNumberMobject(1);
  close(plain.getCenter()[0], 1, 1e-6);
  close(plain.getTop()[1], -0.25, 1e-6);
  const up = nl.getNumberMobject(1, { direction: V.UP, buff: 0.5 });
  assert.ok(up instanceof Text);
  close(up.getBottom()[1], 0.5, 1e-6);
  close(up.getCenter()[0], 1, 1e-6);
  const below = nl.getNumberMobject(1, { buff: 0.1 });
  close(below.getTop()[1], -0.1, 1e-6);
  const side = nl.getNumberMobject(-1, { direction: V.RIGHT });
  close(side.getLeft()[0], -1 + 0.25, 1e-6);
});

test("labelDirection / lineToNumberBuff place the number labels with nextTo", () => {
  const nl = new NumberLine({ xRange: [-1, 1, 1], includeNumbers: true, labelDirection: V.UP, lineToNumberBuff: 0.4 }) as any;
  assert.deepEqual(nl.labelDirection, [...V.UP]);
  nl.numbers.submobjects.forEach((l: any, i: number) => {
    close(l.getBottom()[1], 0.4, 1e-6);
    close(l.submobjects.at(-1).getCenter()[0], -1 + i, 0.06); // the digit is under the tick, the minus beside it
  });
  close(nl.getNumberMobject(0).getBottom()[1], 0.4, 1e-6);
  // Only the buff given: CE's default direction, DOWN.
  const down = new NumberLine({ xRange: [-1, 1, 1], includeNumbers: true, lineToNumberBuff: 0.5 }) as any;
  close(down.numbers.submobjects[0].getTop()[1], -0.5, 1e-6);
});

test("addLabels places custom labels and keeps them in labels (CE add_labels)", () => {
  const nl = new NumberLine({ xRange: [0, 4, 1], length: 8 }) as any;
  const mob = new Square({ sideLength: 0.5 });
  assert.equal(nl.addLabels({ 1: "a", 3: mob, 4: 2.5 }), nl);
  const [a, b, c] = nl.labels.submobjects;
  assert.equal(nl.submobjects.at(-1), nl.labels);
  assert.ok(a instanceof MathTex, "a string becomes MathTex");
  assert.equal(b, mob, "a mobject is used as it is");
  assert.ok(c instanceof Text);
  assert.equal(c.text, "2.5");
  for (const [label, x] of [[a, -2], [b, 2], [c, 4]] as Array<[any, number]>) {
    close(label.getCenter()[0], x, 1e-6);
    close(label.getTop()[1], -0.25, 1e-6);
  }
  // Calling it again replaces the labels; options override placement.
  const first = nl.labels;
  nl.addLabels(new Map([[0, "x"], [2, 7]]), { direction: V.UP, buff: 0.5, fontSize: 0.6, labelConstructor: (v: any) => new Text(`<${v}>`, { fontSize: 0.6 }) });
  assert.ok(!nl.submobjects.includes(first));
  assert.deepEqual(nl.labels.submobjects.map((l: any) => l.text), ["<x>", "<7>"]);
  close(nl.labels.submobjects[1].getBottom()[1], 0.5, 1e-6);
  close(nl.labels.submobjects[1].getCenter()[0], 0, 1e-6);
});

test("addLabels follows labelDirection and a moved line", () => {
  const nl = new NumberLine({ xRange: [0, 2, 1], labelDirection: V.UP }) as any;
  nl.shift([0, 2, 0]);
  nl.addLabels({ 2: 5 });
  close(nl.labels.submobjects[0].getBottom()[1], 2.25, 1e-6);
  close(nl.labels.submobjects[0].getCenter()[0], 1, 1e-6);
});

test("Axes built with default axis config are unchanged by the new keys", () => {
  const a = new Axes({ xRange: [-2, 4, 1], yRange: [0, 3, 1], axisConfig: { includeNumbers: true } });
  const b = new Axes({ xRange: [-2, 4, 1], yRange: [0, 3, 1], axisConfig: { includeNumbers: true, includeTicks: true, longerTickMultiple: 2 } });
  assert.equal(snapshot(a), snapshot(b));
  const noTicks = new Axes({ xRange: [-2, 4, 1], yRange: [0, 3, 1], axisConfig: { includeTicks: false } }) as any;
  assert.equal(noTicks.xAxis.ticks.submobjects.length, 0);
  near(noTicks.coordsToPoint(1, 1), (new Axes({ xRange: [-2, 4, 1], yRange: [0, 3, 1] }) as any).coordsToPoint(1, 1));
});
