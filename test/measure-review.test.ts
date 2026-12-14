// Regression tests for the review of PR #210 (epic #200). Each test names the
// finding it pins. They run against the geometry contract agreed on
// johnhenry/ecmanim#200: Rect min corner, `frame` pixel space, structural
// CoordinateSpace, and `{ ok: true, ... } | { ok: false, reason }` results.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Text, MarkupText } from "../src/mobject/text/Text.ts";
import { Paragraph } from "../src/mobject/text/paragraph.ts";
import { Code } from "../src/mobject/text/code.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Circle, Square, Line } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { ImageMobject } from "../src/mobject/image_mobject.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { MovingCameraScene } from "../src/scene/moving_camera_scene.ts";
import { loadVectorFont } from "../src/node.ts";
import * as M from "../src/measure/index.ts";
import * as root from "../src/index.ts";

await loadVectorFont();
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const R = (r: M.RectResult) => { assert.ok(r.ok, `expected a rect, got ${JSON.stringify(r)}`); return (r as { rect: M.Rect }).rect; };
const P = (b: M.BoundsReport) => { assert.ok(b.projected.ok, "expected projected bounds"); return b.projected as Extract<M.BoundsReport["projected"], { ok: true }>; };

// --- contract (decision on #200) -------------------------------------------------

test("contract: the render-pixel space is `frame`, `output` is gone, stamps carry a structural CoordinateSpace", () => {
  assert.deepEqual(Object.keys(M.SPACES).sort(), ["camera", "frame", "local", "world"]);
  assert.equal((M.SPACES as any).output, undefined);
  const sp: M.CoordinateSpace = M.SPACES.frame;
  assert.equal(sp.name, "frame"); assert.equal(sp.units, "px"); assert.equal(sp.origin, "top-left"); assert.equal(sp.yAxis, "down");
  const b = M.measureBounds(new Circle());
  assert.deepEqual(Object.keys(b.stamp.space).sort(), ["name", "origin", "units", "yAxis"]);
  assert.equal(b.stamp.space.name, "world");
  assert.equal((b.stamp as any).yAxis, undefined, "the flat units/origin/yAxis fields moved into `space`");
  const conv = M.createSpaceConverter(new Camera());
  const r = conv.convertRect({ x: -1, y: -1, width: 2, height: 2 }, "world", "frame");
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.space.name, "frame"); assert.ok(r.rect.width > 0); }
  assert.equal(conv.convertRect({ x: 0, y: 0, width: 1, height: 1 }, "local", "world").ok, false);
});

test("contract: results that may lack geometry are ok:true/ok:false with stable reason codes", () => {
  const empty = M.measureBounds(new VGroup());
  assert.equal(empty.ink.ok, false);
  assert.equal((empty.ink as any).reason, "empty");
  const hidden = new Square(); hidden.setOpacity(0);
  assert.equal((M.measureBounds(hidden).ink as any).reason, "not-painted");
  assert.equal(M.measureBounds(new Circle()).projected.ok, false);
  assert.equal((M.measureBounds(new Circle()).projected as any).reason, "no-camera");
  // a valid degenerate point stays ok
  const dot = M.measureBounds(new Circle({ radius: 0 } as any));
  assert.equal(dot.geometry.ok, true);
  // unprojection folds point / ray / unsupported into ok
  const conv = M.createSpaceConverter(new ThreeDCamera({ phi: 1 }));
  const ray = conv.frameToWorld({ x: 960, y: 540 });
  assert.equal(ray.ok, false);
  if (!ray.ok) { assert.equal(ray.reason, "no-plane-given"); assert.ok(ray.ray); }
  assert.equal(conv.frameToWorld({ x: 960, y: 540 }, { z: 0 }).ok, true);
  assert.equal(M.createSpaceConverter(new Camera()).frameToWorld({ x: NaN, y: 0 }).ok, false);
});

test("contract: Rect rule is the minimum-coordinate corner (bottom-left in Y-up scenes, top-left in frame px)", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 }).shift([3, 1, 0]);
  const w = R(M.measureBounds(sq).ink);
  near(w.x, 2); near(w.y, 0); // min corner in a Y-up space: bottom-left
  const f = P(M.measureBounds(sq, { camera: new Camera() })).inkEnvelope;
  const conv = M.createSpaceConverter(new Camera());
  const tl = conv.worldToFrame([2, 2]); // world top-left -> frame min corner
  assert.ok(tl.ok);
  if (tl.ok) { near(f.x, tl.point.x); near(f.y, tl.point.y); }
});

