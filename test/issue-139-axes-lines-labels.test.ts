// Axes helpers, slices 2 and 3 of #139: getLineFromAxisToPoint, lineFunc /
// lineConfig on the line helpers, edge / rotation on the axis labels, and
// dot / dotConfig on getGraphLabel. All additive: the old calls are pinned.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Axes } from "../src/mobject/coordinate_systems.ts";
import { Line, DashedLine, Dot } from "../src/mobject/geometry.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { Color } from "../src/core/color.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const hex = (c: any) => Color.parse(c).toHex().toLowerCase();
const mkAxes = () => new Axes({ xRange: [-4, 4, 1], yRange: [-2, 6, 1], xLength: 8, yLength: 4 });

test("getLineFromAxisToPoint: dashed, white, width 2, from the foot on the axis to the point", () => {
  const ax = mkAxes();
  const p = ax.coordsToPoint(2, 3);
  const fromX = ax.getLineFromAxisToPoint(0, p);
  assert.ok(fromX instanceof DashedLine);
  assert.ok(near(fromX.getStart(), ax.coordsToPoint(2, 0)), "starts on the x-axis below the point");
  assert.ok(near(fromX.getEnd(), p));
  assert.equal(fromX.strokeWidth, 2);
  assert.equal(hex(fromX.strokeColor), "#ffffff");

  const fromY = ax.getLineFromAxisToPoint(1, p);
  assert.ok(near(fromY.getStart(), ax.coordsToPoint(0, 3)), "starts on the y-axis beside the point");
  assert.ok(near(fromY.getEnd(), p));
});

test("getLineFromAxisToPoint: lineFunc, lineConfig, color and strokeWidth", () => {
  const ax = mkAxes();
  const p = ax.coordsToPoint(-1, 4);
  const solid = ax.getLineFromAxisToPoint(0, p, { lineFunc: Line, color: "#ff0000", strokeWidth: 5 });
  assert.ok(!(solid instanceof DashedLine));
  assert.equal(solid.strokeWidth, 5);
  assert.equal(hex(solid.strokeColor), "#ff0000");
  const dashed = ax.getLineFromAxisToPoint(1, p, { lineConfig: { numDashes: 4 } }) as DashedLine;
  assert.equal(dashed.numDashes, 4);
  assert.throws(() => ax.getLineFromAxisToPoint(2, p), /index must be 0/);
});

test("getHorizontalLine / getVerticalLineToPoint / getLinesToPoint take lineFunc and lineConfig", () => {
  const ax = mkAxes();
  const p = ax.coordsToPoint(3, 5);
  const h = ax.getHorizontalLine(p, { lineFunc: DashedLine, lineConfig: { numDashes: 6 } }) as DashedLine;
  assert.ok(h instanceof DashedLine);
  assert.equal(h.numDashes, 6);
  const v = ax.getVerticalLineToPoint(p, { lineFunc: DashedLine });
  assert.ok(v instanceof DashedLine);
  const both = ax.getLinesToPoint(p, { lineFunc: DashedLine, lineConfig: { strokeWidth: 7 } });
  assert.equal(both.submobjects.length, 2);
  for (const l of both.submobjects) {
    assert.ok(l instanceof DashedLine);
    assert.equal((l as Line).strokeWidth, 7);
  }
});

test("without the new options the line helpers build what they built before", () => {
  const ax = mkAxes();
  const p = ax.coordsToPoint(3, 5);
  for (const line of [ax.getHorizontalLine(p), ax.getVerticalLineToPoint(p), ...ax.getLinesToPoint(p).submobjects as Line[]]) {
    assert.equal(line.constructor, Line, "a plain solid Line");
    assert.equal(hex(line.strokeColor), hex(ax.color));
    assert.equal(line.points.length, 4);
  }
  assert.ok(near(ax.getHorizontalLine(p).getStart(), ax.coordsToPoint(0, 5)));
  assert.ok(near(ax.getHorizontalLine(p).getEnd(), p));
  assert.ok(near(ax.getVerticalLineToPoint(p).getStart(), ax.coordsToPoint(3, 0)));
  assert.ok(near(ax.getVerticalLineToPoint(p).getEnd(), p));
  // An options object with only a colour is the pre-existing form.
  assert.equal(hex(ax.getHorizontalLine(p, { color: "#00ff00" }).strokeColor), "#00ff00");
});

test("axis labels: edge places the label beside that edge of the axis, rotation turns it", () => {
  const ax = mkAxes();
  const mk = () => new Text("time");
  const plain = ax.getXAxisLabel(mk());
  // Default: next to the end of the axis line, up and to the right (unchanged).
  const expected = mk().nextTo(ax.xAxis.axisLine.getEnd(), V.UR, 0.2);
  assert.ok(near(plain.getCenter(), expected.getCenter()));

  const left = ax.getXAxisLabel(mk(), { edge: V.LEFT, direction: V.LEFT });
  assert.ok(left.getRight()[0] < ax.xAxis.getLeft()[0], "left of the axis");
  assert.ok(Math.abs(left.getCenter()[1] - ax.xAxis.getCenter()[1]) < 1e-9);

  const top = ax.getYAxisLabel(mk(), { edge: V.UP, direction: V.UP, buff: 0.3 });
  assert.ok(Math.abs(top.getBottom()[1] - (ax.yAxis.getTop()[1] + 0.3)) < 1e-9);

  const upright = ax.getYAxisLabel(mk());
  const turned = ax.getYAxisLabel(mk(), { rotation: Math.PI / 2 });
  assert.ok(Math.abs(turned.getWidth() - upright.getHeight()) < 1e-6, "width and height swap");
  assert.ok(Math.abs(turned.getHeight() - upright.getWidth()) < 1e-6);
  const same = ax.getYAxisLabel(mk(), { rotation: 0 });
  assert.ok(near(same.getCenter(), upright.getCenter()));
});

test("getGraphLabel: dot adds a Dot on the graph and exposes it as label.dot", () => {
  const ax = mkAxes();
  const graph = ax.plot((x: number) => x * x * 0.3);
  const mk = () => new Text("f");
  const plain = ax.getGraphLabel(graph, mk(), { x: 2 });
  assert.equal((plain as any).dot, undefined);
  assert.equal(plain.submobjects.filter((m) => m instanceof Dot).length, 0, "no dot unless asked");

  const withDot = ax.getGraphLabel(graph, mk(), { x: 2, dot: true, dotConfig: { radius: 0.2, color: "#ff8800" } });
  const dot = (withDot as any).dot;
  assert.ok(dot instanceof Dot);
  assert.ok(withDot.submobjects.includes(dot));
  assert.ok(near(dot.getCenter(), ax.inputToGraphPoint(2, graph), 1e-6));
  assert.ok(Math.abs(dot.getWidth() - 0.4) < 1e-6);
  assert.equal(hex(dot.fillColor), "#ff8800");
});
