import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { loadVectorFont } from "../src/node.ts";
import {
  inspectFrame, snapshotFrame, runChecks, reinspect, unionRects, insetRect, expandRect, intersectRects,
  rectFromMinMax, rectContains, rectCenter, rectCorners, mobjectId, makeStamp,
} from "../src/measure/index.ts";

await loadVectorFont();

test("clustered labels overlap before correction and not after a proposed correction (scene untouched)", () => {
  const a = new Text("Alpha", { fontSize: 0.5 }).shift([0, 0, 0]);
  const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]);
  const c = new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]);
  const snap = snapshotFrame([a, b, c], { time: 2, frameIndex: 60 });
  const before = runChecks(snap);
  const overlaps = before.problems.filter((p) => p.check === "text-overlap");
  assert.equal(overlaps.length, 3);
  assert.equal(before.ok, false);
  assert.equal(overlaps[0].time, 2);
  assert.equal(overlaps[0].frame, 60);
  assert.equal(overlaps[0].space.name, "camera");

  const pointsBefore = JSON.stringify([a.points, b.points, c.points]);
  const after = reinspect(snap, [
    { id: mobjectId(b), dy: 1.0 },
    { id: mobjectId(c), dy: -1.0 },
  ]);
  assert.equal(after.problems.filter((p) => p.check === "text-overlap").length, 0);
  assert.equal(after.ok, true);
  assert.equal(JSON.stringify([a.points, b.points, c.points]), pointsBefore, "scene is not mutated by reinspection");
  assert.equal(before.problems.filter((p) => p.check === "text-overlap").length, 3, "original report is unchanged");
});

test("identical ink in the same place is ignored; intentional overlaps are reported as suppressed, not passed", () => {
  const a = new Text("Same", { fontSize: 0.5 });
  const dup = a.copy();
  assert.equal(inspectFrame([a, dup]).problems.filter((p) => p.check === "text-overlap").length, 0);
  const b = new Text("Over", { fontSize: 0.5 }).shift([0.05, 0.05, 0]);
  const plain = inspectFrame([a, b]);
  assert.equal(plain.problems.filter((p) => p.check === "text-overlap").length, 1);
  const planned = inspectFrame([a, b], { intentionalOverlaps: [[mobjectId(a), mobjectId(b)]] });
  assert.equal(planned.problems.filter((p) => p.check === "text-overlap").length, 0);
  assert.equal(planned.suppressed.length, 1);
  assert.equal(planned.suppressed[0].reason, "intentional overlap");
  const scoped = inspectFrame([a, b], { suppress: [{ check: "text-overlap", ids: [mobjectId(a), mobjectId(b)], reason: "title card" }] });
  assert.equal(scoped.suppressed[0].reason, "title card");
});

test("cut and off-screen: text is an error, shapes are notes, tolerance applies", () => {
  const cam = new Camera();
  const cutText = new Text("Cut off title", { fontSize: 0.6 }).shift([6.5, 0, 0]);
  const cutShape = new Circle({ radius: 1 }).shift([-7, 0, 0]);
  const gone = new Square({ sideLength: 1 }).shift([40, 0, 0]);
  const r = inspectFrame([cutText, cutShape, gone], { camera: cam });
  const cut = r.problems.filter((p) => p.check === "cut");
  assert.equal(cut.find((p) => p.objects[0].id === mobjectId(cutText))!.severity, "error");
  assert.equal(cut.find((p) => p.objects[0].id === mobjectId(cutShape))!.severity, "note");
  assert.equal(r.problems.find((p) => p.check === "off-screen")!.severity, "note");
  // inside with a hair of overshoot below tolerance passes
  const edge = new Text("Edge", { fontSize: 0.5 });
  edge.shift([7.1111 - edge.getRight()[0] + 0.01, 0, 0]);
  assert.equal(inspectFrame([edge], { camera: cam }).problems.filter((p) => p.check === "cut").length, 0);
  assert.equal(inspectFrame([edge], { camera: cam, cutTolerance: 0 }).problems.filter((p) => p.check === "cut").length, 1);
});

