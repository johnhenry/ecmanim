// #162 slice 1 (and the SVG part of slice 2): DotCloud.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DotCloud } from "../src/mobject/dot_cloud.ts";
import { Dot, Circle } from "../src/mobject/geometry.ts";
import { Group, Mobject } from "../src/mobject/Mobject.ts";
import { VMobject } from "../src/mobject/VMobject.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";
import { Scene } from "../src/scene/Scene.ts";
import { collectBuffers } from "../src/renderer/geometry_util.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ~ ${b}`);

// --- the mobject ---------------------------------------------------------------

test("DotCloud: points are the centres; defaults follow ManimGL", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 2], [3, 0, 1]]);
  assert.ok(cloud instanceof Mobject);
  assert.ok(!(cloud instanceof VMobject));
  assert.deepEqual(cloud.points, [[0, 0, 0], [1, 2, 0], [3, 0, 1]]);
  assert.equal(cloud.getNumPoints(), 3);
  assert.equal(cloud.getRadius(), 0.05);
  assert.deepEqual(cloud.getRadii(), [0.05, 0.05, 0.05]);
  assert.equal(cloud.color.toHex().toLowerCase(), "#888888");
  assert.equal(cloud.opacity, 1);
  assert.equal(new DotCloud().getNumPoints(), 0);
});

test("DotCloud: radius, color and opacity options", () => {
  const cloud = new DotCloud([[0, 0, 0]], { radius: 0.2, color: "#FF0000", opacity: 0.5 });
  assert.equal(cloud.getRadius(), 0.2);
  assert.equal(cloud.colorAt(0).toHex().toLowerCase(), "#ff0000");
  assert.equal(cloud.opacity, 0.5);
});

test("DotCloud: setRadii per dot, stretched with interpolation; setRadius; scaleRadii", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  assert.equal(cloud.setRadii([0.1, 0.2, 0.3]), cloud);
  assert.deepEqual(cloud.getRadii(), [0.1, 0.2, 0.3]);
  assert.equal(cloud.getRadius(), 0.3);
  cloud.setRadii([0.1, 0.3]);
  cloud.getRadii().forEach((r, i) => near(r, [0.1, 0.2, 0.3][i]));
  cloud.setRadii([0.4]);
  assert.deepEqual(cloud.getRadii(), [0.4, 0.4, 0.4]);
  cloud.setRadius(0.1).scaleRadii(3);
  near(cloud.getRadius(), 0.3);
  assert.throws(() => cloud.setRadii([]));
});

test("DotCloud: setColors per dot, two colours make a gradient, setColor resets", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  cloud.setColors(["#FF0000", "#00FF00", "#0000FF"]);
  assert.deepEqual(cloud.getColors().map((c) => c.toHex().toLowerCase()), ["#ff0000", "#00ff00", "#0000ff"]);
  cloud.setColors(["#000000", "#FFFFFF"]);
  const mid = cloud.colorAt(1);
  near(mid.r, 0.5, 0.01); near(mid.g, 0.5, 0.01); near(mid.b, 0.5, 0.01);
  cloud.setColor("#FF0000");
  assert.equal(cloud.dotColors, null);
  assert.deepEqual(cloud.getColors().map((c) => c.toHex().toLowerCase()), ["#ff0000", "#ff0000", "#ff0000"]);
  assert.throws(() => cloud.setColors([]));
});

test("DotCloud: the bounding box includes the radii", () => {
  const cloud = new DotCloud([[0, 0, 0], [2, 0, 0]], { radius: 0.5 });
  assert.deepEqual(cloud.getBoundingBox(), { min: [-0.5, -0.5, -0.5], max: [2.5, 0.5, 0.5] });
  near(cloud.getWidth(), 3);
  near(cloud.getHeight(), 1);
  assert.ok(V.equals(cloud.getCenter(), [1, 0, 0], 1e-12));
  assert.deepEqual(new DotCloud().getBoundingBox(), { min: [0, 0, 0], max: [0, 0, 0] });
});

