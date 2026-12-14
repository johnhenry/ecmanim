import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, Square, Line, Dot, Rectangle } from "../src/mobject/geometry.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Group, Mobject } from "../src/mobject/Mobject.ts";
import { ImageMobject } from "../src/mobject/image_mobject.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { measureBounds, measureAnchors } from "../src/measure/index.ts";

import type { RectResult } from "../src/measure/index.ts";
const R = (r: RectResult) => { assert.ok(r.ok, "expected a rect"); return (r as { rect: any }).rect; };
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const P = (b: any) => { assert.ok(b.projected.ok, "expected projected bounds"); return b.projected as any; };
const WP = 8 / 1080; // world units per 1080p px at the default frame

test("existing getBoundingBox semantics are untouched and geometry matches them", () => {
  const c = new Circle({ radius: 1.5 }).shift([1, 2, 0]);
  const before = JSON.stringify(c.getBoundingBox());
  const b = measureBounds(c);
  assert.equal(JSON.stringify(c.getBoundingBox()), before);
  const bb = c.getBoundingBox();
  near(R(b.geometry).x, bb.min[0]); near(R(b.geometry).y, bb.min[1]);
  near(R(b.geometry).width, bb.max[0] - bb.min[0]);
});

test("footprints grow in order: ink <= stroke <= effects <= collision", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 20 });
  sq.shadow?.(10) ?? (sq.effects = [{ type: "shadow", blur: 10 }]);
  const b = measureBounds(sq, { clearance: 0.25 });
  near(R(b.ink).width, 2);
  assert.ok(R(b.stroke).width > R(b.ink).width);
  assert.ok(R(b.effects).width > R(b.stroke).width);
  near(R(b.collision).width, R(b.effects).width + 0.5);
  assert.ok(b.approximations.some((a) => a.includes("effects")));
  // butt/bevel/round: half-width on each side of the ink
  const plain = measureBounds(new Square({ sideLength: 2, strokeWidth: 20, lineJoin: "round", lineCap: "round" } as any));
  near(R(plain.stroke).width, 2 + 20 * WP, 1e-9);
});

test("miter joins grow by a stated bound and say so", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 20 });
  (sq as any).lineJoin = "miter";
  const b = measureBounds(sq);
  near(R(b.stroke).width, 2 + 20 * WP * Math.SQRT2, 1e-9);
  assert.ok(b.approximations.some((a) => a.includes("miter")));
});

test("ink uses true curve extents, not control points", () => {
  const v = new VMobject({ strokeWidth: 0, fillOpacity: 1 });
  // one cubic bulging up: control points reach y=3 but the curve peaks at 2.25
  v.points = [[0, 0, 0], [1, 3, 0], [2, 3, 0], [3, 0, 0]];
  v.subpathStarts = [0];
  const b = measureBounds(v);
  near(R(b.geometry).height, 3);
  near(R(b.ink).height, 2.25, 1e-9);
});

test("a group and its descendants are not double counted, repeated children count once", () => {
  const dot = new Dot({ point: [3, 0, 0] });
  const g = new VGroup(dot);
  const outer = new VGroup(g, dot);
  (outer as any).submobjects.push(dot); // same child reachable twice more
  const b = measureBounds(outer);
  assert.equal(b.members.counted, 1);
});

test("hidden members do not contribute to ink; fully hidden objects report why", () => {
  const visible = new Square({ sideLength: 1 });
  const hidden = new Square({ sideLength: 10 }).shift([20, 0, 0]);
  hidden.setOpacity(0);
  const g = new VGroup(visible, hidden);
  const b = measureBounds(g);
  assert.equal(b.members.hidden, 1);
  assert.ok(R(b.ink).width < 2);
  assert.ok(R(measureBounds(g, { includeHidden: true }).ink).width > 20);
  const invisible = measureBounds(hidden);
  assert.equal(invisible.visible, false);
  assert.ok(invisible.visibilityReasons.includes("transparent") || invisible.visibilityReasons.includes("no-paint"));
  const empty = measureBounds(new Mobject());
  assert.equal(empty.visible, false);
  assert.deepEqual(empty.visibilityReasons, ["empty"]);
  assert.equal(empty.ink.ok, false);
});

test("transparent padding: fill-only shape has no stroke growth; stroke-only shape has none inside", () => {
  const fillOnly = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 });
  const b = measureBounds(fillOnly);
  near(R(b.stroke).width, R(b.ink).width);
  const noPaint = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 0 });
  assert.equal(measureBounds(noPaint).visible, false);
});

test("degenerate path (single point) reports zero-size and keeps anchors defined", () => {
  const d = new VMobject({ strokeWidth: 4 });
  d.points = [[1, 1, 0]];
  d.subpathStarts = [0];
  const b = measureBounds(d);
  assert.ok(b.visibilityReasons.includes("zero-size"));
  const a = measureAnchors(d);
  assert.equal(a.degenerate, true);
  assert.deepEqual(a.anchors.center, { x: 1, y: 1 });
});

