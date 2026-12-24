// #132 slices 1 and 2: VectorizedPoint and VDict (Manim CE).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, Square, Triangle, VectorizedPoint } from "../src/mobject/geometry.ts";
import { VDict } from "../src/mobject/vdict.ts";
import { initMathTex } from "../src/mobject/mathtex.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Transform } from "../src/animation/Animation.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import * as V from "../src/core/math/vector.ts";

// --- VectorizedPoint ---------------------------------------------------------

test("VectorizedPoint: one point at the location, nothing to draw", () => {
  const p = new VectorizedPoint([1, 2, 0]);
  assert.ok(p instanceof VMobject);
  assert.deepEqual(p.points, [[1, 2, 0]]);
  assert.deepEqual(p.getLocation(), [1, 2, 0]);
  assert.deepEqual(p.getCenter(), [1, 2, 0]);
  assert.equal(p.fillOpacity, 0);
  assert.equal(p.strokeWidth, 0);
  assert.equal(p.getNumCurves(), 0);
});

test("VectorizedPoint: defaults, config form, artificial sizes", () => {
  assert.deepEqual(new VectorizedPoint().getLocation(), [0, 0, 0]);
  const p = new VectorizedPoint({ location: [3, 0, 1], artificialWidth: 0.5 });
  assert.deepEqual(p.getLocation(), [3, 0, 1]);
  assert.equal(p.getWidth(), 0.5);
  assert.equal(p.getHeight(), 0.01);
  const q = new VectorizedPoint([1, 1], { artificialHeight: 2 });
  assert.deepEqual(q.getLocation(), [1, 1, 0]);
  assert.equal(q.getHeight(), 2);
});

test("VectorizedPoint: setLocation, shift, moveTo and copy", () => {
  const p = new VectorizedPoint([1, 0, 0]);
  const loc = p.getLocation();
  loc[0] = 99; // a copy, not the stored point
  assert.deepEqual(p.getLocation(), [1, 0, 0]);
  p.setLocation([0, 2, 0]);
  assert.deepEqual(p.getLocation(), [0, 2, 0]);
  p.shift([1, 1, 0]);
  assert.deepEqual(p.getLocation(), [1, 3, 0]);
  p.moveTo([-1, -1, 0]);
  assert.ok(V.equals(p.getLocation(), [-1, -1, 0], 1e-12));
  const c = p.copy();
  c.setLocation([5, 5, 0]);
  assert.ok(V.equals(p.getLocation(), [-1, -1, 0], 1e-12));
  assert.ok(c instanceof VectorizedPoint);
});

test("VectorizedPoint: other mobjects can be placed against it, and it groups", () => {
  const p = new VectorizedPoint([2, 0, 0]);
  const sq = new Square({ sideLength: 1 }).nextTo(p, V.RIGHT, 0);
  assert.ok(Math.abs(sq.getBoundingBox().min[0] - 2) < 1e-9);
  const g = new VGroup(p, new Circle({ radius: 1 }));
  assert.ok(V.equals(g.getBoundingBox().max, [2, 1, 0], 1e-9));
});

test("VectorizedPoint: Transform from a point into a shape ends on the shape", () => {
  const p = new VectorizedPoint([1, 1, 0]);
  const target = new Circle({ radius: 1 });
  const anim = new Transform(p, target);
  anim.begin();
  anim.interpolate(0);
  assert.ok(V.equals(p.getCenter(), [1, 1, 0], 1e-9));
  for (const pt of p.points) assert.ok(V.equals(pt, [1, 1, 0], 1e-9), "every point starts at the location");
  anim.interpolate(1);
  assert.ok(V.equals(p.getCenter(), [0, 0, 0], 1e-6));
  assert.ok(Math.abs((p.getBoundingBox().max[0] - p.getBoundingBox().min[0]) - 2) < 1e-6);
});

test("VectorizedPoint: the SVG and Canvas renderers accept a one-point path", async () => {
  const p = new VectorizedPoint([1, 1, 0]);
  const svg = new SVGRenderer(new Camera({ pixelWidth: 64, pixelHeight: 64 }));
  assert.doesNotThrow(() => svg.renderToString([p]));
  // Even when given a stroke and a fill it has no curve to draw.
  const loud = new VectorizedPoint([0, 0, 0], { strokeWidth: 4, fillOpacity: 1, color: "#FF0000" });
  assert.doesNotThrow(() => svg.renderToString([loud]));
  const mod = await import("@napi-rs/canvas").then((m) => m, () => null);
  if (!mod) return;
  const canvas = mod.createCanvas(64, 64);
  const ctx = canvas.getContext("2d");
  const renderer = new CanvasRenderer(ctx, new Camera({ pixelWidth: 64, pixelHeight: 64 }), { createCanvas: (w: number, h: number) => mod.createCanvas(w, h) });
  renderer.renderScene([]);
  const empty = Buffer.from(ctx.getImageData(0, 0, 64, 64).data);
  renderer.renderScene([p, loud]);
  assert.ok(empty.equals(Buffer.from(ctx.getImageData(0, 0, 64, 64).data)), "the frame is the same as an empty one");
});

// --- VDict ---------------------------------------------------------------------