test("export surface: generic helpers live on ./measure; the root keeps only scene-facing entry points", () => {
  for (const name of ["measureText", "measureBounds", "inspectScene"]) assert.equal(typeof (root as any)[name], "function", name);
  for (const name of ["freezeDeep", "frameRect", "expandRect", "unionRects", "makeStamp", "rectMaxY", "createSpaceConverter", "resolveSafeAreas", "SPACES"]) {
    assert.equal((root as any)[name], undefined, `${name} must not be on the root`);
    assert.ok((M as any)[name] !== undefined, `${name} must be on ./measure`);
  }
});

// --- B1: camera space follows the current visible frame -----------------------------

test("B1: camera space is the current visible frame under camera zoom and MovingCamera frame zoom alike", () => {
  // Camera.zoom = 2 shows twice the world (zoom out); a camera frame scaled by 2 shows the same.
  const zoomed = M.createSpaceConverter(new Camera({ zoom: 2 }));
  const sc: any = new MovingCameraScene({ camera: new Camera() } as any);
  sc.camera.frame.scale(2);
  const framed = M.createSpaceConverter(sc.camera);
  for (const c of [zoomed, framed]) {
    const corner = c.frameToCamera({ x: 1920, y: 0 });
    near(corner.x, 14.2222222 , 1e-4); near(corner.y, 8, 1e-9);
    assert.deepEqual(c.visible.height, 16);
  }
  // zooming in via the frame shrinks the extent, and the live camera was not written by measuring
  sc.camera.frame.scale(0.25);
  const before = sc.camera.frameWidth;
  const inn = M.createSpaceConverter(sc.camera);
  near(inn.visible.height, 4, 1e-9);
  assert.equal(sc.camera.frameWidth, before, "measuring never writes to the live camera");
  // 3D zoom goes the other way (zoom in), still the visible frame
  near(M.createSpaceConverter(new ThreeDCamera({ zoom: 2 })).visible.height, 4, 1e-9);
});

test("B1: safe-area frame defaults are read from the camera's current frame, not 14.22 x 8", () => {
  const cam = new Camera({ zoom: 2 });
  const spec = M.frameSpecOf(cam);
  near(spec.width, 14.2222222 * 2, 1e-4); near(spec.height, 16, 1e-9);
  assert.equal(spec.pixelWidth, 1920);
  const a = M.resolveSafeAreas(cam, { action: { units: "fraction", insets: { top: 0.1, bottom: 0.1, left: 0.1, right: 0.1 } } });
  near(a.frame.height, 16, 1e-9);
  near(R(a.regions.action).height, 16 * 0.8, 1e-9);
  // the inspection frame follows the camera too
  const snap = M.snapshotFrame([new Circle()], { camera: cam });
  near(snap.frame.height, 16, 1e-9);
});

// --- should-fix 1: convertPoint with depth keeps z -----------------------------------

test("#1 convertPoint(frame -> camera, depth) round-trips exactly", () => {
  const conv = M.createSpaceConverter(new ThreeDCamera({ phi: 75 * Math.PI / 180, theta: -90 * Math.PI / 180 }));
  const toCam = conv.convertPoint({ x: 400, y: 300 }, "frame", "camera", { depth: 5 });
  assert.ok(toCam.ok);
  if (!toCam.ok) return;
  const back = conv.cameraToFrame(toCam.point);
  near(back.x, 400, 1e-6); near(back.y, 300, 1e-6);
  const toFrame = conv.convertPoint(toCam.point, "camera", "frame", { depth: 5 });
  assert.ok(toFrame.ok);
  if (toFrame.ok) { near(toFrame.point.x, 400, 1e-6); near(toFrame.point.y, 300, 1e-6); }
});

// --- 2: 2D zoom direction in stroke / effect / collision bounds ----------------------

