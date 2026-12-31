// #139: CE's options for getRiemannRectangles and getSecantSlopeGroup. The
// numbers of the first test were taken from the version before them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Axes, Color, colorGradient, initMathTex, invertColor } from "../src/index.ts";

await initMathTex();

const ax = new Axes({ xRange: [-2, 4, 1], yRange: [-4, 4, 1], xLength: 6, yLength: 8 });
const line = ax.plot((x) => x);
const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));
const hex = (c: any) => Color.parse(c).toHex();
const box = (m: any) => { const b = m.getBoundingBox(); return [b.min[0], b.min[1], b.max[0], b.max[1]]; };
const area = (x0: number, y0: number, x1: number, y1: number) => [...ax.c2p(x0, y0).slice(0, 2), ...ax.c2p(x1, y1).slice(0, 2)];

/** What drew the picture of the versions before the defaults of Manim CE. */
const before = { dx: 1, gradient: false, blend: true, showSignedArea: false, widthScaleFactor: 1 };

test("the picture of before: steps of the axis, colors take turns, border like the fill", () => {
  const rects = ax.getRiemannRectangles(line, { ...before, color: ["#ff0000", "#00ff00"] }).submobjects as any[];
  assert.equal(rects.length, 5, "the one of height 0 is left out");
  near(box(rects[0]), area(-2, -2, -1, 0));
  assert.deepEqual(rects.map((r) => hex(r.fillColor)), ["#ff0000", "#00ff00", "#00ff00", "#ff0000", "#00ff00"]);
  for (const r of rects) { assert.equal(hex(r.strokeColor), hex(r.fillColor)); assert.equal(r.strokeWidth, 1); assert.equal(r.fillOpacity, 1); }
});

test("showSignedArea, gradient, strokeColor, blend", () => {
  const colors = ["#ff0000", "#0000ff"];
  const opts = { xRange: [-2, 4], dx: 1, inputSampleType: "center" as const, color: colors, gradient: true, showSignedArea: false, strokeColor: "#000000" };
  const even = colorGradient(colors, 6).map(hex);
  const rects = ax.getRiemannRectangles(line, opts).submobjects as any[];
  assert.deepEqual(rects.map((r) => hex(r.fillColor)), even);
  assert.ok(rects.every((r) => hex(r.strokeColor) === "#000000" && r.strokeWidth === 1));
  const signed = ax.getRiemannRectangles(line, { ...opts, showSignedArea: true, blend: true }).submobjects as any[];
  assert.deepEqual(signed.map((r) => hex(r.fillColor)), even.map((c, i) => (i < 2 ? hex(invertColor(c)) : c)));
  assert.ok(signed.every((r) => hex(r.strokeColor) === hex(r.fillColor)));
});

test("boundedGraph and widthScaleFactor", () => {
  const [a, b] = ax.getRiemannRectangles(line, { xRange: [1, 3], dx: 1, boundedGraph: () => 3.5, showSignedArea: true, widthScaleFactor: 1.5, color: "#ffffff" }).submobjects as any[];
  near(box(a), area(1, 1, 2.5, 3.5));
  near(box(b), area(2, 2, 3.5, 3.5));
  assert.equal(hex(a.fillColor), "#000000", "below the other graph");
});

test("getSecantSlopeGroup: parts, no secant, names of CE", () => {
  const all = ax.getSecantSlopeGroup(1, line, { dx: 1, dxLabel: "dx", dfLabel: "dy", secantLineLength: 3, dfLineColor: "#8888ff" });
  assert.deepEqual(all.submobjects, [all.dxLine, all.dfLine, all.secantLine, all.dxLabel, all.dfLabel]);
  assert.equal(hex(all.dfLine.strokeColor), "#8888ff");
  near([all.secantLine!.getLength()], [3]);
  const some = ax.getSecantSlopeGroup(1, line, { includeSecantLine: false, dyLineColor: "#ff0000", dyLabel: "dy" });
  assert.deepEqual(some.submobjects, [some.dxLine, some.dfLine, some.dfLabel]);
  assert.equal(some.secantLine, undefined);
  assert.equal(hex(some.dfLine.strokeColor), "#ff0000");
});
