// #160, point 2: Mobject.fixOrientation() / unfixOrientation() set the flag that
// ThreeDScene.addFixedOrientationMobjects() sets, without needing the scene. #482: a group keeps its shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Circumscribe, Flash, FocusOn } from "../src/animation/extra.ts";
import { FlashAround } from "../src/animation/indication_extra.ts";
import { isFixedWith } from "../src/renderer/fixed_with.ts";
import { YELLOW } from "../src/core/color.ts";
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

/** The box of the yellow pixels, also of faint ones: the lines are thinner than a pixel here. */
function yellow(data: Uint8ClampedArray): { x: number; y: number; width: number } {
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let i = 0; i < W * H; i++) {
    if (!(data[4 * i] > 15 && data[4 * i + 1] > 15 && data[4 * i + 2] < 0.7 * data[4 * i])) continue;
    x0 = Math.min(x0, i % W); x1 = Math.max(x1, i % W); y0 = Math.min(y0, Math.floor(i / W)); y1 = Math.max(y1, Math.floor(i / W));
  }
  assert.ok(x1 > x0, "something yellow is there");
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: x1 - x0 };
}

test("a highlight about a part of a fixed label is about it, not beside it (#496)", async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const unit = W / new ThreeDCamera().frameWidth;
  const flags: Array<(label: any) => void> = [
    (label) => { new ThreeDScene().addFixedOrientationMobjects(label); },
    (label) => { label.fixOrientation(); },
    (label) => { label._fixedInFrame = true; }, // on the group only
  ];
  for (const flag of flags) {
    for (const make of [
      (part: any) => new Circumscribe(part, { fadeIn: true }),
      (part: any) => new Flash(part, { color: YELLOW, numLines: 4 }),
      (part: any) => new FocusOn(part, { color: YELLOW, fillOpacity: 1, startRadius: 1 }),
      (part: any) => new FlashAround(part, { timeWidth: 3 }),
    ]) {
      const label = formula().shift([1, -1, 0.5]), part = label.submobjects[1];
      flag(label);
      const anim: any = make(part);
      anim.begin();
      anim.interpolate(0.5);
      const alone = middle(await render(label), 1), box = yellow(await render(label, anim.mobject));
      assert.ok(Math.abs(box.x - alone[0]) <= 1.5 && Math.abs(box.y - alone[1]) <= 1.5, `${anim.constructor.name}: ${box.x} ${box.y}, not ${alone}`);
      if (anim instanceof Circumscribe) assert.ok(Math.abs(box.width - (0.6 + 0.2) * unit) < 3, `not turned with the camera: ${box.width}`);
    }
  }
  // What the caller says counts, and about something that is not fixed nothing changes.
  const label = formula().fixOrientation();
  assert.equal(isFixedWith((new Circumscribe(label.submobjects[1], { fixedOrientation: false }) as any).mobject), false);
  const loose = formula(), rect = (new Circumscribe(loose.submobjects[1]) as any).mobject;
  assert.ok(same(await render(loose, rect), await render(loose, rect.copy())));
});