test("DotCloud: shift and rotate move the centres; scale scales the radii unless told not to", () => {
  const cloud = new DotCloud([[1, 0, 0], [-1, 0, 0]], { radius: 0.1 });
  cloud.shift([0, 2, 0]);
  assert.deepEqual(cloud.points, [[1, 2, 0], [-1, 2, 0]]);
  cloud.scale(2);
  assert.ok(V.equals(cloud.points[0], [2, 2, 0], 1e-12));
  near(cloud.getRadius(), 0.2);
  cloud.scale(0.5, { scaleRadii: false });
  near(cloud.getRadius(), 0.2);
  assert.ok(V.equals(cloud.points[0], [1, 2, 0], 1e-12));
  cloud.rotate(Math.PI / 2, { aboutPoint: [0, 2, 0] });
  assert.ok(V.equals(cloud.points[0], [0, 3, 0], 1e-9));
  near(cloud.getRadius(), 0.2);
});

test("DotCloud: toGrid lays out rows by columns, centred, scaled to the height", () => {
  const cloud = new DotCloud([], { radius: 0.05 }).toGrid(3, 4, { height: null });
  assert.equal(cloud.getNumPoints(), 12);
  // Neighbours are a diameter times (1 + buffRatio) apart: 0.2 by default.
  near(cloud.points[1][0] - cloud.points[0][0], 0.2);
  near(cloud.points[4][1] - cloud.points[0][1], 0.2);
  assert.ok(cloud.points[0][0] < 0 && cloud.points[0][1] < 0, "dot 0 is bottom-left");
  assert.ok(V.equals(cloud.getCenter(), [0, 0, 0], 1e-12));
  near(cloud.getRadius(), 0.05);

  const scaled = new DotCloud().toGrid(5, 5);
  near(scaled.getHeight(), 6, 1e-9);
  near(scaled.getWidth(), 6, 1e-9);
  assert.ok(scaled.getRadius() > 0.05, "the dots grew with the grid");

  const wide = new DotCloud().toGrid(2, 2, { hBuffRatio: 3, height: null });
  near(wide.points[1][0] - wide.points[0][0], 0.4);
  near(wide.points[2][1] - wide.points[0][1], 0.2);
  const tight = new DotCloud().toGrid(2, 2, { buffRatio: 0, height: null });
  near(tight.points[1][0] - tight.points[0][0], 0.1, 1e-12);
  const layered = new DotCloud().toGrid(2, 2, { nLayers: 3, height: null });
  assert.equal(layered.getNumPoints(), 12);
  near(layered.points[4][2] - layered.points[0][2], 0.2);
});

test("DotCloud: copy is independent, and setPoints stretches per-dot values", () => {
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]]).setRadii([0.1, 0.2]).setColors(["#FF0000", "#0000FF"]);
  const c = cloud.copy();
  assert.ok(c instanceof DotCloud);
  c.setRadii([0.5, 0.5]);
  c.dotColors![0].r = 0;
  c.points[0][0] = 9;
  assert.deepEqual(cloud.getRadii(), [0.1, 0.2]);
  assert.equal(cloud.colorAt(0).toHex().toLowerCase(), "#ff0000");
  assert.equal(cloud.points[0][0], 0);
  cloud.setPoints([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
  cloud.getRadii().forEach((r, i) => near(r, [0.1, 0.15, 0.2][i]));
  assert.equal(cloud.getColors().length, 3);
});

test("DotCloud: .animate moves it, and interpolate blends radii and colours", async () => {
  const scene = new Scene({ fps: 10, frameHandler: async () => {} });
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]], { radius: 0.1 });
  scene.add(cloud);
  await scene.play((cloud as any).animate.shift([0, 1, 0]));
  assert.ok(V.equals(cloud.points[1], [1, 1, 0], 1e-9));
  near(cloud.getRadius(), 0.1);

  const a = new DotCloud([[0, 0, 0]], { radius: 0.1, color: "#000000" });
  const b = new DotCloud([[2, 0, 0]], { radius: 0.3, color: "#FFFFFF" }).setColors(["#FFFFFF", "#FFFFFF"]);
  const m = a.copy().interpolate(a, b, 0.5);
  assert.ok(V.equals(m.points[0], [1, 0, 0], 1e-12));
  near(m.getRadius(), 0.2);
  near(m.colorAt(0).r, 0.5, 0.01);
});

