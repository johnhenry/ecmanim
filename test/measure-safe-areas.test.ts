import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveSafeAreas, checkPlacement, subtractRects, SAFE_AREA_PRESETS, exclusionAt, frameRect, createSpaceConverter,
} from "../src/measure/index.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const LANDSCAPE = { width: 16, height: 9 };
const PORTRAIT = { width: 4.5, height: 8 };
const SQUARE = { width: 8, height: 8 };

test("asymmetric insets in fractions resolve per physical side (Y-up)", () => {
  const r = resolveSafeAreas(LANDSCAPE, { action: { units: "fraction", insets: { top: 0.1, bottom: 0.2, left: 0.05, right: 0 } } });
  const a = r.regions.action.rect;
  near(a.x, -8 + 0.8);
  near(a.width, 16 - 0.8);
  near(a.y, -4.5 + 0.2 * 9); // bottom inset raises the min-y edge
  near(a.y + a.height, 4.5 - 0.1 * 9);
  assert.equal(r.space.name, "camera");
  assert.deepEqual(r.diagnostics, []);
});

test("units: scene and px resolve to the same region", () => {
  const frame = { ...LANDSCAPE, pixelWidth: 1600, pixelHeight: 900 };
  const a = resolveSafeAreas(frame, { action: { units: "px", insets: { left: 160, right: 160, top: 90, bottom: 90 } } }).regions.action.rect;
  const b = resolveSafeAreas(frame, { action: { units: "scene", insets: { left: 1.6, right: 1.6, top: 0.9, bottom: 0.9 } } }).regions.action.rect;
  const c = resolveSafeAreas(frame, { action: { units: "fraction", insets: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 } } }).regions.action.rect;
  assert.deepEqual(a, b); assert.deepEqual(b, c);
  const missing = resolveSafeAreas(LANDSCAPE, { action: { units: "px", insets: { left: 10 } } });
  assert.equal(missing.regions.action.ok, false);
  assert.ok(missing.diagnostics.some((d) => d.reason === "missing-pixel-size"));
});

test("presets exist for landscape, portrait and square and are versioned", () => {
  for (const id of ["broadcast-90-93@1", "vertical-social@1", "square-feed@1"]) assert.ok(SAFE_AREA_PRESETS[id], id);
  const l = resolveSafeAreas(LANDSCAPE, SAFE_AREA_PRESETS["broadcast-90-93@1"]);
  const p = resolveSafeAreas(PORTRAIT, SAFE_AREA_PRESETS["vertical-social@1"]);
  const s = resolveSafeAreas(SQUARE, SAFE_AREA_PRESETS["square-feed@1"]);
  for (const r of [l, p, s]) {
    assert.deepEqual(r.diagnostics, []);
    assert.ok(r.regions.title.ok && r.regions.action.ok && r.regions.caption.ok);
  }
  near(l.regions.title.rect.width / 16, 0.9);
  assert.ok(p.regions.action.rect.height / 8 < 0.75, "portrait reserves the platform UI");
  // overriding a preset: spread and replace one region
  const custom = resolveSafeAreas(PORTRAIT, { ...SAFE_AREA_PRESETS["vertical-social@1"], caption: { units: "fraction", insets: { top: 0.85 } } });
  assert.ok(custom.regions.caption.rect.height < p.regions.caption.rect.height);
  assert.throws(() => { (SAFE_AREA_PRESETS as any)["x"] = 1; });
});

test("format change: the same fractional spec adapts to a new aspect ratio", () => {
  const spec = SAFE_AREA_PRESETS["broadcast-90-93@1"];
  const a = resolveSafeAreas(LANDSCAPE, spec).regions.action.rect;
  const b = resolveSafeAreas(PORTRAIT, spec).regions.action.rect;
  near(a.width / 16, b.width / 4.5);
  near(a.height / 9, b.height / 8);
});

