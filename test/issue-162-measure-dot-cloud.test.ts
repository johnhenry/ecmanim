// #162, slice 3: inspectFrame(), measureBounds() and pickAt() see a cloud of dots, radii included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DotCloud, GlowDot, TrueDot } from "../src/mobject/dot_cloud.ts";
import { Square } from "../src/mobject/geometry.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { measureBounds, inspectFrame, snapshotFrame } from "../src/measure/index.ts";
import { pickAt } from "../src/studio/interactive.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const near = (a: any, b: any, eps = 1e-9) => { for (const k of ["x", "y", "width", "height"]) assert.ok(Math.abs(a[k] - b[k]) <= eps, `${k}: ${a[k]} is not ${b[k]}`); };
const rect = (r: any) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.rect; };
const cloud = () => new DotCloud([[-1, 0, 0], [2, 1, 0]], { radius: 0.25 });

test("measureBounds(): the ink of a cloud is its dots, not their centres", () => {
  const b = measureBounds(cloud(), { camera: new Camera() });
  assert.deepEqual([b.visible, b.visibilityReasons, b.members], [true, [], { counted: 1, hidden: 0 }]);
  near(rect(b.ink), { x: -1.25, y: -0.25, width: 3.5, height: 1.5 });
  near(rect(b.geometry), { x: -1, y: 0, width: 3, height: 1 });
  const own = cloud().setRadii([0.5, 0.1]);
  near(rect(measureBounds(own).ink), { x: -1.5, y: -0.5, width: 3.6, height: 1.6 });
  near(rect(measureBounds(new TrueDot([1, 1, 0], { radius: 0.5 })).ink), { x: 0.5, y: 0.5, width: 1, height: 1 });
});

test("measureBounds(): a cloud that draws nothing is not visible", () => {
  for (const c of [cloud().setOpacity(0), cloud().setRadius(0), new DotCloud([])]) assert.equal(measureBounds(c).visible, false);
});

test("the projected box holds every painted pixel and no more, in 2D and in 3D", async (t) => {
  if (!(await loadNapiCanvas())) return t.skip("@napi-rs/canvas unavailable");
  const { createCanvas } = await loadNapiCanvas();
  const size = { pixelWidth: 480, pixelHeight: 270 };
  const balls = () => new DotCloud([[-2, 0, 1], [1, 1, -1], [0, -2, 0]], { radii: [0.6, 0.3, 0.5], color: "#ffffff" });
  for (const [name, camera] of [["2D", new Camera(size)], ["3D", new ThreeDCamera({ ...size, phi: 1.2, theta: -0.7 })]] as const) {
    const ctx = createCanvas(size.pixelWidth, size.pixelHeight).getContext("2d"), mob = balls();
    new CanvasRenderer(ctx, camera as any).renderScene([mob]);
    const { data } = ctx.getImageData(0, 0, size.pixelWidth, size.pixelHeight);
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < size.pixelHeight; y++) for (let x = 0; x < size.pixelWidth; x++) {
      if (data[4 * (y * size.pixelWidth + x)] > 60) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
    }
    const p: any = measureBounds(mob, { camera: camera as any }).projected;
    assert.equal(p.ok, true, name);
    near(p.envelope, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, 1.5);
  }
});

test("inspectFrame(): a cloud is an object of the frame, and one at the edge is cut", () => {
  const snap = snapshotFrame([cloud()], { camera: new Camera() });
  assert.equal(snap.omitted.length, 0, JSON.stringify(snap.omitted));
  near(rect(snap.items[0].rect), { x: -1.25, y: -0.25, width: 3.5, height: 1.5 }, 1e-6);
  // The centre is inside the frame, the dot is not.
  const cut = inspectFrame([new DotCloud([[7, 0, 0]], { radius: 0.5 })], { camera: new Camera() }).problems.map((p) => p.check);
  assert.deepEqual(cut, inspectFrame([new Square({ sideLength: 1 }).shift([7, 0, 0])], { camera: new Camera() }).problems.map((p) => p.check));
  assert.ok(cut.includes("cut"), `${cut}`);
});

test("pickAt() finds a cloud at the rim of a dot", () => {
  const camera = new Camera(), dot = new GlowDot([3, 0, 0], { radius: 0.5 });
  const at = (x: number, y: number, mobs: any[]) => { const [px, py] = camera.toPixel([x, y, 0]); return pickAt(px, py, mobs, camera)?.mobject; };
  assert.equal(at(3.45, 0, [dot]), dot);
  assert.equal(at(3.55, 0, [dot]), undefined);
});
