// #145: LinearTransformationScene honours includeBackgroundPlane and
// includeForegroundPlane.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LinearTransformationScene } from "../src/scene/vector_space_scene.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";

const scene = (config: Record<string, unknown> = {}) => {
  const s = new LinearTransformationScene({ camera: new Camera({ pixelWidth: 160, pixelHeight: 90, fps: 5 }), ...config });
  (s as any).frameHandler = async () => {};
  return s;
};

test("by default both planes are there, background first", () => {
  for (const s of [scene(), scene({ includeBackgroundPlane: true, includeForegroundPlane: true })]) {
    assert.deepEqual(s.mobjects, [s.backgroundPlane, s.plane, s.iHat, s.jHat]);
    assert.deepEqual(s.transformableMobjects, [s.plane, s.iHat, s.jHat]);
  }
});

test("includeBackgroundPlane: false leaves the background plane out", () => {
  const s = scene({ includeBackgroundPlane: false });
  assert.deepEqual(s.mobjects, [s.plane, s.iHat, s.jHat]);
  assert.ok(s.backgroundPlane, "still built");
});

test("includeForegroundPlane: false leaves the plane out, also after a transformation", async () => {
  const s = scene({ includeForegroundPlane: false });
  assert.deepEqual(s.mobjects, [s.backgroundPlane, s.iHat, s.jHat]);
  assert.deepEqual(s.transformableMobjects, [s.iHat, s.jHat]);
  assert.deepEqual(s.plane!.coordsToPoint(1, 1), s.backgroundPlane.coordsToPoint(1, 1), "its coordinates still work");
  await s.applyMatrix([[0, -1], [1, 0]], { runTime: 0.2 });
  assert.ok(!s.mobjects.includes(s.plane!));
  assert.ok(Math.abs(s.iHat.getEnd()[1] - 1) < 1e-6, "the basis vectors still move");
});