test("invalid or empty regions are reported, not guessed", () => {
  const empty = resolveSafeAreas(LANDSCAPE, { action: { units: "fraction", insets: { left: 0.6, right: 0.6 } } });
  assert.equal(empty.regions.action.ok, false);
  assert.equal((empty.regions.action as any).reason, "empty-region");
  assert.ok(empty.diagnostics.some((d) => d.reason === "empty-region" && d.region === "action"));
  assert.deepEqual(empty.usable, []);
  const bad = resolveSafeAreas(LANDSCAPE, { action: { units: "fraction", insets: { left: NaN } } });
  assert.equal(bad.regions.action.ok, false);
  assert.ok(bad.diagnostics.some((d) => d.severity === "error"));
});

test("exclusions: static, time-scoped (reserve/release) and moving", () => {
  const spec = { action: { units: "fraction" as const, insets: {} } };
  const logo = { id: "logo", rect: { x: 5, y: 3, width: 2, height: 1 } };
  const caption = { id: "captions", rect: { x: -8, y: -4.5, width: 16, height: 1.5 }, from: 2, to: 5 };
  const speaker = { id: "speaker", keyframes: [{ t: 0, rect: { x: -8, y: 0, width: 2, height: 2 } }, { t: 4, rect: { x: 6, y: 0, width: 2, height: 2 } }] };
  const at = (t: number) => resolveSafeAreas(LANDSCAPE, spec, [logo, caption, speaker], t);
  assert.equal(at(0).exclusions.find((e) => e.id === "captions")!.active, false);
  assert.equal(at(3).exclusions.find((e) => e.id === "captions")!.active, true);
  assert.equal(at(5).exclusions.find((e) => e.id === "captions")!.active, false, "released at `to`");
  assert.equal(at(1).exclusions.find((e) => e.id === "captions")!.rect, null);
  near(at(2).exclusions.find((e) => e.id === "speaker")!.rect!.x, -8 + 14 * 0.5);
  near(at(99).exclusions.find((e) => e.id === "speaker")!.rect!.x, 6, 1e-12);
  // usable area shrinks while the caption band is reserved and recovers on release
  const area = (r: ReturnType<typeof at>) => r.usable.reduce((s, u) => s + u.width * u.height, 0);
  assert.ok(area(at(3)) < area(at(1)));
  assert.ok(area(at(5)) > area(at(3)));
  // exclusions never mutate the scene or inputs
  assert.equal(Object.isFrozen(at(0)), true);
});

test("expand/inset zones, include zones, overlapping and outside exclusions", () => {
  const spec = { action: { units: "fraction" as const, insets: {} } };
  const z = exclusionAt({ id: "z", rect: { x: 0, y: 0, width: 2, height: 2 }, expand: 0.5 }, 0).rect!;
  assert.deepEqual(z, { x: -0.5, y: -0.5, width: 3, height: 3 });
  assert.equal(exclusionAt({ id: "z", rect: { x: 0, y: 0, width: 2, height: 2 }, expand: -2 }, 0).rect, null, "over-shrunk zone vanishes");
  const inc = resolveSafeAreas(LANDSCAPE, spec, [{ id: "stage", mode: "include", rect: { x: -2, y: -2, width: 4, height: 4 } }], 0);
  assert.deepEqual(inc.usable, [{ x: -2, y: -2, width: 4, height: 4 }]);
  const overl = resolveSafeAreas(LANDSCAPE, spec, [
    { id: "a", rect: { x: 0, y: 0, width: 3, height: 3 } },
    { id: "b", rect: { x: 2, y: 1, width: 3, height: 3 } },
    { id: "far", rect: { x: 100, y: 100, width: 1, height: 1 } },
  ], 0);
  assert.ok(overl.diagnostics.some((d) => d.reason === "exclusions-overlap"));
  assert.ok(overl.diagnostics.some((d) => d.reason === "exclusion-outside-region"));
  const total = overl.usable.reduce((s, u) => s + u.width * u.height, 0);
  near(total, 16 * 9 - (9 + 9 - 2)); // union of a and b: overlap is [2,3] x [1,3]
  const full = resolveSafeAreas(LANDSCAPE, spec, [{ id: "all", rect: { x: -9, y: -5, width: 18, height: 10 } }], 0);
  assert.deepEqual(full.usable, []);
  assert.ok(full.diagnostics.some((d) => d.reason === "usable-empty"));
});