test("DotCloud: the scene content fingerprint sees a radius or colour change; other mobjects' fingerprints are unchanged", () => {
  const scene: any = new Scene({ fps: 10, frameHandler: async () => {} });
  const cloud = new DotCloud([[0, 0, 0], [1, 0, 0]]);
  const base = scene._mobjectFingerprint(cloud);
  cloud.setRadius(0.2);
  const afterRadius = scene._mobjectFingerprint(cloud);
  assert.notEqual(afterRadius, base);
  cloud.setColors(["#FF0000", "#00FF00"]);
  assert.notEqual(scene._mobjectFingerprint(cloud), afterRadius);
  // A mobject without the hook hashes exactly as it did (value pinned from main).
  const circle = new Circle({ radius: 1 });
  assert.equal(scene._mobjectFingerprint(circle), CIRCLE_FINGERPRINT_ON_MAIN);
});
const CIRCLE_FINGERPRINT_ON_MAIN = "Circle:13:37f76e31";

// --- drawing -------------------------------------------------------------------

async function canvasKit() {
  const mod = await import("@napi-rs/canvas").then((m) => m, () => null);
  if (!mod) return null;
  return (camera: any, w = 200, h = 200) => {
    const canvas = mod.createCanvas(w, h);
    const ctx = canvas.getContext("2d");
    const renderer = new CanvasRenderer(ctx, camera, { createCanvas: (cw: number, ch: number) => mod.createCanvas(cw, ch) });
    return { ctx, renderer, pixels: () => ctx.getImageData(0, 0, w, h).data };
  };
}

test("DotCloud on canvas: covers what N Dots cover, apart from rim anti-aliasing", async (t) => {
  const kit = await canvasKit();
  if (!kit) return t.skip("@napi-rs/canvas is not installed");
  const centres = [[-2, -1, 0], [0, 0, 0], [1.5, 2, 0], [2.5, -2.5, 0], [-3, 3, 0]];
  const mk = () => new Camera({ pixelWidth: 200, pixelHeight: 200, frameHeight: 8, frameWidth: 8 });
  const a = kit(mk());
  a.renderer.renderScene([new DotCloud(centres, { radius: 0.4, color: "#FF3355" })]);
  const b = kit(mk());
  b.renderer.renderScene(centres.map((p) => new Dot({ point: p, radius: 0.4, color: "#FF3355" })));
  const pa = a.pixels(), pb = b.pixels();
  // A Dot is Bezier arcs (a hair outside the true circle) and the cloud draws
  // true circles, so the rim pixels differ by some anti-aliasing. Away from
  // the rim the two frames must agree, and the covered area must match.
  let lit = 0, sumCloud = 0, sumDots = 0, wrongInside = 0, wrongOutside = 0;
  for (let i = 0; i < pa.length; i += 4) {
    sumCloud += pa[i]; sumDots += pb[i];
    if (pb[i] === 255) { lit++; if (pa[i] < 200) wrongInside++; }
    if (pb[i] === 0 && pa[i] > 8) wrongOutside++;
    assert.ok(Math.abs(pa[i + 1] * 255 - pa[i] * 0x33) <= 255 * 3, "the cloud's colour is the dots' colour");
  }
  assert.ok(lit > 1000, `the dots were drawn (${lit} fully lit pixels)`);
  assert.equal(wrongInside, 0, "every pixel inside a Dot is inside the cloud's dot");
  assert.equal(wrongOutside, 0, "no pixel outside every Dot is lit by the cloud");
  assert.ok(Math.abs(sumCloud / sumDots - 1) < 0.05, `covered area within 5% (${(sumCloud / sumDots).toFixed(4)})`);
});