for (const zoom of [1, 2, 0.5]) {
  test(`#2 stroke world rect converts to the projected frame rect at Camera.zoom ${zoom}`, () => {
    const cam = new Camera({ zoom });
    const sq = new Square({ sideLength: 2, strokeWidth: 40 });
    const b = M.measureBounds(sq, { camera: cam });
    const proj = P(b).envelope;
    const fromWorld = M.createSpaceConverter(cam).convertRect(R(b.stroke), "world", "frame");
    assert.ok(fromWorld.ok);
    if (!fromWorld.ok) return;
    near(fromWorld.rect.width, proj.width, 1e-6); near(fromWorld.rect.height, proj.height, 1e-6);
    // the painted stroke is 40 px wide whatever the zoom: ink px + 40
    const inkPx = P(b).inkEnvelope.width;
    near(proj.width, inkPx + 40, 1e-6);
    // collision = effects + clearance, in world units
    const c = M.measureBounds(sq, { camera: cam, clearance: 0.5 });
    near(R(c.collision).width, R(c.effects).width + 1, 1e-9);
  });
}

// --- 3: small-text uses the measured size in frame px ------------------------------

test("#3 small-text accounts for .scale(), 3D zoom direction and perspective", () => {
  const tiny = new Text("tiny", { fontSize: 0.5 }); tiny.scale(0.1);
  assert.equal(M.inspectFrame([tiny]).problems.filter((p) => p.check === "small-text").length, 1, "scaled-down text is small");
  const t = new Text("hello", { fontSize: 0.3 });
  const z1 = M.snapshotFrame([t], { camera: new ThreeDCamera({ zoom: 1 }) }).items[0];
  const z3 = M.snapshotFrame([t], { camera: new ThreeDCamera({ zoom: 3 }) }).items[0];
  assert.ok(z3.emPx1080! > z1.emPx1080! * 2.9, "3D zoom 3 makes text 3x larger");
  const flat = M.snapshotFrame([t], { camera: new Camera() }).items[0];
  near(z1.emPx1080!, flat.emPx1080!, 1e-6);
  // perspective: a text tilted away is smaller in px than the same text facing the camera
  const tilted = M.snapshotFrame([t.copy().shift([0, 0, -10])], { camera: new ThreeDCamera() }).items[0];
  assert.ok(tilted.emPx1080! < flat.emPx1080!, "farther text projects smaller");
});

// --- 4: invisible text -------------------------------------------------------------

test("#4 transparent text is skipped (with a reason) instead of reported as overlapping", () => {
  const a = new Text("Overlap", { fontSize: 0.5 });
  const b = new Text("Overlap2", { fontSize: 0.5 });
  b.setOpacity(0);
  const r = M.inspectFrame([a, b]);
  assert.equal(r.problems.filter((p) => p.check === "text-overlap").length, 0);
  const sk = r.skippedItems.find((s) => s.id === M.mobjectId(b));
  assert.ok(sk, "the invisible text is listed");
  assert.equal(sk!.check, "all");
  assert.ok(sk!.reason.length > 0);
});

// --- 5: fixed-in-frame text under a 3D camera -------------------------------------

test("#5 fixed-in-frame text uses the flat frame mapping for its text rect under a 3D camera", () => {
  const cam = new ThreeDCamera({ phi: 75 * Math.PI / 180, theta: -30 * Math.PI / 180 });
  const hud = new Text("HUD", { fontSize: 0.5 }).shift([0, 3.5, 0]);
  (hud as any)._fixedInFrame = true;
  const snap = M.snapshotFrame([hud], { camera: cam });
  const it = snap.items[0];
  // flat mapping: y = 3.5 sits 3.5 camera... frame units above centre, whatever the tilt
  const flat = M.createSpaceConverter(cam, { fixedInFrame: true });
  const expect = flat.convertRect(R(M.measureText(hud).ink), "world", "camera");
  assert.ok(expect.ok);
  if (expect.ok) {
    const got = R(it.textRect);
    near(got.x, expect.rect.x, 1e-9); near(got.y, expect.rect.y, 1e-9); near(got.width, expect.rect.width, 1e-9);
  }
  // and it agrees with the painted rect
  const r = R(it.rect), t = R(it.textRect);
  assert.ok(t.y > r.y - 0.3 && t.y + t.height < r.y + r.height + 0.3);
  // the same text not fixed projects somewhere else
  const loose = new Text("HUD", { fontSize: 0.5 }).shift([0, 3.5, 0]);
  const other = R(M.snapshotFrame([loose], { camera: cam }).items[0].textRect);
  assert.ok(Math.abs(other.y - R(it.textRect).y) > 0.3);
});

// --- 6, 7: text metrics ----------------------------------------------------------------

