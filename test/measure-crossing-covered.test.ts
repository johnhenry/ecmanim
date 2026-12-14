import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { Line, Rectangle, Circle } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { NumberPlane } from "../src/mobject/coordinate_systems.ts";
import { BackgroundRectangle } from "../src/mobject/shape_matchers.ts";
import { loadVectorFont } from "../src/node.ts";
import {
  inspectFrame, snapshotFrame, runChecks, reinspect, mobjectId, clipSegmentToRect, pointInSubpathsEvenOdd,
} from "../src/measure/index.ts";

await loadVectorFont();

const lbl = () => new Text("Label", { fontSize: 0.6 });

test("clipSegmentToRect is Liang-Barsky: through, touching outside, and inside segments", () => {
  const r = { x: 0, y: 0, width: 2, height: 2 };
  assert.deepEqual(clipSegmentToRect({ x: -1, y: 1 }, { x: 3, y: 1 }, r), [0.25, 0.75]);
  assert.equal(clipSegmentToRect({ x: -1, y: 3 }, { x: 3, y: 3 }, r), null);
  assert.deepEqual(clipSegmentToRect({ x: 0.5, y: 0.5 }, { x: 1, y: 1 }, r), [0, 1]);
  assert.equal(clipSegmentToRect({ x: 3, y: 3 }, { x: 3, y: 3 }, r), null, "a degenerate segment outside misses");
});

test("pointInSubpathsEvenOdd: a nested subpath is a hole", () => {
  const outer = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
  const inner = [{ x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 }];
  assert.equal(pointInSubpathsEvenOdd({ x: 0.5, y: 0.5 }, [outer, inner]), true);
  assert.equal(pointInSubpathsEvenOdd({ x: 2, y: 2 }, [outer, inner]), false);
  assert.equal(pointInSubpathsEvenOdd({ x: 5, y: 2 }, [outer, inner]), false);
});

test("crossing: a line through a text box is an error naming both objects", () => {
  const t = lbl();
  const line = new Line([-2, 0, 0], [2, 0, 0], { color: "#ff0000" });
  const r = inspectFrame([t, line], { time: 1 });
  const p = r.problems.find((x) => x.check === "crossing");
  assert.ok(p, "crossing reported");
  assert.equal(p!.severity, "error");
  assert.deepEqual(p!.objects.map((o) => o.id).sort(), [mobjectId(line), mobjectId(t)].sort());
  assert.ok((p!.evidence.crossedLength as number) > 0.5);
  assert.equal(r.ok, false);
  assert.equal(r.skipped.length, 0);
});

test("crossing: a line well clear of the text, or only touching its box edge, is clean", () => {
  const t = lbl();
  assert.equal(inspectFrame([t, new Line([-2, 1.5, 0], [2, 1.5, 0])]).problems.filter((p) => p.check === "crossing").length, 0);
  const snap = snapshotFrame([t]);
  const tr = (snap.items[0].textRect as any).rect;
  // exactly on the bottom edge of the ink box
  const edge = new Line([-2, tr.y, 0], [2, tr.y, 0]);
  assert.equal(inspectFrame([t, edge]).problems.filter((p) => p.check === "crossing").length, 0, "grazing the edge is within the tolerance");
});

test("crossing: ignores grid lines and lines hidden under a later opaque fill", () => {
  const t = lbl();
  const plane = new NumberPlane();
  const rg = inspectFrame([plane, t]);
  assert.equal(rg.problems.filter((p) => p.check === "crossing").length, 0, "grid is ignored");
  assert.ok(rg.notes.some((n) => /grid/.test(n)));
  // a line under an opaque backdrop that sits under the text
  const line = new Line([-3, 0, 0], [3, 0, 0]);
  const back = new Rectangle({ width: 4, height: 1.5, fillColor: "#000000", fillOpacity: 1 });
  const r = inspectFrame([line, back, t]);
  assert.equal(r.problems.filter((p) => p.check === "crossing").length, 0, "hidden under the backdrop");
  // without the backdrop the same line is a crossing
  assert.equal(inspectFrame([line, t]).problems.filter((p) => p.check === "crossing").length, 1);
});

test("covered: a later opaque fill over more than 30% of a text is an error; an earlier one is a backdrop", () => {
  const t = lbl();
  const cover = new Rectangle({ width: 6, height: 3, fillColor: "#00ff00", fillOpacity: 1, strokeWidth: 0 });
  const bad = inspectFrame([t, cover]);
  const p = bad.problems.find((x) => x.check === "covered");
  assert.ok(p, "covered reported");
  assert.ok((p!.evidence.coveredFraction as number) > 0.9);
  assert.equal(p!.objects[0].id, mobjectId(t));
  assert.equal(inspectFrame([cover, t]).problems.filter((x) => x.check === "covered").length, 0, "drawn before the text it is a backdrop");
  // a translucent fill does not hide text
  const glass = new Rectangle({ width: 6, height: 3, fillColor: "#00ff00", fillOpacity: 0.4, strokeWidth: 0 });
  assert.equal(inspectFrame([t, glass]).problems.filter((x) => x.check === "covered").length, 0);
});

test("covered: below the 30% threshold is clean and even-odd holes are not coverage", () => {
  const t = lbl();
  const snap = snapshotFrame([t]);
  const tr = (snap.items[0].textRect as any).rect;
  // cover only the leftmost ~15% of the ink box
  const w = tr.width * 0.15;
  const small = new Rectangle({ width: w, height: tr.height * 3, fillColor: "#fff", fillOpacity: 1, strokeWidth: 0 }).moveTo([tr.x + w / 2, tr.y + tr.height / 2, 0]);
  assert.equal(inspectFrame([t, small]).problems.filter((x) => x.check === "covered").length, 0);
});

