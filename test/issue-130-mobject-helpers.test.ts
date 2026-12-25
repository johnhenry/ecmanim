// #130 (slices 2-6): matchStyle / setCapStyle / setBackstroke, the remaining
// getters, position helpers, surround and background rectangles, and the
// ManimGL sizing helpers. Expected values follow the CE / GL definitions
// (mobject.py, vectorized_mobject.py) named beside each test.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Mobject, Group } from "../src/mobject/Mobject.ts";
import { VMobject, VGroup } from "../src/mobject/VMobject.ts";
import { Rectangle, Square, Circle, Line, Dot } from "../src/mobject/geometry.ts";
import { BackgroundRectangle } from "../src/mobject/shape_matchers.ts";
import { Color } from "../src/core/color.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < eps), `${a} vs ${b}`);
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const hex = (c: any) => Color.parse(c).toHex().toLowerCase();

// --- slice 2 -----------------------------------------------------------------

test("matchStyle copies fill, stroke, background stroke and sheen (CE match_style)", () => {
  const src = new Circle({ fillColor: "#ff0000", fillOpacity: 0.4, strokeColor: "#00ff00", strokeWidth: 7, strokeOpacity: 0.5 });
  src.setBackgroundStroke({ color: "#0000ff", width: 9, opacity: 0.3 });
  src.setSheen(0.2, V.UR);
  const dst = new Square();
  const geometry = JSON.stringify(dst.points);
  assert.equal(dst.matchStyle(src), dst);
  assert.equal(hex(dst.fillColor), "#ff0000");
  assert.equal(dst.fillOpacity, 0.4);
  assert.equal(hex(dst.strokeColor), "#00ff00");
  assert.equal(dst.strokeWidth, 7);
  assert.equal(dst.strokeOpacity, 0.5);
  assert.equal(hex(dst.backgroundStrokeColor), "#0000ff");
  assert.equal(dst.backgroundStrokeWidth, 9);
  assert.equal(dst.backgroundStrokeOpacity, 0.3);
  assert.equal(dst.sheenFactor, 0.2);
  assert.deepEqual(dst.sheenDirection, [...V.UR]);
  assert.equal(dst.gradientColors?.length, 2);
  assert.notEqual(dst.gradientColors, src.gradientColors, "colours are copied, not shared");
  assert.equal(JSON.stringify(dst.points), geometry, "geometry is untouched");
  assert.deepEqual(dst.getStyle(), src.getStyle());
});

test("matchStyle pairs submobjects like CE's make_even", () => {
  const colours = ["#ff0000", "#00ff00"];
  const src = new VGroup(...colours.map((c) => new Square({ strokeColor: c })));
  const dst = new VGroup(new Circle(), new Circle(), new Circle(), new Circle());
  dst.matchStyle(src);
  // 4 targets over 2 sources: indices 0, 0, 1, 1.
  assert.deepEqual(dst.submobjects.map((m: any) => hex(m.strokeColor)), ["#ff0000", "#ff0000", "#00ff00", "#00ff00"]);

  // A source without submobjects styles every submobject.
  const flat = new Circle({ strokeColor: "#123456", strokeWidth: 2 });
  const group = new VGroup(new Square(), new Square());
  group.matchStyle(flat);
  assert.deepEqual(group.submobjects.map((m: any) => [hex(m.strokeColor), m.strokeWidth]), [["#123456", 2], ["#123456", 2]]);

  // family = false leaves the submobjects alone.
  const untouched = new VGroup(new Square({ strokeColor: "#ffffff" }));
  untouched.matchStyle(flat, false);
  assert.equal(hex((untouched.submobjects[0] as any).strokeColor), "#ffffff");
  assert.equal(hex(untouched.strokeColor), "#123456");
});

test("setCapStyle / getCapStyle write and read lineCap on this mobject only", () => {
  const child = new Line([0, 0, 0], [1, 0, 0]);
  const parent = new VGroup(child);
  assert.equal(child.getCapStyle(), "round", "the default");
  assert.equal(parent.setCapStyle("butt"), parent);
  assert.equal(parent.lineCap, "butt");
  assert.equal(parent.getCapStyle(), "butt");
  assert.equal(child.lineCap, "round");
});