test("#6 untouched MarkupText is not provisional and has real values", () => {
  const mk = new MarkupText("<b>bold</b> and\n<i>italic</i>", { fontSize: 0.4 });
  const m = M.measureText(mk);
  assert.equal(m.provisional, false);
  assert.deepEqual(m.provisionalReasons, []);
  assert.equal(m.lineCount, 2);
  assert.equal(m.quality.layout, "measured");
  for (const l of m.lines) {
    assert.ok(R(l.layout).width > 0 && R(l.ink).width > 0);
    // the ink sits inside (or just beside, for the italic shear) the advance box
    assert.ok(R(l.ink).x >= R(l.layout).x - 0.15);
  }
  assert.ok(Math.abs((m.lines[0].baseline! - m.lines[1].baseline!) - 0.4 * 1.2) < 1e-9);
  // a move keeps it exact; a rotate is still flagged
  mk.shift([1, 1, 0]);
  assert.equal(M.measureText(mk).provisional, false);
  mk.rotate(0.3);
  assert.ok(M.measureText(mk).provisionalReasons.includes("geometry-edited-after-layout"));
  // moved-at-construction text too
  const placed = new Text("Placed", { fontSize: 0.5, point: [2, 1, 0] } as any);
  assert.equal(M.measureText(placed).provisional, false);
});

test("#6 capHeight quality respects geometry-edited-after-layout", () => {
  const t = new Text("Edited", { fontSize: 0.5 });
  t.rotate(0.4);
  const m = M.measureText(t);
  assert.ok(m.provisionalReasons.includes("geometry-edited-after-layout"));
  assert.equal(m.quality.capHeight, "estimated");
});

test("#7 the measurement key changes with the transform and ignores the global shaping backend", () => {
  const t = new Text("Key", { fontSize: 0.5 });
  const k0 = M.textMeasurementKey(t);
  const m0 = M.measureText(t);
  t.shift([3, 0, 0]);
  assert.notEqual(M.textMeasurementKey(t), k0, "moving the text makes a held measurement stale");
  assert.equal(M.isTextMeasurementStale(m0, t), true);
  t.shift([-3, 0, 0]);
  assert.equal(M.textMeasurementKey(t), k0, "moving back restores the key");
  t.scale(2);
  assert.notEqual(M.textMeasurementKey(t), k0);
  // raster text is not shaped, so no backend term: the key is plain data
  assert.equal(typeof M.textMeasurementKey(new Text("x", { fontSize: 0.5 })), "string");
  assert.equal(M.measureText(new Text("x", { fontSize: 0.5 })).key, M.textMeasurementKey(new Text("x", { fontSize: 0.5 })));
});

// --- 8, 9: safe areas ------------------------------------------------------------------

test("#8 checkPlacement honors include zones", () => {
  const frame = { width: 14.2222, height: 8 };
  const areas = M.resolveSafeAreas(frame, {}, [{ id: "left-only", mode: "include", rect: { x: -7.11, y: -4, width: 7.11, height: 8 } }]);
  const right = M.checkPlacement({ x: 2, y: 0, width: 1, height: 1 }, areas);
  assert.equal(right.ok, false);
  assert.ok(right.outsideInclude! > 0.99);
  const left = M.checkPlacement({ x: -3, y: 0, width: 1, height: 1 }, areas);
  assert.equal(left.ok, true);
  assert.equal(left.outsideInclude, 0);
  const straddle = M.checkPlacement({ x: -0.5, y: 0, width: 1, height: 1 }, areas);
  assert.equal(straddle.ok, false);
  near(straddle.outsideInclude!, 0.5, 1e-6);
  assert.equal(M.checkPlacement({ x: 2, y: 0, width: 1, height: 1 }, M.resolveSafeAreas(frame, {})).outsideInclude, null);
});