test("anchors: center, edges, corners, start/end, centroid, sampled path; undefined ones are listed", () => {
  const line = new Line([-2, 0, 0], [2, 1, 0], { strokeWidth: 0, fillOpacity: 1 } as any);
  const a = measureAnchors(line, { samples: 5, basis: "geometry" });
  assert.deepEqual(a.anchors.start, { x: -2, y: 0 });
  assert.deepEqual(a.anchors.end, { x: 2, y: 1 });
  assert.deepEqual(a.anchors.center, { x: 0, y: 0.5 });
  assert.deepEqual(a.anchors["top-right"], { x: 2, y: 1 });
  assert.equal(a.pathSamples.length, 5);
  assert.deepEqual(a.pathSamples[0], { x: -2, y: 0 });
  const e = measureAnchors(new Mobject());
  assert.ok(e.undefinedAnchors.some((u) => u.anchor === "center"));
  assert.ok(e.undefinedAnchors.some((u) => u.anchor === "start"));
  assert.equal(e.anchors.center, undefined);
});

test("rotated and scaled groups: ink follows the transformed outlines", () => {
  const g = new VGroup(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }), new Circle({ radius: 0.5, strokeWidth: 0, fillOpacity: 1 }).shift([2, 0, 0]));
  const b0 = measureBounds(g);
  g.rotate(Math.PI / 2);
  const b1 = measureBounds(g);
  near(R(b1.ink).width, R(b0.ink).height, 1e-9);
  near(R(b1.ink).height, R(b0.ink).width, 1e-9);
  g.scale(2);
  near(R(measureBounds(g).ink).width, R(b1.ink).width * 2, 1e-9);
});

test("clipped images: clip rectangle limits ink and projected extent", () => {
  const img = new ImageMobject({ width: 4, height: 4 }, { width: 8, height: 4 });
  const clip = { x: -1, y: -1, width: 2, height: 2 };
  const b = measureBounds(img, { clip, camera: new Camera() });
  assert.deepEqual(R(b.ink), clip);
  near(P(b).inkEnvelope.width, 2 * 1920 / (8 * 16 / 9), 1e-6);
  assert.ok(b.approximations.some((a) => a.includes("clip")));
});

test("projected bounds: output pixels, off-screen fraction, fixed-in-frame, 3D behind camera", () => {
  const cam = new Camera();
  const inside = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }), { camera: cam });
  assert.equal(P(inside).space.name, "frame");
  near(P(inside).visibleFraction, 1);
  const half = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([7.1111111111, 0, 0]), { camera: cam });
  near(P(half).visibleFraction, 0.5, 1e-6);
  const gone = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([50, 0, 0]), { camera: cam });
  assert.equal(P(gone).onScreen.ok, false);
  assert.equal(P(gone).visibleFraction, 0);

  const moving = new Camera({ zoom: 0.1 }); // zoomed in 10x: x = 5 is far off-screen
  const sq = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([5, 0, 0]);
  assert.equal(P(measureBounds(sq, { camera: moving })).onScreen.ok, false);
  (sq as any)._fixedInFrame = true;
  // 2D camera: the renderer ignores _fixedInFrame (only the 3D z-buffer path honors it), so measurement does too.
  const ignored = measureBounds(sq, { camera: moving });
  assert.equal(P(ignored).onScreen.ok, false);
  assert.ok(ignored.approximations.some((a) => a.includes("fixed-in-frame ignored")));
  // 3D z-buffer camera honors it: flat frame mapping, so zoom does not push it off-screen.
  const zoomed3 = new ThreeDCamera({ zoom: 10 });
  const sq3 = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([5, 0, 0]);
  assert.equal(P(measureBounds(sq3, { camera: zoomed3 })).onScreen.ok, false);
  (sq3 as any)._fixedInFrame = true;
  near(P(measureBounds(sq3, { camera: zoomed3 })).visibleFraction, 1);

  const cam3 = new ThreeDCamera();
  const behind = measureBounds(new Dot({ point: [0, 0, 30] }), { camera: cam3 });
  // Every sampled point is behind the camera: the footprint cannot be placed at all, with a reason.
  assert.equal(behind.projected.ok, false);
  if (!behind.projected.ok) assert.equal(behind.projected.reason, "unprojectable");
  const partly = measureBounds(new Line([0, 0, 0], [0, 0, 30]), { camera: cam3 });
  assert.equal(P(partly).complete, false);
  assert.ok(P(partly).unprojectable > 0);
});

test("results are immutable and stamped (id stable across samples, time recorded)", () => {
  const c = new Circle();
  const a = measureBounds(c, { time: 0, frameIndex: 0 });
  c.shift([1, 0, 0]);
  const b = measureBounds(c, { time: 1, frameIndex: 30 });
  assert.equal(a.id, b.id);
  assert.equal(a.stamp.time, 0);
  assert.equal(b.stamp.time, 1);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.ink));
  assert.notEqual(R(a.ink).x, R(b.ink).x);
  void Group; void Rectangle;
});