test("setBackstroke is setBackgroundStroke with ManimGL's defaults (black, width 3)", () => {
  const child = new Circle();
  const g = new VGroup(child);
  assert.equal(g.setBackstroke(), g);
  for (const m of [g, child]) {
    assert.equal(hex(m.backgroundStrokeColor), "#000000");
    assert.equal(m.backgroundStrokeWidth, 3);
  }
  child.setBackstroke("#ff00ff", 5);
  assert.equal(hex(child.backgroundStrokeColor), "#ff00ff");
  assert.equal(child.backgroundStrokeWidth, 5);
});

// --- slice 3 -----------------------------------------------------------------

test("base getStart / getEnd are copies of the mobject's own first and last points", () => {
  const m = new VMobject();
  m.setPointsAsCorners([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  near(m.getStart(), [1, 2, 3]);
  near(m.getEnd(), [7, 8, 9]);
  m.getStart()[0] = 99;
  assert.equal(m.points[0][0], 1, "a copy");
  assert.deepEqual([m.getStart(), m.getEnd()], m.getStartAndEnd());
  assert.throws(() => new Group(m).getStart(), /no points of its own/);
  assert.throws(() => new Mobject().getEnd(), /no points of its own/);
  // Subclasses with their own getStart are unaffected.
  const line = new Line([1, 0, 0], [3, 0, 0]);
  near(line.getStart(), [1, 0, 0]);
  near(line.getEnd(), [3, 0, 0]);
});

test("getAllCorners returns the eight box corners in ManimGL's order", () => {
  const m = new VMobject();
  m.setPointsAsCorners([[-1, -2, -3], [1, 2, 3]]);
  // GL: [[bb[indices[-i + 1]][i] for i in range(3)] for indices in product([0, 2], repeat=3)]
  // -> y from indices[0], x from indices[1], z from indices[2].
  assert.deepEqual(m.getAllCorners(), [
    [-1, -2, -3], [-1, -2, 3], [1, -2, -3], [1, -2, 3],
    [-1, 2, -3], [-1, 2, 3], [1, 2, -3], [1, 2, 3],
  ]);
  const flat = new Rectangle({ width: 4, height: 2 });
  assert.equal(flat.getAllCorners().length, 8);
});

test("getBoundingBoxPoint, pfp and lengthOverDim", () => {
  const r = new Rectangle({ width: 4, height: 2 }).shift([1, 1, 0]);
  near(r.getBoundingBoxPoint(V.UR), [3, 2, 0]);
  assert.deepEqual(r.getBoundingBoxPoint(V.LEFT), r.getCriticalPoint(V.LEFT));
  close(r.lengthOverDim(0), 4);
  close(r.lengthOverDim(1), 2);
  close(r.lengthOverDim(2), 0);
  const line = new Line([0, 0, 0], [4, 0, 0]);
  assert.deepEqual(line.pfp(0.25), line.pointFromProportion(0.25));
  near(line.pfp(0.25), [1, 0, 0], 1e-6);
});

// --- slice 4 -----------------------------------------------------------------

test("alignOnBorder puts the edge buff inside the frame edge (CE align_on_border)", () => {
  const sq = new Square({ sideLength: 2 }).shift([1, 1, 0]);
  sq.alignOnBorder(V.RIGHT);
  near(sq.getCenter(), [14.222 / 2 - 0.5 - 1, 1, 0]);
  sq.alignOnBorder(V.UL, 0);
  near(sq.getCorner(V.UL), [-14.222 / 2, 4, 0]);
  sq.alignOnBorder(V.DOWN, 1, { width: 10, height: 6 });
  near(sq.getBottom(), [-14.222 / 2 + 1, -2, 0]);
});

test("shiftOntoScreen moves an overflowing mobject back in and leaves others alone", () => {
  const inside = new Square({ sideLength: 2 }).shift([1, 1, 0]);
  const before = JSON.stringify(inside.points);
  inside.shiftOntoScreen();
  assert.equal(JSON.stringify(inside.points), before);

  const out = new Square({ sideLength: 2 }).shift([10, -7, 0]);
  assert.equal(out.shiftOntoScreen(), out);
  near(out.getRight(), [14.222 / 2 - 0.5, -3.5 + 1, 0]);
  near(out.getBottom(), [14.222 / 2 - 0.5 - 1, -3.5, 0]);

  const custom = new Square({ sideLength: 2 }).shift([-9, 0, 0]);
  custom.shiftOntoScreen({ buff: 0, frame: { width: 10, height: 6 } });
  near(custom.getLeft(), [-5, 0, 0]);
});

test("isOffScreen is true only when the box is wholly outside the frame", () => {
  assert.equal(new Square().isOffScreen(), false);
  assert.equal(new Square({ sideLength: 2 }).shift([7.5, 0, 0]).isOffScreen(), false, "straddling the edge");
  assert.equal(new Square({ sideLength: 2 }).shift([9, 0, 0]).isOffScreen(), true);
  assert.equal(new Square({ sideLength: 2 }).shift([-9, 0, 0]).isOffScreen(), true);
  assert.equal(new Square({ sideLength: 2 }).shift([0, 6, 0]).isOffScreen(), true);
  assert.equal(new Square({ sideLength: 2 }).shift([0, -6, 0]).isOffScreen(), true);
  assert.equal(new Square({ sideLength: 2 }).shift([4, 0, 0]).isOffScreen({ width: 4, height: 4 }), true);
});

test("spaceOutSubmobjects spreads the submobjects and keeps their size", () => {
  const a = new Square({ sideLength: 1 }).shift([-1, 0, 0]);
  const b = new Square({ sideLength: 1 }).shift([1, 0, 0]);
  const g = new VGroup(a, b);
  assert.equal(g.spaceOutSubmobjects(2), g);
  near(a.getCenter(), [-2, 0, 0]);
  near(b.getCenter(), [2, 0, 0]);
  close(a.getWidth(), 1);
  close(b.getHeight(), 1);
  g.spaceOutSubmobjects();
  near(b.getCenter(), [3, 0, 0]);
});

test("stretchAboutPoint, stretchInPlace, applyToFamily, applyFunctionToPosition", () => {
  const r = new Rectangle({ width: 2, height: 2 });
  r.stretchAboutPoint(2, 0, [-1, 0, 0]);
  near(r.getLeft(), [-1, 0, 0]);
  near(r.getRight(), [3, 0, 0]);
  r.stretchInPlace(0.5, 0);
  near(r.getCenter(), [1, 0, 0]);
  close(r.getWidth(), 2);

  const g = new VGroup(new Square(), new VGroup(new Circle()));
  const seen: string[] = [];
  assert.equal(g.applyToFamily((m) => seen.push(m.constructor.name)), g);
  assert.deepEqual(seen, ["Square", "Circle"], "only members with points");

  const sq = new Square({ sideLength: 2 }).shift([1, 2, 0]);
  sq.applyFunctionToPosition((p) => [p[0] * 2, p[1] * -1, 0]);
  near(sq.getCenter(), [2, -2, 0]);
  close(sq.getWidth(), 2);
  const pair = new VGroup(new Dot().moveTo([1, 0, 0]), new Dot().moveTo([0, 1, 0]));
  pair.applyFunctionToSubmobjectPositions((p) => [p[0] + 1, p[1] + 1, 0]);
  near(pair.submobjects[0].getCenter(), [2, 1, 0]);
  near(pair.submobjects[1].getCenter(), [1, 2, 0]);
});

test("repeat multiplies the points and keeps the shape", () => {
  const sq = new Square();
  const n = sq.points.length;
  const box = sq.getBoundingBox();
  assert.equal(sq.repeat(3), sq);
  assert.equal(sq.points.length, 3 * n);
  assert.deepEqual(sq.subpathStarts, [0, n, 2 * n]);
  assert.deepEqual(sq.points.slice(n, 2 * n), sq.points.slice(0, n));
  assert.notEqual(sq.points[n], sq.points[0], "points are copies");
  assert.deepEqual(sq.getBoundingBox(), box);
  const same = new Square();
  same.repeat(1);
  assert.equal(same.points.length, n);
  const g = new VGroup(new Circle());
  g.repeat(2);
  assert.equal(g.points.length, 0);
  assert.equal(g.submobjects[0].points.length, 2 * new Circle().points.length);
});

// --- slice 5 -----------------------------------------------------------------

test("surround replaces then scales by (length + buff) / length (CE surround)", () => {
  const target = new Rectangle({ width: 4, height: 2 }).shift([3, 1, 0]);
  const ring = new Square({ sideLength: 2 }); // Circle has its own surround, as in CE
  assert.equal(ring.surround(target), ring);
  near(ring.getCenter(), [3, 1, 0], 1e-6);
  close(ring.getWidth(), 4.25, 1e-6);
  const box = new Rectangle({ width: 1, height: 1 });
  box.surround(target, { dimToMatch: 1, stretch: true, buff: 1 });
  // replace(stretch) -> 4 x 2, then scaled by (2 + 1) / 2.
  close(box.getWidth(), 6, 1e-6);
  close(box.getHeight(), 3, 1e-6);
  near(box.getCenter(), [3, 1, 0], 1e-6);
});

test("addBackgroundRectangle puts a BackgroundRectangle behind the submobjects", () => {
  const a = new Square({ sideLength: 2 }), b = new Square({ sideLength: 2 }).shift([4, 0, 0]);
  const g = new VGroup(a, b);
  assert.equal(g.addBackgroundRectangle(), g);
  const rect = g.backgroundRectangle as any;
  assert.ok(rect instanceof BackgroundRectangle);
  assert.equal(g.submobjects[0], rect, "added to the back");
  assert.deepEqual(g.submobjects.slice(1), [a, b]);
  assert.equal(rect.fillOpacity, 0.75);
  assert.equal(hex(rect.fillColor), "#000000");
  close(rect.getWidth(), 6);
  close(rect.getHeight(), 2);
  near(rect.getCenter(), [2, 0, 0]);

  const styled = new VGroup(new Square());
  styled.addBackgroundRectangle({ color: "#ff0000", opacity: 0.5, buff: 0.5 });
  const r2 = styled.backgroundRectangle as any;
  assert.equal(hex(r2.fillColor), "#ff0000");
  assert.equal(r2.fillOpacity, 0.5);
  close(r2.getWidth(), 3);
  const dup = g.copy();
  assert.notEqual(dup.backgroundRectangle, rect, "a copy points at its own rectangle");
  assert.equal(dup.backgroundRectangle, dup.submobjects[0]);
  assert.equal(new Square().backgroundRectangle, undefined);
  assert.ok(!Object.keys(new Square()).includes("backgroundRectangle"), "no new own property on mobjects that do not use it");
});

test("addBackgroundRectangleToSubmobjects / ...ToFamilyMembersWithPoints", () => {
  const g = new VGroup(new VGroup(new Square()), new VGroup(new Circle()));
  g.addBackgroundRectangleToSubmobjects({ opacity: 1 });
  assert.equal(g.backgroundRectangle, undefined);
  for (const m of g.submobjects) {
    assert.ok(m.backgroundRectangle instanceof BackgroundRectangle);
    assert.equal(m.submobjects[0], m.backgroundRectangle);
    assert.equal((m.backgroundRectangle as any).fillOpacity, 1);
  }
  const h = new VGroup(new Square(), new VGroup(new Circle()));
  h.addBackgroundRectangleToFamilyMembersWithPoints();
  assert.equal(h.backgroundRectangle, undefined);
  assert.ok(h.submobjects[0].backgroundRectangle instanceof BackgroundRectangle);
  assert.ok(h.submobjects[1].submobjects[0].backgroundRectangle instanceof BackgroundRectangle);
  assert.equal(h.submobjects[1].backgroundRectangle, undefined);
});

// --- slice 6 -----------------------------------------------------------------

test("setMaxWidth / setMinWidth and friends only act past the limit", () => {
  const r = new Rectangle({ width: 4, height: 2 });
  r.setMaxWidth(10);
  close(r.getWidth(), 4);
  assert.equal(r.setMaxWidth(2), r);
  close(r.getWidth(), 2);
  close(r.getHeight(), 1, 1e-9);
  r.setMinHeight(0.5);
  close(r.getHeight(), 1);
  r.setMinHeight(3);
  close(r.getHeight(), 3);
  close(r.getWidth(), 6);
  r.setMaxHeight(1.5);
  close(r.getWidth(), 3);
  r.setMinWidth(6, true);
  close(r.getWidth(), 6);
  close(r.getHeight(), 1.5);

  const box = new VMobject();
  box.setPointsAsCorners([[0, 0, 0], [1, 1, 2]]);
  box.setDepth(4);
  close(box.getDepth(), 4);
  close(box.getWidth(), 2);
  box.setMaxDepth(1);
  close(box.getDepth(), 1);
  box.setMinDepth(2, true);
  close(box.getDepth(), 2);
  close(box.getWidth(), 0.5);
  box.setMaxDepth(5).setMinDepth(1);
  close(box.getDepth(), 2);
});

test("setShape stretches to the sizes given", () => {
  const r = new Rectangle({ width: 4, height: 2 });
  assert.equal(r.setShape(1, 5), r);
  close(r.getWidth(), 1);
  close(r.getHeight(), 5);
  r.setShape(null, 2);
  close(r.getWidth(), 1);
  close(r.getHeight(), 2);
  r.setShape(3);
  close(r.getWidth(), 3);
  close(r.getHeight(), 2);
});

test("arrangeToFitWidth spaces the submobjects evenly across the width (GL arrange_to_fit_dim)", () => {
  const mk = () => new VGroup(new Square({ sideLength: 1 }), new Square({ sideLength: 2 }), new Square({ sideLength: 1 }));
  const g = mk().shift([5, 1, 0]);
  const centre = g.getCenter();
  assert.equal(g.arrangeToFitWidth(10), g);
  close(g.getWidth(), 10);
  near(g.getCenter(), [centre[0], centre[1], 0]);
  // total 4, two gaps of 3.
  const [a, b, c] = g.submobjects;
  close(b.getLeft()[0] - a.getRight()[0], 3);
  close(c.getLeft()[0] - b.getRight()[0], 3);
  // about an edge: that edge stays put.
  const h = mk();
  h.arrange(V.RIGHT, 0);
  const left = h.getLeft();
  h.arrangeToFitWidth(8, V.LEFT);
  near(h.getLeft(), left);
  close(h.getWidth(), 8);
  const v = mk();
  v.arrangeToFitHeight(7);
  close(v.getHeight(), 7);
  const single = new VGroup(new Square());
  const before = JSON.stringify(single.submobjects[0].points);
  assert.equal(single.arrangeToFitWidth(9), single);
  assert.equal(JSON.stringify(single.submobjects[0].points), before);
});

test("replicate returns a group of copies (VGroup for a VMobject, Group otherwise)", () => {
  const sq = new Square({ strokeColor: "#ff0000" });
  const copies = sq.replicate(3);
  assert.ok(copies instanceof VGroup);
  assert.equal(copies.submobjects.length, 3);
  for (const c of copies.submobjects) {
    assert.ok(c instanceof Square);
    assert.notEqual(c, sq);
    assert.deepEqual(c.points, sq.points);
  }
  const plain = new Mobject();
  const group = plain.replicate(2);
  assert.ok(group instanceof Group && !(group instanceof VGroup));
  assert.equal(group.submobjects.length, 2);
});

test("getGrid lays copies out in rows and can group them (GL get_grid)", () => {
  const sq = new Square({ sideLength: 1 });
  const grid = sq.getGrid(2, 3, { buff: 0.5 });
  assert.ok(grid instanceof VGroup);
  assert.equal(grid.submobjects.length, 6);
  const expected = sq.replicate(6).arrangeInGrid({ rows: 2, cols: 3, buff: 0.5 });
  assert.deepEqual(grid.submobjects.map((m) => m.getCenter()), expected.submobjects.map((m) => m.getCenter()));
  close(grid.getWidth(), 4);
  close(grid.getHeight(), 2.5);
  // row-major: the first three share a y.
  const ys = grid.submobjects.map((m) => m.getCenter()[1]);
  close(ys[0], ys[2]);
  assert.ok(ys[0] > ys[3]);

  close(sq.getGrid(2, 3, { height: 5 }).getHeight(), 5);
  close(sq.getGrid(2, 3, { width: 7 }).getWidth(), 7);

  const rows = sq.getGrid(2, 3, { groupByRows: true });
  assert.equal(rows.submobjects.length, 2);
  assert.ok(rows.submobjects.every((r) => r instanceof VGroup && r.submobjects.length === 3));
  close(rows.submobjects[0].getHeight(), 1);

  const cols = sq.getGrid(2, 3, { groupByCols: true });
  assert.equal(cols.submobjects.length, 3);
  assert.ok(cols.submobjects.every((c) => c.submobjects.length === 2));
  close(cols.submobjects[0].getWidth(), 1);
  assert.ok(cols.submobjects[0].getCenter()[0] < cols.submobjects[1].getCenter()[0]);
});
