// #160, point 2: Mobject.fixOrientation() / unfixOrientation() set the flag that
// ThreeDScene.addFixedOrientationMobjects() sets, without needing the scene. #482: a group keeps its shape.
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
  const g = new VGroup(square(), new VGroup(square())).fixOrientation();
  scene.removeFixedOrientationMobjects(g);
  assert.ok(g.getFamily().every((m) => !m.isFixedOrientation()), "also in a group");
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

/** Two bars, one up and to the right of the other, as an exponent. */
const formula = () => new VGroup(
  new Square({ sideLength: 1, fillOpacity: 1, strokeWidth: 0, color: "#ff0000" }),
  new VGroup(new Square({ sideLength: 0.6, fillOpacity: 1, strokeWidth: 0, color: "#00ff00" }).shift([1.5, 1, 0])),
);

/** The middle of the pixels in which `channel` is the brightest. */
function middle(data: Uint8ClampedArray, channel: number): [number, number] {
  let x = 0, y = 0, n = 0;
  for (let i = 0; i < W * H; i++) {
    const p = data.subarray(4 * i, 4 * i + 3);
    if (p[channel] > 200 && p[(channel + 1) % 3] < 60 && p[(channel + 2) % 3] < 60) { x += i % W; y += Math.floor(i / W); n++; }
  }
  assert.ok(n > 10, `${n} pixels`);
  return [x / n, y / n];
}

test("a group with a fixed orientation keeps its shape, and its centre is where the camera shows it (#482)", async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const at = [1, -1, 0.5], unit = W / new ThreeDCamera().frameWidth;
  const viaScene = formula().shift(at), viaMethod = formula().shift(at).fixOrientation();
  new ThreeDScene().addFixedOrientationMobjects(viaScene);
  const data = await render(viaScene);
  assert.ok(same(data, await render(viaMethod)), "the scene and the method draw the same frame");
  const [red, green] = [middle(data, 0), middle(data, 1)];
  assert.ok(Math.abs(green[0] - red[0] - 1.5 * unit) < 1 && Math.abs(green[1] - red[1] + unit) < 1, `${red} ${green}`);
  const camera = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -0.4 });
  const c = viaScene.getCenter(), [x, y] = camera.toPixel(c), own = viaScene.submobjects[0].getCenter();
  assert.ok(Math.abs(red[0] + 0.5 - x - (own[0] - c[0]) * unit) < 1 && Math.abs(red[1] + 0.5 - y + (own[1] - c[1]) * unit) < 1, `${red} at ${x} ${y}`);
  // In a group that is not fixed, the label is still the outermost one with the flag.
  assert.ok(same(data, await render(new VGroup(viaScene))));
});
