import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { MappingCamera } from "../src/camera/mapping_camera.ts";
import { createSpaceConverter, SPACES, toTopLeftYDown, fromTopLeftYDown } from "../src/measure/index.ts";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/measure-spaces-roundtrip.json", import.meta.url), "utf8"));
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test("spaces are described with origin, units and axis direction", () => {
  assert.equal(SPACES.world.yAxis, "up");
  assert.equal(SPACES.world.origin, "center");
  assert.equal(SPACES.output.yAxis, "down");
  assert.equal(SPACES.output.origin, "top-left");
  assert.equal(SPACES.output.units, "px");
});

for (const c of fixtures.cases) {
  test(`fixture round-trip: ${c.name}`, () => {
    const cam = new Camera(c.camera);
    const conv = createSpaceConverter(cam);
    const fwd = conv.worldToOutput(c.world);
    assert.ok(fwd.ok);
    if (fwd.ok) { near(fwd.point.x, c.output[0]); near(fwd.point.y, c.output[1]); }
    const back = conv.outputToWorld({ x: c.output[0], y: c.output[1] });
    assert.equal(back.kind, "point");
    if (back.kind === "point") { near(back.point[0], c.world[0], 1e-7); near(back.point[1], c.world[1], 1e-7); }
    // camera space is just the pixel grid re-centered in frame units
    const cs = conv.worldToCamera(c.world);
    assert.ok(cs.ok);
    if (cs.ok) {
      const out = conv.cameraToOutput(cs.point);
      near(out.x, c.output[0]); near(out.y, c.output[1]);
    }
  });
}

test("fractional coordinates are preserved (no rounding)", () => {
  const conv = createSpaceConverter(new Camera());
  const r = conv.worldToOutput([0.123456789, -0.987654321]);
  assert.ok(r.ok);
  if (r.ok) assert.notEqual(r.point.x, Math.round(r.point.x));
});

test("rect conversion: axis-aligned is exact, rolled camera gives envelope larger than the quad", () => {
  const rect = { x: -1, y: -1, width: 2, height: 2 };
  const plain = createSpaceConverter(new Camera()).convertRect(rect, "world", "output");
  assert.ok(plain.ok && plain.exact);
  if (plain.ok) {
    near(plain.envelope.width, 2 * 1920 / (8 * 16 / 9));
    near(plain.envelope.height, 2 * 135);
  }
  const rolled = createSpaceConverter(new Camera({ rotation: Math.PI / 4 })).convertRect(rect, "world", "output");
  assert.ok(rolled.ok);
  if (rolled.ok) {
    assert.equal(rolled.exact, false);
    const q = rolled.quad;
    const quadArea = Math.abs((q[1].x - q[0].x) * (q[3].y - q[0].y) - (q[3].x - q[0].x) * (q[1].y - q[0].y));
    assert.ok(rolled.envelope.width * rolled.envelope.height > quadArea * 1.5, "envelope strictly encloses the rotated quad");
  }
});

test("rect and point round trip through every pair of spaces", () => {
  const conv = createSpaceConverter(new Camera({ frameCenter: [2, -1, 0], zoom: 1.7, rotation: 0.3 }));
  const origin = { x: 0.5, y: 0.25 };
  const spaces = ["local", "world", "camera", "output"] as const;
  const p = { x: 1.25, y: -0.75 };
  for (const a of spaces) for (const b of spaces) {
    const there = conv.convertPoint(p, a, b, { localOrigin: origin });
    assert.ok(there.ok, `${a}->${b}`);
    if (!there.ok) continue;
    const back = conv.convertPoint(there.point, b, a, { localOrigin: origin });
    assert.ok(back.ok);
    if (back.ok) { near(back.point.x, p.x, 1e-6); near(back.point.y, p.y, 1e-6); }
  }
  const missing = conv.convertRect({ x: 0, y: 0, width: 1, height: 1 }, "local", "world");
  assert.equal(missing.ok, false);
});

test("directions convert through the camera Jacobian (zoom, roll, y flip)", () => {
  const conv = createSpaceConverter(new Camera({ zoom: 2 }));
  const d = conv.worldDirectionToOutput({ x: 1, y: 0 })!;
  near(d.x, 1920 / (14.222222222222221 * 2), 1e-6);
  near(d.y, 0);
  const up = conv.worldDirectionToOutput({ x: 0, y: 1 })!;
  assert.ok(up.y < 0, "world +y maps to output -y");
  const back = conv.outputDirectionToWorld(up, { x: 960, y: 540 })!;
  near(back.x, 0, 1e-6); near(back.y, 1, 1e-6);
});

