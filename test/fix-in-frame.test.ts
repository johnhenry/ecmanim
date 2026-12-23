// #160: Mobject.fixInFrame() / unfixFromFrame() set the flag that
// ThreeDScene.addFixedInFrameMobjects() sets, without needing the scene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const W = 160, H = 90;

async function render(mobs: any[]): Promise<Uint8ClampedArray> {
  const mod = await loadNapiCanvas();
  const canvas = mod.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -0.4 });
  new CanvasRenderer(ctx, camera).renderScene3D(mobs);
  return new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
}

const square = () => new Square({ sideLength: 2, fillOpacity: 1, color: "#58C4DD" }).shift([2, 1, 0]);
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.length === b.length && a.every((v, i) => v === b[i]);

test("fixInFrame flags the whole family, chains, and unfixFromFrame clears it", () => {
  const a = square(), b = square();
  const g = new VGroup(a, b);
  assert.equal(g.isFixedInFrame(), false);
  assert.equal(g.fixInFrame(), g);
  assert.ok(g.isFixedInFrame() && a.isFixedInFrame() && b.isFixedInFrame());
  assert.equal(g.unfixFromFrame(), g);
  assert.ok(!g.isFixedInFrame() && !a.isFixedInFrame() && !b.isFixedInFrame());
});

test("isFixedInFrame sees the scene-level flag and a copy keeps it", () => {
  const scene = new ThreeDScene();
  const s = square();
  scene.addFixedInFrameMobjects(s);
  assert.equal(s.isFixedInFrame(), true);
  assert.equal(s.copy().isFixedInFrame(), true);
  scene.removeFixedInFrameMobjects(s);
  assert.equal(s.isFixedInFrame(), false);
});

test("fixInFrame renders the same pixels as addFixedInFrameMobjects", async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const viaScene = square();
  new ThreeDScene().addFixedInFrameMobjects(viaScene);
  const viaMethod = square().fixInFrame();
  const fixedScene = await render([viaScene]);
  const fixedMethod = await render([viaMethod]);
  const free = await render([square()]);
  assert.ok(same(fixedMethod, fixedScene), "method and scene call draw the same frame");
  assert.ok(!same(fixedMethod, free), "a fixed square is not drawn through the tilted camera");
  assert.ok(same(await render([viaMethod.unfixFromFrame()]), free), "unfixFromFrame restores the 3D draw");
});