test("intentional overlaps and scoped suppression are reported as suppressed for the new checks", () => {
  const t = lbl();
  const line = new Line([-2, 0, 0], [2, 0, 0]);
  const cover = new Rectangle({ width: 6, height: 3, fillColor: "#0f0", fillOpacity: 1, strokeWidth: 0 });
  const pairs = [[mobjectId(t), mobjectId(line)], [mobjectId(t), mobjectId(cover)]] as Array<[string, string]>;
  const r = inspectFrame([t, line], { intentionalOverlaps: pairs });
  assert.equal(r.problems.length, 0);
  assert.deepEqual(r.suppressed.map((s) => s.check), ["crossing"]);
  const rc = inspectFrame([t, cover], { intentionalOverlaps: pairs });
  assert.equal(rc.problems.length, 0);
  assert.deepEqual(rc.suppressed.map((s) => s.check), ["covered"]);
  const r2 = inspectFrame([t, line], { suppress: [{ check: "crossing", ids: [mobjectId(line), mobjectId(t)], reason: "strike-through" }] });
  assert.equal(r2.problems.length, 0);
  assert.equal(r2.suppressed[0].reason, "strike-through");
});

test("reinspect moves shapes too: sliding the line off the text clears the crossing without touching the scene", () => {
  const t = lbl();
  const line = new Line([-2, 0, 0], [2, 0, 0]);
  const snap = snapshotFrame([t, line]);
  assert.equal(runChecks(snap).problems.filter((p) => p.check === "crossing").length, 1);
  const before = JSON.stringify(line.points);
  const after = reinspect(snap, [{ id: mobjectId(line), dy: 2 }]);
  assert.equal(after.problems.filter((p) => p.check === "crossing").length, 0);
  assert.equal(JSON.stringify(line.points), before);
});

test("snapshot stays JSON-serialisable and frozen with shapes", () => {
  const snap = snapshotFrame([lbl(), new Circle()]);
  assert.ok(Object.isFrozen(snap));
  assert.doesNotThrow(() => JSON.stringify(snap));
});

// --- review fixes ------------------------------------------------------------------------------------

test("draw order follows zIndex, as the renderer sorts it (both directions)", () => {
  // A cover with a LOW zIndex is drawn first (a backdrop) even though it is added after the text...
  const t1 = lbl();
  const back = new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 });
  back.zIndex = -5;
  assert.equal(inspectFrame([t1, back]).problems.filter((p) => p.check === "covered").length, 0, "low zIndex: drawn before the text");
  // ...and one with a HIGH zIndex covers the text even though it is listed first.
  const t2 = lbl();
  const front = new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 });
  front.zIndex = 5;
  assert.equal(inspectFrame([front, t2]).problems.filter((p) => p.check === "covered").length, 1, "high zIndex: drawn after the text");
  // the same for a line: a high-zIndex line is over the text, and a low-zIndex opaque fill does not hide it
  const line = new Line([-3, 0, 0], [3, 0, 0]);
  const hider = new Rectangle({ width: 4, height: 1.5, fillColor: "#000000", fillOpacity: 1 });
  hider.zIndex = -1;
  assert.equal(inspectFrame([line, hider, lbl()]).problems.filter((p) => p.check === "crossing").length, 1, "a fill drawn first does not hide the line");
});

test("a NumberPlane subclass is still a grid (by class, not constructor name)", () => {
  class MyPlane extends NumberPlane {}
  const r = inspectFrame([new MyPlane(), lbl()]);
  assert.equal(r.problems.filter((p) => p.check === "crossing").length, 0);
  assert.ok(r.notes.some((n) => /grid/.test(n)));
  // a custom grid marks itself
  const g: any = new VGroup(new Line([-3, 0, 0], [3, 0, 0]));
  g._isGrid = true;
  assert.equal(inspectFrame([g, lbl()]).problems.filter((p) => p.check === "crossing").length, 0);
});

test("the grid note counts distinct paths, not text x path pairs", () => {
  const plane = new NumberPlane();
  const one = inspectFrame([plane, lbl()]).notes.find((n) => /grid/.test(n))!;
  const two = inspectFrame([plane, lbl(), new Text("Other", { fontSize: 0.6 }).shift([0, 2, 0])]).notes.find((n) => /grid/.test(n))!;
  assert.equal(one.match(/\d+/)![0], two.match(/\d+/)![0]);
});

test("a BackgroundRectangle hides the line under it by role, whatever its fill opacity", () => {
  const t = lbl();
  const line = new Line([-3, 0, 0], [3, 0, 0]);
  const bg = new BackgroundRectangle(t, { buff: 0.3 });
  bg.fillOpacity = 0.5; // translucent: below any opacity threshold
  assert.equal(inspectFrame([line, bg, t]).problems.filter((p) => p.check === "crossing").length, 0);
  // an ordinary translucent rectangle is not a backdrop
  const plain = new Rectangle({ width: 4, height: 1.5, fillColor: "#000000", fillOpacity: 0.5 });
  assert.equal(inspectFrame([new Line([-3, 0, 0], [3, 0, 0]), plain, lbl()]).problems.filter((p) => p.check === "crossing").length, 1);
});