test("#9 title/action/caption insets and visibility are measured against the frame region (letterbox)", () => {
  const frame = { width: 14.2222, height: 8 };
  const lb = M.resolveSafeAreas(frame, {
    frame: { units: "scene", insets: { top: 1, bottom: 1 } },
    title: { units: "fraction", insets: { top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 } },
  });
  const f = R(lb.regions.frame), t = R(lb.regions.title);
  near(f.height, 6); near(f.y, -3);
  near(t.height, 6 * 0.9, 1e-9); // 5% of the 6-high picture, not of the 8-high frame
  near(t.width, 14.2222 * 0.9, 1e-9);
  near(t.y, -3 + 0.3, 1e-9);
  // a rect in the black bar is not visible
  const bar = M.checkPlacement({ x: 0, y: 3.3, width: 1, height: 0.5 }, lb, { region: "frame" });
  assert.equal(bar.frameVisibleFraction, 0);
  assert.equal(bar.inFrame, false);
  assert.equal(bar.ok, false);
  const half = M.checkPlacement({ x: 0, y: 2.75, width: 1, height: 0.5 }, lb, { region: "frame" });
  near(half.frameVisibleFraction, 0.5, 1e-9);
  // px units are scaled to the picture area too
  const px = M.resolveSafeAreas({ ...frame, pixelWidth: 1920, pixelHeight: 1080 }, {
    frame: { units: "scene", insets: { top: 1, bottom: 1 } },
    action: { units: "px", insets: { top: 81 } }, // 81 px of an 810-px-high picture = 0.1
  });
  near(R(px.regions.action).height, 6 * 0.9, 1e-9);
  // an explicit region that sticks out of the frame region gets a diagnostic
  const out = M.resolveSafeAreas(frame, {
    frame: { units: "scene", insets: { top: 1, bottom: 1 } },
    caption: { units: "fraction", rect: { x: 0, y: 0.9, width: 1, height: 0.3 } },
  });
  assert.ok(out.diagnostics.some((d) => d.reason === "region-outside-frame" && d.region === "caption"));
  // failures name a reason
  const bad = M.resolveSafeAreas(frame, { action: { units: "fraction", insets: { left: 0.6, right: 0.6 } } });
  assert.deepEqual([bad.regions.action.ok, (bad.regions.action as any).reason], [false, "empty-region"]);
  assert.equal((bad.regions.caption as any).reason, "not-specified");
});

// --- 10: camera sync ---------------------------------------------------------------

test("#10 measurement syncs a MovingCamera frame without writing to the live camera", () => {
  const scene: any = new MovingCameraScene({ camera: new Camera() } as any);
  const cam = scene.camera;
  const sq = new Square({ sideLength: 1, strokeWidth: 0, fillOpacity: 1 }).shift([3, 0, 0]);
  cam.frame.scale(0.5).moveTo([3, 0, 0]);
  // the live camera has NOT been preRendered: its own fields are stale
  const staleWidth = cam.frameWidth;
  const synced = P(M.measureBounds(sq, { camera: cam })).inkEnvelope;
  // what the renderer would draw after preRender()
  const live = new Camera({ pixelWidth: 1920, pixelHeight: 1080 });
  live.frameWidth = staleWidth / 2; live.frameHeight = 4; live.frameCenter = [3, 0, 0];
  const expected = live.toPixel([2.5, 0.5, 0]);
  near(synced.x, expected[0], 1e-6); near(synced.y, expected[1], 1e-6);
  assert.equal(cam.frameWidth, staleWidth, "no write to the live camera");
  assert.deepEqual(cam.frameCenter, [0, 0, 0]);
  // renderer-equivalence: after a real preRender the numbers agree
  cam.preRender();
  const after = P(M.measureBounds(sq, { camera: cam })).inkEnvelope;
  near(after.x, synced.x, 1e-9); near(after.width, synced.width, 1e-9);
  // inspection and the camera space follow the same sync
  const scene2: any = new MovingCameraScene({ camera: new Camera() } as any);
  scene2.camera.frame.scale(0.5);
  near(M.createSpaceConverter(scene2.camera).visible.width, 14.2222222 / 2, 1e-4);
  const snap = M.snapshotFrame([sq], { camera: scene2.camera });
  near(snap.frame.height, 4, 1e-9);
  assert.equal(snap.cameraMoved, true);
});

// --- 11: fixed-in-frame in 2D scenes -------------------------------------------------

test("#11 measurement mirrors the renderer: fixed-in-frame is honored only by the 3D z-buffer path", () => {
  const hud = new Square({ sideLength: 1, strokeWidth: 0, fillOpacity: 1 }).shift([5, 0, 0]);
  (hud as any)._fixedInFrame = true;
  const cam2 = new Camera({ zoom: 0.1 });
  assert.equal(P(M.measureBounds(hud, { camera: cam2 })).onScreen.ok, false, "2D camera: flag ignored, as the renderer does");
  const noZ = new ThreeDCamera({ zoom: 10 }); noZ.disableZBuffer = true;
  assert.equal(P(M.measureBounds(hud, { camera: noZ })).onScreen.ok, false, "disableZBuffer: 2D painter path, flag ignored");
  const z = new ThreeDCamera({ zoom: 10 });
  near(P(M.measureBounds(hud, { camera: z })).visibleFraction, 1, 1e-9);
  assert.equal(M.honorsFixedInFrame(cam2), false);
  assert.equal(M.honorsFixedInFrame(z), true);
  assert.equal(M.honorsFixedInFrame(noZ), false);
});