test("subtractRects: disjoint pieces, shared edges leave the base intact", () => {
  const base = { x: 0, y: 0, width: 4, height: 4 };
  assert.deepEqual(subtractRects(base, [{ x: 4, y: 0, width: 1, height: 4 }]), [base]);
  const pieces = subtractRects(base, [{ x: 1, y: 1, width: 2, height: 2 }]);
  near(pieces.reduce((s, u) => s + u.width * u.height, 0), 12);
});

test("placement checks: partial off-screen, shared edge, intentional overlap, containment", () => {
  const spec = { action: { units: "fraction" as const, insets: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 } } };
  const areas = resolveSafeAreas(LANDSCAPE, spec, [
    { id: "logo", rect: { x: 4, y: 2, width: 2, height: 1 }, allowOverlap: ["watermark"] },
  ], 0);
  const ok = checkPlacement({ x: -1, y: -1, width: 2, height: 2 }, areas);
  assert.equal(ok.ok, true);
  assert.equal(ok.regions.action, "inside");
  const off = checkPlacement({ x: 7, y: 0, width: 2, height: 1 }, areas);
  near(off.frameVisibleFraction, 0.5);
  assert.equal(off.inFrame, false);
  assert.equal(off.regions.action, "outside");
  assert.equal(off.ok, false);
  const crossing = checkPlacement({ x: 5.4, y: 0, width: 2, height: 1 }, areas);
  assert.equal(crossing.regions.action, "overflow");
  assert.equal(crossing.inFrame, true);
  assert.equal(crossing.ok, false);
  // touching the exclusion edge is not a collision
  assert.equal(checkPlacement({ x: 2, y: 2, width: 2, height: 1 }, areas).collisions.length, 0);
  const hit = checkPlacement({ x: 4.5, y: 2.2, width: 1, height: 0.5 }, areas, { contentId: "caption" });
  assert.equal(hit.collisions.length, 1);
  assert.equal(hit.ok, false);
  const allowed = checkPlacement({ x: 4.5, y: 2.2, width: 1, height: 0.5 }, areas, { contentId: "watermark" });
  assert.equal(allowed.collisions[0].intentional, true);
  assert.equal(allowed.ok, true);
  const outside = checkPlacement({ x: 20, y: 20, width: 1, height: 1 }, areas);
  assert.equal(outside.regions.frame, "outside");
  assert.equal(outside.frameVisibleFraction, 0);
});

test("regions convert to world and output space through the camera", () => {
  const cam = new Camera({ frameCenter: [2, 0, 0] });
  const areas = resolveSafeAreas({ width: cam.frameWidth, height: cam.frameHeight, pixelWidth: 1920, pixelHeight: 1080 }, { action: { units: "fraction", insets: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 } } });
  const conv = createSpaceConverter(cam);
  const world = conv.convertRect(areas.regions.action.rect, "camera", "world");
  assert.ok(world.ok);
  if (world.ok) near(world.rect.x + world.rect.width / 2, 2, 1e-9);
  const px = conv.convertRect(areas.regions.action.rect, "camera", "frame");
  assert.ok(px.ok && px.exact);
  if (px.ok) { near(px.rect.x, 192, 1e-6); near(px.rect.y, 108, 1e-6); }
  assert.deepEqual(frameRect({ width: 4, height: 2 }), { x: -2, y: -1, width: 4, height: 2 });
});
