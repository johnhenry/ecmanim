import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, Square, Line, Dot, Rectangle } from "../src/mobject/geometry.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Group, Mobject } from "../src/mobject/Mobject.ts";
import { ImageMobject } from "../src/mobject/image_mobject.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { measureBounds, measureAnchors } from "../src/measure/index.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const WP = 8 / 1080; // world units per 1080p px at the default frame

test("existing getBoundingBox semantics are untouched and geometry matches them", () => {
  const c = new Circle({ radius: 1.5 }).shift([1, 2, 0]);
  const before = JSON.stringify(c.getBoundingBox());
  const b = measureBounds(c);
  assert.equal(JSON.stringify(c.getBoundingBox()), before);
  const bb = c.getBoundingBox();
  near(b.geometry!.x, bb.min[0]); near(b.geometry!.y, bb.min[1]);
  near(b.geometry!.width, bb.max[0] - bb.min[0]);
});

test("footprints grow in order: ink <= stroke <= effects <= collision", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 20 });
  sq.shadow?.(10) ?? (sq.effects = [{ type: "shadow", blur: 10 }]);
  const b = measureBounds(sq, { clearance: 0.25 });
  near(b.ink!.width, 2);
  assert.ok(b.stroke!.width > b.ink!.width);
  assert.ok(b.effects!.width > b.stroke!.width);
  near(b.collision!.width, b.effects!.width + 0.5);
  assert.ok(b.approximations.some((a) => a.includes("effects")));
  // butt/bevel/round: half-width on each side of the ink
  const plain = measureBounds(new Square({ sideLength: 2, strokeWidth: 20, lineJoin: "round", lineCap: "round" } as any));
  near(plain.stroke!.width, 2 + 20 * WP, 1e-9);
});

test("miter joins grow by a stated bound and say so", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 20 });
  (sq as any).lineJoin = "miter";
  const b = measureBounds(sq);
  near(b.stroke!.width, 2 + 20 * WP * Math.SQRT2, 1e-9);
  assert.ok(b.approximations.some((a) => a.includes("miter")));
});

test("ink uses true curve extents, not control points", () => {
  const v = new VMobject({ strokeWidth: 0, fillOpacity: 1 });
  // one cubic bulging up: control points reach y=3 but the curve peaks at 2.25
  v.points = [[0, 0, 0], [1, 3, 0], [2, 3, 0], [3, 0, 0]];
  v.subpathStarts = [0];
  const b = measureBounds(v);
  near(b.geometry!.height, 3);
  near(b.ink!.height, 2.25, 1e-9);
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
  assert.ok(b.ink!.width < 2);
  assert.ok(measureBounds(g, { includeHidden: true }).ink!.width > 20);
  const invisible = measureBounds(hidden);
  assert.equal(invisible.visible, false);
  assert.ok(invisible.visibilityReasons.includes("transparent") || invisible.visibilityReasons.includes("no-paint"));
  const empty = measureBounds(new Mobject());
  assert.equal(empty.visible, false);
  assert.deepEqual(empty.visibilityReasons, ["empty"]);
  assert.equal(empty.ink, null);
});

test("transparent padding: fill-only shape has no stroke growth; stroke-only shape has none inside", () => {
  const fillOnly = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 });
  const b = measureBounds(fillOnly);
  near(b.stroke!.width, b.ink!.width);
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
  near(b1.ink!.width, b0.ink!.height, 1e-9);
  near(b1.ink!.height, b0.ink!.width, 1e-9);
  g.scale(2);
  near(measureBounds(g).ink!.width, b1.ink!.width * 2, 1e-9);
});

test("clipped images: clip rectangle limits ink and projected extent", () => {
  const img = new ImageMobject({ width: 4, height: 4 }, { width: 8, height: 4 });
  const clip = { x: -1, y: -1, width: 2, height: 2 };
  const b = measureBounds(img, { clip, camera: new Camera() });
  assert.deepEqual(b.ink, clip);
  near(b.projected!.inkEnvelope!.width, 2 * 1920 / (8 * 16 / 9), 1e-6);
  assert.ok(b.approximations.some((a) => a.includes("clip")));
});

test("projected bounds: output pixels, off-screen fraction, fixed-in-frame, 3D behind camera", () => {
  const cam = new Camera();
  const inside = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }), { camera: cam });
  assert.equal(inside.projected!.space, "output");
  near(inside.projected!.visibleFraction, 1);
  const half = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([7.1111111111, 0, 0]), { camera: cam });
  near(half.projected!.visibleFraction, 0.5, 1e-6);
  const gone = measureBounds(new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([50, 0, 0]), { camera: cam });
  assert.equal(gone.projected!.onScreen, null);
  assert.equal(gone.projected!.visibleFraction, 0);

  const moving = new Camera({ zoom: 0.1 }); // zoomed in 10x: x = 5 is far off-screen
  const sq = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([5, 0, 0]);
  assert.equal(measureBounds(sq, { camera: moving }).projected!.onScreen, null);
  (sq as any)._fixedInFrame = true;
  near(measureBounds(sq, { camera: moving }).projected!.visibleFraction, 1);

  const cam3 = new ThreeDCamera();
  const behind = measureBounds(new Dot({ point: [0, 0, 30] }), { camera: cam3 });
  assert.equal(behind.projected!.complete, false);
  assert.ok(behind.projected!.unprojectable > 0);
});

test("results are immutable and stamped (id stable across samples, time recorded)", () => {
  const c = new Circle();
  const a = measureBounds(c, { time: 0, frame: 0 });
  c.shift([1, 0, 0]);
  const b = measureBounds(c, { time: 1, frame: 30 });
  assert.equal(a.id, b.id);
  assert.equal(a.stamp.time, 0);
  assert.equal(b.stamp.time, 1);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.ink));
  assert.notEqual(a.ink!.x, b.ink!.x);
  void Group; void Rectangle;
});
