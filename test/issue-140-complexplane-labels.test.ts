// #140 (first slice): ComplexPlane.getCoordinateLabels and
// getDefaultCoordinateValues. addCoordinates builds the same labels as before.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { ComplexPlane } from "../src/mobject/coordinate_systems.ts";
import { VGroup } from "../src/mobject/VMobject.ts";

before(async () => {
  const { loadVectorFont } = await import("../src/renderer/fonts-node.ts");
  await loadVectorFont();
});

const mk = () => new ComplexPlane({ xRange: [-2, 2, 1], yRange: [-2, 2, 1] }) as any;
const describe = (g: any) => g.submobjects.map((l: any) => [l.text, l.getCenter().map((v: number) => Math.round(v * 1e6) / 1e6)]);
const shape = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => [f.constructor.name, f.points.length, f.text ?? null]));

test("getDefaultCoordinateValues: real ticks, then non-zero imaginary ticks", () => {
  const plane = mk();
  assert.deepEqual(plane.getDefaultCoordinateValues(), [
    ...plane.xAxis.getTickRange(),
    ...plane.yAxis.getTickRange().filter((y: number) => y !== 0).map((y: number) => ({ re: 0, im: y })),
  ]);
});

test("getCoordinateLabels returns the labels without adding them", () => {
  const plane = mk();
  const before = shape(plane);
  const labels = plane.getCoordinateLabels(1, { re: 0, im: 2 }, [0, -1]);
  assert.ok(labels instanceof VGroup);
  assert.deepEqual(labels.submobjects.map((l: any) => l.text), ["1", "2i", "-1i"]);
  assert.equal(shape(plane), before, "the plane is untouched");
  assert.equal(plane.coordinateLabels, undefined);
  for (const l of labels.submobjects) assert.ok(!plane.getFamily().includes(l));
});

test("addCoordinates adds exactly the labels getCoordinateLabels describes", () => {
  const a = mk();
  const b = mk();
  a.addCoordinates();
  assert.deepEqual(describe(a.coordinateLabels), describe(b.getCoordinateLabels()));
  assert.equal(a.coordinateLabels.submobjects.length, a.getDefaultCoordinateValues().length);
  a.addCoordinates(1, { re: 0, im: 1 });
  assert.deepEqual(describe(a.coordinateLabels), describe(b.getCoordinateLabels(1, { re: 0, im: 1 })));
  assert.deepEqual(a.xAxis.numbers.submobjects.map((l: any) => l.text), ["1"]);
  assert.deepEqual(a.yAxis.numbers.submobjects.map((l: any) => l.text), ["1i"]);
});