// --- 12: items that cannot be placed -----------------------------------------------------

test("#12 items behind the camera or partly unprojectable produce skippedItems entries", () => {
  const behind = new Square({ sideLength: 1 }).shift([0, 0, 30]);
  const partly = new Line([0, 0, 0], [0, 0, 30]);
  const ok = new Circle();
  const r = M.inspectFrame([behind, partly, ok], { camera: new ThreeDCamera() });
  const b = r.skippedItems.find((s) => s.id === M.mobjectId(behind));
  assert.ok(b && b.check === "all" && b.reason === "unprojectable", JSON.stringify(r.skippedItems));
  const p = r.skippedItems.find((s) => s.id === M.mobjectId(partly));
  assert.ok(p && p.reason === "partially-unprojectable");
  assert.equal(r.skippedItems.find((s) => s.id === M.mobjectId(ok)), undefined);
  // a raster/TeX text with no em size says so rather than silently passing small-text
  const j = JSON.parse(JSON.stringify(r));
  assert.ok(Array.isArray(j.skippedItems) && Array.isArray(j.notes));
});

// --- 13: image transparent padding -------------------------------------------------------

test("#13 image ink excludes transparent pixel margins when pixels are readable, and says so when not", () => {
  const w = 8, h = 4;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 1; y < 3; y++) for (let x = 2; x < 6; x++) data[(y * w + x) * 4 + 3] = 255; // opaque 4x2 block in the middle
  const img = new ImageMobject({ width: w, height: h, data }, { width: 8, height: 4 });
  const b = M.measureBounds(img);
  const ink = R(b.ink);
  near(ink.width, 4); near(ink.height, 2); near(ink.x, -2); near(ink.y, -1);
  assert.ok(b.approximations.some((a) => a.includes("excludes fully transparent")));
  near(R(b.geometry).width, 8);
  const projected = P(M.measureBounds(img, { camera: new Camera() }));
  near(projected.inkEnvelope.width, 4 * 1920 / 14.2222222, 1e-3);
  const opaque = M.measureBounds(new ImageMobject({ width: 4, height: 4 }, { width: 8, height: 4 }));
  near(R(opaque.ink).width, 8);
  assert.ok(opaque.approximations.some((a) => a.includes("transparent pixel margins cannot be excluded")));
});

// --- nits ---------------------------------------------------------------------------------------

test("nit: plane-not-reached and plane-edge-on are distinguished; behind-the-camera plane hits are rejected", () => {
  const steep = M.createSpaceConverter(new ThreeDCamera({ phi: 88 * Math.PI / 180, theta: -90 * Math.PI / 180 }));
  const above = steep.frameToWorld({ x: 960, y: 0 }, { z: 0 });
  assert.equal(above.ok, false);
  if (!above.ok) assert.equal(above.reason, "plane-not-reached");
  const below = steep.frameToWorld({ x: 960, y: 500 }, { z: 0 });
  assert.equal(below.ok, true);
  const edge = M.createSpaceConverter(new ThreeDCamera({ phi: Math.PI / 2 })).frameToWorld({ x: 700, y: 300 }, { z: 0 });
  assert.equal(edge.ok, false);
  if (!edge.ok) assert.equal(edge.reason, "plane-edge-on");
  // a hit that is found must lie in front of the camera
  const c = new ThreeDCamera({ phi: 75 * Math.PI / 180, theta: -90 * Math.PI / 180 });
  const conv = M.createSpaceConverter(c);
  for (const py of [0, 100, 300, 540, 1000]) {
    const u = conv.frameToWorld({ x: 960, y: py }, { z: 0 });
    if (u.ok) assert.ok(c.focalDistance - c.projectionDepth(u.point) > 0);
  }
});

