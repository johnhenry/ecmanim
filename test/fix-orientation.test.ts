// #160, point 2: Mobject.fixOrientation() / unfixOrientation() set the flag that
// ThreeDScene.addFixedOrientationMobjects() sets, without needing the scene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const W = 160, H = 90;

async function render(...mobs: any[]): Promise<Uint8ClampedArray> {
  const mod = await loadNapiCanvas();
  const ctx = mod.createCanvas(W, H).getContext("2d");
  const camera = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -0.4 });
  new CanvasRenderer(ctx, camera).renderScene3D(mobs);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
}

const square = () => new Square({ sideLength: 2, fillOpacity: 1, color: "#58C4DD" }).shift([2, 1, 0]);
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.length === b.length && a.every((v, i) => v === b[i]);

test("fixOrientation flags the whole family, chains, and unfixOrientation clears it", () => {
  const a = square(), b = square();
  const g = new VGroup(a, b);
  assert.equal(g.isFixedOrientation(), false);
  assert.equal(g.fixOrientation(), g);
  assert.ok([g, a, b].every((m) => m.isFixedOrientation() && !m.isFixedInFrame()));
  assert.equal(g.copy().isFixedOrientation(), true);
  assert.equal(g.unfixOrientation(), g);
  assert.ok([g, a, b].every((m) => !m.isFixedOrientation()));
});

test("isFixedOrientation sees the scene-level flag, and the scene can clear the flag of the method", () => {
  const scene = new ThreeDScene();
  const s = square();
  scene.addFixedOrientationMobjects(s);
  assert.equal(s.isFixedOrientation(), true);
  s.unfixOrientation().fixOrientation();
  scene.removeFixedOrientationMobjects(s);
  assert.equal(s.isFixedOrientation(), false);
});

test("fixOrientation renders the same pixels as addFixedOrientationMobjects", async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const viaScene = square();
  new ThreeDScene().addFixedOrientationMobjects(viaScene);
  const viaMethod = square().fixOrientation();
  const fixed = await render(viaMethod);
  const free = await render(square());
  assert.ok(same(fixed, await render(viaScene)), "method and scene call draw the same frame");
  assert.ok(!same(fixed, free), "not turned with the camera");
  assert.ok(!same(fixed, await render(square().fixInFrame())), "but it moves with it");
  assert.ok(same(await render(square().fixOrientation().fixInFrame()), await render(square().fixInFrame())), "fixed in the frame wins");
  assert.ok(same(await render(viaMethod.unfixOrientation()), free), "unfixOrientation restores the 3D draw");
});
