// #130 (first slice): read-only style and bounding-box getters. Expected
// values follow the Manim CE definitions (mobject.py get_critical_point,
// vectorized_mobject.py get_fill_color ... get_style).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Mobject } from "../src/mobject/Mobject.ts";
import { VMobject, VGroup } from "../src/mobject/VMobject.ts";
import { Rectangle, Square, Circle } from "../src/mobject/geometry.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < eps);

test("getCriticalPoint / getEdgeCenter pick min, centre or max per axis", () => {
  const r = new Rectangle({ width: 4, height: 2 }).shift([1, 1, 0]) as any;
  assert.ok(near(r.getCriticalPoint(V.UR), [3, 2, 0]));
  assert.ok(near(r.getCriticalPoint(V.ORIGIN), [1, 1, 0]));
  assert.ok(near(r.getEdgeCenter(V.LEFT), [-1, 1, 0]));
  assert.ok(near(r.getEdgeCenter(V.DOWN), [1, 0, 0]));
  // Same answer as the existing getters.
  assert.deepEqual(r.getEdgeCenter(V.UP), r.getTop());
  assert.deepEqual(r.getCriticalPoint(V.DL), r.getCorner(V.DL));
});

test("getZenith / getNadir are the centres of the +z and -z faces", () => {
  const m = new VMobject() as any;
  m.setPointsAsCorners([[0, 0, -1], [2, 4, 3]]);
  assert.ok(near(m.getZenith(), [1, 2, 3]));
  assert.ok(near(m.getNadir(), [1, 2, -1]));
});

test("point-count queries read the mobject's own points", () => {
  const sq = new Square() as any;
  const group = new VGroup(sq, new VGroup()) as any;
  assert.equal(sq.getNumPoints(), sq.points.length);
  assert.equal(sq.hasPoints(), true);
  assert.equal(sq.hasNoPoints(), false);
  assert.equal(group.getNumPoints(), 0, "a group has no points of its own");
  assert.equal(group.hasPoints(), false);
  assert.equal(group.hasNoPoints(), true);
  assert.deepEqual(group.familyMembersWithPoints(), [sq]);
  assert.deepEqual(group.nonemptySubmobjects(), [sq], "the empty VGroup is dropped");
  assert.equal((new Mobject() as any).hasNoPoints(), true);
});

test("style getters return this mobject's values, and colours are copies", () => {
  const c = new Circle({ fillColor: "#FF0000", fillOpacity: 0.25, strokeColor: "#00FF00", strokeWidth: 6, strokeOpacity: 0.5 }) as any;
  c.setBackgroundStroke({ color: "#0000FF", width: 3, opacity: 0.75 });
  assert.equal(c.getFillColor().toHex().toUpperCase(), "#FF0000");
  assert.equal(c.getFillOpacity(), 0.25);
  assert.equal(c.getStrokeColor().toHex().toUpperCase(), "#00FF00");
  assert.equal(c.getStrokeWidth(), 6);
  assert.equal(c.getStrokeOpacity(), 0.5);
  assert.equal(c.getStrokeColor(true).toHex().toUpperCase(), "#0000FF");
  assert.equal(c.getStrokeWidth(true), 3);
  assert.equal(c.getStrokeOpacity(true), 0.75);
  c.strokeWidth = -2;
  assert.equal(c.getStrokeWidth(), 0, "CE clamps a negative stroke width to 0");
  c.getFillColor().r = 0;
  assert.equal(c.getFillColor().toHex().toUpperCase(), "#FF0000", "mutating the returned colour does not touch the mobject");
});

test("getStyle round-trips through setStyle and leaves the source untouched", () => {
  const a = new Circle({ fillColor: "#FF0000", fillOpacity: 0.25, strokeColor: "#00FF00", strokeWidth: 6, strokeOpacity: 0.5 }) as any;
  const before = JSON.stringify(a);
  const style = a.getStyle();
  assert.deepEqual(Object.keys(style), [
    "fillColor", "fillOpacity", "strokeColor", "strokeWidth", "strokeOpacity",
    "backgroundStrokeColor", "backgroundStrokeWidth", "backgroundStrokeOpacity", "sheenFactor", "sheenDirection",
  ]);
  const b = new Square() as any;
  b.setStyle({ ...style, family: false });
  assert.equal(b.fillColor.toHex(), a.fillColor.toHex());
  assert.equal(b.fillOpacity, 0.25);
  assert.equal(b.strokeColor.toHex(), a.strokeColor.toHex());
  assert.equal(b.strokeWidth, 6);
  assert.equal(b.strokeOpacity, 0.5);
  assert.equal(JSON.stringify(a), before, "getStyle is read-only");
});