test("nit: object IDs do not depend on the mutable name", () => {
  const c = new Circle();
  const id = M.mobjectId(c);
  (c as any).name = "renamed";
  assert.equal(M.mobjectId(c), id);
  assert.ok(id.startsWith("Circle#"));
  assert.equal(M.measureBounds(c).id, id);
});

test("nit: includeHidden on a transparent object is not visible", () => {
  const sq = new Square(); sq.setOpacity(0);
  const b = M.measureBounds(sq, { includeHidden: true });
  assert.equal(b.ink.ok, true, "includeHidden still measures it");
  assert.equal(b.visible, false);
  assert.ok(b.visibilityReasons.includes("transparent"));
});

test("nit: anchors report fallbacks, accept clearance for collision, and document the centroid", () => {
  const sq = new Square({ sideLength: 2, strokeWidth: 0, fillOpacity: 1 });
  const a = M.measureAnchors(sq, { basis: "collision", clearance: 0.5 });
  near(a.anchors["top-right"]!.x, 1.5); near(a.anchors["top-right"]!.y, 1.5);
  assert.equal(a.basisUsed, "collision");
  assert.ok(a.notes.some((n) => n.includes("centroid")));
  const hidden = new Square({ sideLength: 2 }); hidden.setOpacity(0);
  const f = M.measureAnchors(hidden, { basis: "ink" });
  assert.equal(f.basisUsed, "geometry");
  assert.ok(f.notes.some((n) => n.includes("fall back")));
});

test("nit: cutTolerance means the same pixels at any zoom; moved cameras downgrade cut text to a note (#172)", () => {
  // The same 0.05-unit overshoot (about 6.75 px at 1080p) is judged the same at zoom 1 and zoom 2.
  const mk = (zoom: number) => {
    const t = new Text("Edge", { fontSize: 0.5 });
    const cam = new Camera({ zoom });
    const half = 14.2222222 * zoom / 2;
    t.shift([half - t.getRight()[0] + 0.05 * zoom, 0, 0]);
    return M.inspectFrame([t], { camera: cam, cutTolerance: 0.02 });
  };
  const r1 = mk(1), r2 = mk(2);
  assert.equal(r1.problems.filter((p) => p.check === "cut").length, 1);
  assert.equal(r2.problems.filter((p) => p.check === "cut").length, 1);
  // moved camera: cut text is a note, with a report-level remark
  const t = new Text("Cut off title", { fontSize: 0.6 }).shift([6.5, 0, 0]);
  const still = M.inspectFrame([t], { camera: new Camera() });
  assert.equal(still.problems.find((p) => p.check === "cut")!.severity, "error");
  assert.equal(still.notes.length, 0);
  const moved = M.inspectFrame([t], { camera: new Camera({ frameCenter: [0.5, 0, 0] }) });
  const cut = moved.problems.find((p) => p.check === "cut");
  if (cut) assert.equal(cut.severity, "note");
  assert.ok(moved.notes.some((n) => n.includes("camera moved")));
  assert.equal(moved.ok, true);
});

test("nit: 3D world rects drop z and say so", () => {
  const dot = new Line([0, 0, 0], [1, 0, 5]);
  const b = M.measureBounds(dot);
  assert.ok(b.approximations.some((a) => a.includes("drop z")));
});

test("nit: inspectScene reads a live scene (mobjects, camera, time, frame count)", () => {
  const a = new Text("Alpha", { fontSize: 0.5 });
  const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]);
  const scene = { mobjects: [a, b], camera: new Camera(), time: 2.5, frameCount: 75 };
  const r = M.inspectScene(scene);
  assert.equal(r.stamp.time, 2.5);
  assert.equal(r.stamp.frameIndex, 75);
  assert.equal(r.problems.filter((p) => p.check === "text-overlap").length, 1);
  assert.equal(r.problems[0].frame, 75);
  assert.equal(root.inspectScene(scene).problems.length, r.problems.length, "root entry point is the same function");
  // options override the scene
  assert.equal(M.inspectScene(scene, { time: 9 }).stamp.time, 9);
  // an animatable camera frame is honored
  const ms: any = new MovingCameraScene({ camera: new Camera() } as any);
  ms.camera.frame.scale(0.5);
  const r2 = M.inspectScene({ mobjects: [a], camera: ms.camera });
  near(r2.frameRect.height, 4, 1e-9);
});