test("DotCloud on canvas: per-dot colours and radii, opacity, and zero-size or invisible clouds draw nothing", async (t) => {
  const kit = await canvasKit();
  if (!kit) return t.skip("@napi-rs/canvas is not installed");
  const camera = new Camera({ pixelWidth: 200, pixelHeight: 200, frameHeight: 8, frameWidth: 8, background: "#000000" });
  const k = kit(camera);
  const cloud = new DotCloud([[-2, 0, 0], [2, 0, 0]]).setRadii([0.5, 1]).setColors(["#FF0000", "#0000FF"]);
  k.renderer.renderScene([cloud]);
  const at = (x: number, y: number) => { const [px, py] = camera.toPixel([x, y, 0]); return [...k.ctx.getImageData(Math.round(px), Math.round(py), 1, 1).data]; };
  assert.deepEqual(at(-2, 0), [255, 0, 0, 255]);
  assert.deepEqual(at(2, 0), [0, 0, 255, 255]);
  assert.deepEqual(at(-2 + 0.8, 0).slice(0, 3), [0, 0, 0], "outside the small dot");
  assert.deepEqual(at(2 + 0.8, 0), [0, 0, 255, 255], "inside the large dot");
  // Half opacity: two overlapping dots are darker where they overlap, as two Dots would be.
  const k2 = kit(camera);
  k2.renderer.renderScene([new DotCloud([[-0.5, 0, 0], [0.5, 0, 0]], { radius: 1, color: "#FFFFFF", opacity: 0.5 })]);
  const one = k2.ctx.getImageData(...(camera.toPixel([-1.2, 0, 0]).map(Math.round) as [number, number]), 1, 1).data[0];
  const two = k2.ctx.getImageData(...(camera.toPixel([0, 0, 0]).map(Math.round) as [number, number]), 1, 1).data[0];
  assert.ok(one > 110 && one < 145, `single coverage ${one}`);
  assert.ok(two > one + 40, `overlap ${two} is brighter than single ${one}`);
  // Nothing to draw.
  const k3 = kit(camera);
  k3.renderer.renderScene([]);
  const empty = Buffer.from(k3.pixels());
  for (const m of [new DotCloud([[0, 0, 0]], { opacity: 0 }), new DotCloud([[0, 0, 0]], { radius: 0 }), new DotCloud()]) {
    k3.renderer.renderScene([m]);
    assert.ok(empty.equals(Buffer.from(k3.pixels())));
  }
});

test("DotCloud on canvas: inside a Group, with zIndex order, and through the effects path", async (t) => {
  const kit = await canvasKit();
  if (!kit) return t.skip("@napi-rs/canvas is not installed");
  const camera = new Camera({ pixelWidth: 200, pixelHeight: 200, frameHeight: 8, frameWidth: 8, background: "#000000" });
  const centre = (k: any) => [...k.ctx.getImageData(100, 100, 1, 1).data];
  const k = kit(camera);
  const cover = new Circle({ radius: 1, fillColor: "#00FF00", fillOpacity: 1, strokeWidth: 0 });
  k.renderer.renderScene([new Group(new DotCloud([[0, 0, 0]], { radius: 0.5, color: "#FF0000" })), cover]);
  assert.deepEqual(centre(k), [0, 255, 0, 255], "drawn in scene order: the circle is on top");
  const top = new DotCloud([[0, 0, 0]], { radius: 0.5, color: "#FF0000" });
  top.zIndex = 5;
  k.renderer.renderScene([top, cover]);
  assert.deepEqual(centre(k), [255, 0, 0, 255], "zIndex lifts the cloud");
  // Effects: the padded offscreen must not clip the dot around its centre point.
  const blurred = new DotCloud([[0, 0, 0]], { radius: 1.5, color: "#FF0000" });
  (blurred as any).blur(1);
  const k2 = kit(camera);
  k2.renderer.renderScene([blurred]);
  const [px, py] = camera.toPixel([1.2, 0, 0]);
  const edge = k2.ctx.getImageData(Math.round(px), Math.round(py), 1, 1).data;
  assert.ok(edge[0] > 200, `the dot is whole out to its radius (red ${edge[0]})`);
});