test("VDict: built from a plain object, children in insertion order", () => {
  const sq = new Square(), ci = new Circle();
  const d = new VDict({ sq, ci });
  assert.ok(d instanceof VMobject);
  assert.ok(!(d instanceof VGroup), "CE's VDict is a VMobject, not a VGroup");
  assert.deepEqual(d.submobjects, [sq, ci]);
  assert.equal(d.get("sq"), sq);
  assert.equal(d.get("ci"), ci);
  assert.equal(d.get("nope"), undefined);
  assert.ok(d.has("sq"));
  assert.ok(!d.has("nope"));
  assert.deepEqual(d.getAllSubmobjects(), [sq, ci]);
});

test("VDict: built from pairs or a Map, with non-string keys", () => {
  const a = new Square(), b = new Circle();
  const key = { id: 1 };
  const d = new VDict([[1, a], [key, b]]);
  assert.equal(d.get(1), a);
  assert.equal(d.get(key), b);
  assert.ok(!d.has("1"), "the number 1 and the string \"1\" are different keys");
  const m = new VDict(new Map<any, any>([["x", a]]));
  assert.equal(m.get("x"), a);
  assert.deepEqual(new VDict().submobjects, []);
});

test("VDict: set replaces an existing key's mobject and adds a new one", () => {
  const sq = new Square(), ci = new Circle(), tri = new Triangle();
  const d = new VDict({ sq, ci });
  assert.equal(d.set("sq", tri), d);
  assert.equal(d.get("sq"), tri);
  assert.deepEqual(d.submobjects, [ci, tri], "the old mobject is gone; the new one is last, as in CE");
  d.set("new", sq);
  assert.deepEqual(d.submobjects, [ci, tri, sq]);
  assert.throws(() => d.set("bad", 3 as any), TypeError);
});

test("VDict: addKeyValuePair and add(mapping)", () => {
  const sq = new Square(), ci = new Circle(), tri = new Triangle();
  const d = new VDict();
  d.addKeyValuePair("sq", sq);
  d.add({ ci }, [["tri", tri]]);
  assert.deepEqual(d.submobjects, [sq, ci, tri]);
  assert.equal(d.get("tri"), tri);
  // A plain mobject is still accepted, as a child with no key.
  const extra = new Circle();
  d.add(extra);
  assert.deepEqual(d.submobjects, [sq, ci, tri, extra]);
  assert.deepEqual(d.getAllSubmobjects(), [sq, ci, tri]);
});

test("VDict: remove by key, by mobject, and an unknown key throws", () => {
  const sq = new Square(), ci = new Circle(), tri = new Triangle();
  const d = new VDict({ sq, ci, tri });
  assert.equal(d.remove("sq"), d);
  assert.deepEqual(d.submobjects, [ci, tri]);
  assert.ok(!d.has("sq"));
  d.remove(ci);
  assert.deepEqual(d.submobjects, [tri]);
  assert.ok(!d.has("ci"), "removing the mobject drops its key");
  assert.throws(() => d.remove("sq"), /no key "sq"/);
  d.remove("tri");
  assert.deepEqual(d.submobjects, []);
});

test("VDict: moves and styles as one mobject", () => {
  const d = new VDict({ a: new Square({ sideLength: 2 }), b: new Circle({ radius: 1 }).shift([4, 0, 0]) });
  d.shift([0, 1, 0]);
  assert.ok(V.equals(d.get("a")!.getCenter(), [0, 1, 0], 1e-9));
  assert.ok(V.equals(d.get("b")!.getCenter(), [4, 1, 0], 1e-9));
  assert.ok(V.equals(d.getCenter(), [2, 1, 0], 1e-9));
});

test("VDict: a copy has its own lookup that names its own children", () => {
  const d = new VDict({ a: new Square(), b: new Circle() });
  const c = d.copy();
  assert.ok(c instanceof VDict);
  assert.notEqual(c.submobDict, d.submobDict);
  assert.equal(c.get("a"), c.submobjects[0]);
  assert.notEqual(c.get("a"), d.get("a"));
  c.set("z", new Triangle());
  assert.ok(!d.has("z"));
  assert.equal(d.submobjects.length, 2);
  // An empty dict must not share its Map with the copy either.
  const e = new VDict();
  const ec = e.copy();
  ec.set("k", new Square());
  assert.ok(!e.has("k"));
  // Nested in a group: the copy of the group holds a dict that names its own children.
  const g = new VGroup(d);
  const gc = g.copy();
  const dc = gc.submobjects[0] as VDict;
  assert.equal(dc.get("b"), dc.submobjects[1]);
});

test("VDict: showKeys puts a label of the key on each mobject", async () => {
  await initMathTex();
  const sq = new Square();
  const d = new VDict({ sq }, { showKeys: true });
  assert.equal(d.get("sq"), sq);
  assert.equal(sq.submobjects.length, 1);
  const label = sq.submobjects[0];
  assert.ok(label.getBoundingBox().max[0] <= sq.getBoundingBox().min[0] + 1e-6 || label.getCenter()[0] < sq.getCenter()[0]);
  assert.equal(new VDict({ a: new Square() }).get("a")!.submobjects.length, 0, "off by default");
});

test("VGroup.get(i) is unchanged by VDict", () => {
  const a = new Square(), b = new Circle();
  const g = new VGroup(a, b);
  assert.equal(g.get(1), b);
  assert.equal(g.get(5), undefined);
});