test("fixed-in-frame ignores zoom, roll and pan; the camera does not", () => {
  const cam = new Camera({ zoom: 2, rotation: 0.5, frameCenter: [3, 3, 0] });
  const flat = createSpaceConverter(cam, { fixedInFrame: true }).worldToOutput([3, 3]);
  const live = createSpaceConverter(cam).worldToOutput([3, 3]);
  assert.ok(flat.ok && live.ok);
  if (flat.ok && live.ok) { near(flat.point.x, 960); near(flat.point.y, 540); near(live.point.x, 960); }
  const a = createSpaceConverter(cam, { fixedInFrame: true }).worldToOutput([4, 3]);
  const b = createSpaceConverter(new Camera({ frameCenter: [3, 3, 0] })).worldToOutput([4, 3]);
  assert.ok(a.ok && b.ok);
  if (a.ok && b.ok) near(a.point.x, b.point.x);
});

test("singular camera (zero zoom) has no inverse and says so", () => {
  const conv = createSpaceConverter(new Camera({ zoom: 1e-300 }));
  const r = conv.outputToWorld({ x: 100, y: 100 });
  assert.notEqual(r.kind, "point");
  const nan = createSpaceConverter(new Camera()).outputToWorld({ x: NaN, y: 0 });
  assert.equal(nan.kind, "unsupported");
});

test("a non-affine mapping camera still round-trips", () => {
  const cam = new MappingCamera({ mappingFunc: (p) => [p[0] + 0.1 * p[1] * p[1], p[1], 0] });
  const conv = createSpaceConverter(cam);
  const fwd = conv.worldToOutput([1, 0.5]);
  assert.ok(fwd.ok);
  if (!fwd.ok) return;
  const back = conv.outputToWorld(fwd.point);
  assert.equal(back.kind, "point");
  if (back.kind === "point") { near(back.point[0], 1, 1e-6); near(back.point[1], 0.5, 1e-6); }
});

test("3D camera: plane unprojection round-trips; no plane gives a ray; edge-on plane gives a ray", () => {
  const cam = new ThreeDCamera({ phi: 60 * Math.PI / 180, theta: -50 * Math.PI / 180, zoom: 1.3 });
  const conv = createSpaceConverter(cam);
  const w: [number, number, number] = [1.2, -0.7, 0];
  const px = conv.worldToOutput(w);
  assert.ok(px.ok);
  if (!px.ok) return;
  const onPlane = conv.outputToWorld(px.point, { z: 0 });
  assert.equal(onPlane.kind, "point");
  if (onPlane.kind === "point") { near(onPlane.point[0], 1.2, 1e-5); near(onPlane.point[1], -0.7, 1e-5); }

  const ray = conv.outputToWorld(px.point);
  assert.equal(ray.kind, "ray");
  if (ray.kind === "ray") {
    // The true point is on the ray: it projects to the same pixel.
    for (const t of [-2, 0, 3]) {
      const q = conv.worldToOutput([ray.origin[0] + ray.direction[0] * t, ray.origin[1] + ray.direction[1] * t, ray.origin[2] + ray.direction[2] * t]);
      assert.ok(q.ok);
      if (q.ok) { near(q.point.x, px.point.x, 1e-4); near(q.point.y, px.point.y, 1e-4); }
    }
  }
  const depthPt = conv.outputToWorld(px.point, { depth: cam.projectionDepth(w) });
  assert.equal(depthPt.kind, "point");
  if (depthPt.kind === "point") { near(depthPt.point[0], 1.2, 1e-4); near(depthPt.point[1], -0.7, 1e-4); near(depthPt.point[2], 0, 1e-4); }

  const edgeOn = createSpaceConverter(new ThreeDCamera({ phi: Math.PI / 2 }));
  const e = edgeOn.outputToWorld({ x: 700, y: 300 }, { z: 0 });
  assert.equal(e.kind, "ray", "edge-on plane has no unique point");
});

test("3D camera: behind-camera and near-plane points are reported, not projected", () => {
  const conv = createSpaceConverter(new ThreeDCamera());
  const behind = conv.worldToOutput([0, 0, 30]);
  assert.equal(behind.ok, false);
  if (!behind.ok) assert.equal(behind.reason, "behind-camera");
  const near20 = conv.worldToOutput([0, 0, 19.9999]);
  assert.equal(near20.ok, false);
  if (!near20.ok) assert.equal(near20.reason, "near-plane");
  assert.equal(conv.worldToOutput([0, 0, 0]).ok, true);
  assert.equal(conv.convertRect({ x: -1, y: -1, width: 2, height: 2 }, "world", "output", { z: 30 }).ok, false);
});

test("top-left Y-down conversion round-trips and flips y", () => {
  const frame = { x: -7, y: -4, width: 14, height: 8 };
  const r = { x: -7, y: 3, width: 2, height: 1 }; // top-left corner of the frame
  const t = toTopLeftYDown(r, frame);
  assert.deepEqual(t, { x: 0, y: 0, width: 2, height: 1 });
  assert.deepEqual(fromTopLeftYDown(t, frame), r);
});