test("DotCloud under a 3D camera: a dot further away is drawn smaller, and the far dot is drawn first", () => {
  const camera = new ThreeDCamera({ pixelWidth: 400, pixelHeight: 400, frameHeight: 8, frameWidth: 8, phi: 0, focalDistance: 10 });
  const cloud = new DotCloud([[1, 0, 4], [-1, 0, -4], [0, 2, 0]], { radius: 0.5 });
  const dots = (cloud as any)._projectDots(camera);
  assert.equal(dots.length, 3);
  // Far to near: z = -4, 0, 4 (the camera looks down the z axis at phi = 0).
  const radii = dots.map((d: any) => d.r);
  assert.ok(radii[0] < radii[1] && radii[1] < radii[2], `radii grow towards the camera: ${radii}`);
  // Weak perspective: scale = focal / (focal - depth).
  const pxPerUnit = 400 / 8;
  near(radii[0], 0.5 * pxPerUnit * (10 / 14), 0.05);
  near(radii[1], 0.5 * pxPerUnit, 0.05);
  near(radii[2], 0.5 * pxPerUnit * (10 / 6), 0.05);
  // Tilting the camera does not change the size of a dot at the same depth,
  // and neither does being off-centre (radii[1] above is the dot at y = 2).
  const tilted = new ThreeDCamera({ pixelWidth: 400, pixelHeight: 400, frameHeight: 8, frameWidth: 8, phi: 1.1, theta: 0.4, gamma: 0.3, focalDistance: 10 });
  const origin = (new DotCloud([[0, 0, 0]], { radius: 0.5 }) as any)._projectDots(tilted);
  near(origin[0].r, 0.5 * pxPerUnit, 0.05);
});

test("DotCloud in a 3D scene render: drawn as an overlay, sized by depth", async (t) => {
  const kit = await canvasKit();
  if (!kit) return t.skip("@napi-rs/canvas is not installed");
  const camera = new ThreeDCamera({ pixelWidth: 200, pixelHeight: 200, frameHeight: 8, frameWidth: 8, phi: 0, focalDistance: 10, background: "#000000" });
  const k = kit(camera);
  const cloud = new DotCloud([[-1, 0, 5], [2, 0, -5]], { radius: 0.5, color: "#FFFFFF" });
  k.renderer.renderScene([cloud]);
  const width = (worldX: number, z: number) => {
    const [, py] = camera.toPixel([worldX, 0, z]);
    const row = k.ctx.getImageData(0, Math.round(py), 200, 1).data;
    const [cx] = camera.toPixel([worldX, 0, z]);
    let n = 0;
    for (let x = 0; x < 200; x++) if (row[x * 4] > 128 && Math.abs(x - cx) < 60) n++;
    return n;
  };
  const nearDot = width(-1, 5), farDot = width(2, -5);
  assert.ok(nearDot > 0 && farDot > 0, `both drawn (${nearDot}, ${farDot})`);
  assert.ok(nearDot > farDot * 2, `the near dot (${nearDot}px) is much wider than the far one (${farDot}px)`);
});

test("DotCloud in SVG: one <g> of circles, fill on the group when shared", () => {
  const camera = new Camera({ pixelWidth: 200, pixelHeight: 200, frameHeight: 8, frameWidth: 8 });
  const svg = new SVGRenderer(camera).renderToString([new DotCloud([[0, 0, 0], [2, 0, 0]], { radius: 0.4, color: "#FF0000", opacity: 0.5 })]);
  const group = /<g fill="#ff0000" fill-opacity="0.5">(.*?)<\/g>/i.exec(svg);
  assert.ok(group, svg);
  assert.equal((group![1].match(/<circle /g) ?? []).length, 2);
  assert.match(group![1], /<circle cx="100" cy="100" r="10"\/>/);
  assert.match(group![1], /<circle cx="150" cy="100" r="10"\/>/);
  const mixed = new SVGRenderer(camera).renderToString([new DotCloud([[0, 0, 0], [2, 0, 0]]).setColors(["#FF0000", "#0000FF"])]);
  assert.match(mixed, /<g><circle [^>]*fill="#ff0000"\/><circle [^>]*fill="#0000ff"\/><\/g>/i);
  assert.ok(!new SVGRenderer(camera).renderToString([new DotCloud()]).includes("<circle"));
});

test("DotCloud: the WebGL buffer collector skips it instead of treating the centres as an outline", () => {
  const buf = collectBuffers([new DotCloud([[0, 0, 0], [1, 0, 0], [0, 1, 0]])]);
  assert.equal(buf.opaque.positions.length, 0);
  assert.equal(buf.lines.positions.length, 0);
});