test("nit: ids option overrides how ids are derived everywhere", () => {
  const a = new Text("Alpha", { fontSize: 0.5 });
  const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]);
  const names = new Map<unknown, string>([[a, "title"], [b, "subtitle"]]);
  const r = M.inspectFrame([a, b], { ids: (m) => names.get(m) ?? "other" });
  assert.deepEqual(r.problems[0].objects.map((o) => o.id).sort(), ["subtitle", "title"]);
});

// --- #201: Paragraph, Code, MathTex -------------------------------------------------------

test("#201 Paragraph is measured from its lines", () => {
  const p = new Paragraph("Short", "A longer second line", "third", { fontSize: 0.4 });
  const m = M.measureText(p);
  assert.equal(m.source, "paragraph-lines");
  assert.equal(m.lineCount, 3);
  assert.equal(m.provisional, false);
  assert.ok(m.lines[0].baseline! > m.lines[1].baseline! && m.lines[1].baseline! > m.lines[2].baseline!);
  assert.ok(R(m.lines[1].layout).width > R(m.lines[0].layout).width);
  // the block contains every line
  const block = R(m.layout);
  for (const l of m.lines) assert.ok(M.rectContains(block, R(l.layout), 1e-9));
  assert.ok(m.ascent! > 0 && m.emHeight! > 0);
  // moving the paragraph moves its metrics and makes a held measurement stale
  p.shift([1, 0, 0]);
  assert.equal(M.isTextMeasurementStale(m, p), true);
  near(R(M.measureText(p).lines[0].layout).x, R(m.lines[0].layout).x + 1, 1e-9);
  // and a paragraph is inspected as text
  const r = M.inspectFrame([new Paragraph("one", "two", { fontSize: 0.4 })]);
  assert.equal(r.problems.filter((x) => x.check === "small-text").length, 0);
});

test("#201 Code is measured from token rows; line numbers are not part of the lines", () => {
  const code = new Code("const x = 1;\nlet yy = 22;", { language: "js", fontSize: 0.3 } as any);
  const m = M.measureText(code);
  assert.equal(m.source, "code-tokens");
  assert.equal(m.lineCount, 2);
  assert.equal(m.lines[0].text.replace(/\s+/g, ""), "constx=1;");
  assert.ok(m.lines[0].baseline! > m.lines[1].baseline!);
  assert.ok(R(m.lines[0].layout).width > 0 && R(m.lines[0].ink).width > 0);
  const lineNumbers = code.lineNumbers.getBoundingBox();
  assert.ok(R(m.layout).x >= lineNumbers.max[0] - 1e-6, "line numbers sit left of the measured code");
  assert.equal(M.isTextMeasurementStale(m, code), false);
});

test("#201 MathTex is measured from outlines: ink real, baseline and ascent unavailable and flagged", async () => {
  await initMathTex();
  const eq = new MathTex("x^2 + y^2 = z^2");
  const m = M.measureText(eq);
  assert.equal(m.source, "math-outlines");
  assert.equal(m.provisional, true);
  assert.ok(m.provisionalReasons.includes("no-typographic-metrics"));
  assert.equal(m.quality.ink, "measured");
  assert.equal(m.quality.baselines, "unavailable");
  assert.equal(m.ascent, null);
  assert.equal(m.lines[0].baseline, null);
  const bb = eq.getBoundingBox();
  const ink = R(m.ink);
  assert.ok(ink.width > 0 && ink.width <= bb.max[0] - bb.min[0] + 1e-9);
  // inspection reports the missing em size instead of passing small-text silently
  const r = M.inspectFrame([eq]);
  assert.ok(r.skippedItems.some((s) => s.check === "small-text" && s.reason === "em-size-unavailable"));
});

test("review repro: become() takes the other text's content, layout and a new measurement key", () => {
  const a = new Text("Short", { fontSize: 0.5 });
  const b = new Text("A much longer\nsecond line", { fontSize: 0.5 }).shift([0, 2, 0]);
  const k0 = M.textMeasurementKey(a);
  const held = M.measureText(a);
  a.become(b);
  const m = M.measureText(a);
  assert.equal(m.lineCount, 2);
  assert.equal(m.provisional, false);
  assert.notEqual(M.textMeasurementKey(a), k0);
  assert.equal(M.isTextMeasurementStale(held, a), true);
  assert.deepEqual(m.lines.map((l) => l.text), ["A much longer", "second line"]);
  near(R(m.layout).width, R(M.measureText(b).layout).width, 1e-9);
});