test("small text uses em size at 1080p and follows camera zoom", () => {
  const tiny = new Text("tiny", { fontSize: 0.1 });
  const r = inspectFrame([tiny]);
  assert.equal(r.problems.filter((p) => p.check === "small-text").length, 1);
  const big = new Text("big", { fontSize: 0.5 });
  assert.equal(inspectFrame([big]).problems.filter((p) => p.check === "small-text").length, 0);
  const mid = new Text("mid", { fontSize: 0.3 });
  assert.equal(inspectFrame([mid]).problems.filter((p) => p.check === "small-text").length, 0);
  assert.equal(inspectFrame([mid], { camera: new Camera({ zoom: 4 }) }).problems.filter((p) => p.check === "small-text").length, 1, "zoomed out makes text small");
});

test("report is versioned JSON with stable IDs, space, time, skipped checks and source locations", () => {
  const t = new Text("Located", { fontSize: 0.05 });
  const r = inspectFrame([t], { time: 1, locations: { [mobjectId(t)]: "scene.ts:42" } });
  const round = JSON.parse(JSON.stringify(r));
  assert.equal(round.version, 1);
  assert.equal(round.space.name, "camera");
  assert.equal(round.space.yAxis, "up");
  assert.equal(round.problems[0].objects[0].source, "scene.ts:42");
  assert.equal(round.problems[0].key, `small-text:${mobjectId(t)}`);
  assert.deepEqual(round.skipped.map((s: any) => s.check).sort(), ["covered", "crossing"]);
  assert.ok(round.skipped.every((s: any) => s.reason.length > 0));
  // same problem on a later frame keeps its key
  const later = inspectFrame([t], { time: 2 });
  assert.equal(later.problems[0].key, round.problems[0].key);
  assert.ok(Object.isFrozen(r));
});

test("groups containing text are inspected through their text children", () => {
  const g = new VGroup(new Text("one", { fontSize: 0.5 }), new Text("two", { fontSize: 0.5 }).shift([0.05, 0, 0]), new Circle());
  const r = inspectFrame([g]);
  assert.equal(r.problems.filter((p) => p.check === "text-overlap").length, 1);
});

test("geometry helpers: union, intersect, inset by physical side, contains, corners", () => {
  const a = rectFromMinMax(0, 0, 2, 2), b = rectFromMinMax(1, 1, 4, 3);
  assert.deepEqual(unionRects([a, b, null]), { x: 0, y: 0, width: 4, height: 3 });
  assert.equal(unionRects([]), null);
  assert.deepEqual(intersectRects(a, b), { x: 1, y: 1, width: 1, height: 1 });
  assert.equal(intersectRects(a, rectFromMinMax(5, 5, 6, 6)), null);
  assert.deepEqual(intersectRects(a, rectFromMinMax(2, 0, 3, 2)), { x: 2, y: 0, width: 0, height: 2 }, "touching edges give a zero-width rect");
  // Y-up: `top` is the max-y edge; Y-down: `top` is the min-y edge
  assert.deepEqual(insetRect(a, { top: 1 }, "up"), { x: 0, y: 0, width: 2, height: 1 });
  assert.deepEqual(insetRect(a, { top: 1 }, "down"), { x: 0, y: 1, width: 2, height: 1 });
  assert.equal(insetRect(a, { left: 5 }, "up").width, 0);
  assert.deepEqual(expandRect(a, 1), { x: -1, y: -1, width: 4, height: 4 });
  assert.equal(rectContains(a, { x: 0, y: 0, width: 2, height: 2 }), true);
  assert.deepEqual(rectCenter(a), { x: 1, y: 1 });
  assert.equal(rectCorners(a).length, 4);
  const s = makeStamp("x", "frame", { time: 3 });
  assert.equal(s.space.name, "frame"); assert.equal(s.space.yAxis, "down"); assert.equal(s.space.origin, "top-left"); assert.equal(s.time, 3);
});
