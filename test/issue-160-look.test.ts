// Shading, clip planes and the depth test of a mobject (#160).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import {
  Circle, Cube, Rectangle, Scene, Sphere, Square, Surface, Text, ThreeDCamera, Transform,
} from "../src/index.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { collectBuffers } from "../src/renderer/geometry_util.ts";
import { clipPolygon, clipSegment, shaded, solidView } from "../src/renderer/solid_look.ts";
import { Fingerprinter } from "../src/scene/fingerprint.ts";

const W = 320, H = 180;
const near = (a: readonly number[], b: readonly number[], tol: number, what = ""): void => {
  assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= tol), `${what}: ${a} is not ${b}`);
};
const deepCamera = (more = {}): ThreeDCamera => new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -1.2, ...more });
/** The picture, and a look at a point of the scene. */
function draw(mobjects: any[], camera: any = deepCamera()): { at(p: number[]): number[]; data: Buffer; painted(): number } {
  const canvas = createCanvas(W, H), ctx = canvas.getContext("2d");
  new CanvasRenderer(ctx as any, camera, { createCanvas: createCanvas as any }).renderScene(mobjects);
  const data = Buffer.from(ctx.getImageData(0, 0, W, H).data.buffer);
  return {
    data, at: (p) => { const [x, y] = camera.toPixel(p); const i = (Math.floor(y) * W + Math.floor(x)) * 4; return [...data.subarray(i, i + 3)]; },
    painted: () => { let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 30) n++; return n; },
  };
}
const ball = (more = {}): Sphere => new Sphere({ radius: 2, fillColor: "#3060c0", strokeWidth: 0, ...more });

test("setShading: what is left out stays; surfaces start from ManimGL's values", () => {
  const s = new Square();
  assert.equal(s.getShading(), null);
  assert.deepEqual(s.setGloss(0.5).getShading(), [0, 0.5, 0]);
  assert.deepEqual(s.setShading(0.1, undefined, 0.2).getShading(), [0.1, 0.5, 0.2]);
  assert.deepEqual([s.getReflectiveness(), s.getGloss(), s.getShadow()], [0.1, 0.5, 0.2]);
  const b = ball().setShadow(1);
  assert.deepEqual(b.getShading(), [0.3, 0.2, 1]);
  assert.deepEqual(b.submobjects[3].getShading(), [0.3, 0.2, 1]);
  assert.deepEqual((b.copy() as Sphere).getShading(), [0.3, 0.2, 1]);
  assert.throws(() => s.setShading(NaN), /takes numbers/);
  const surface = new Surface((u, v) => [u, v, 0], { resolution: 2 }).setShading(0.4, 0, 0);
  surface.setFunc((u, v) => [u, v, u]);
  assert.deepEqual(surface.submobjects[0].getShading(), [0.4, 0, 0], "faces that are built again");
  assert.equal((new Square().setShading(1).become(new Square()) as Square).getShading(), null);
});

test("the formula is ManimGL's", () => {
  const view = { eye: [0, 0, 10], light: [0, 0, 10], normals: new Map() };
  near(shaded([0.2, 0.4, 0.6], [0, 0, 0], [0, 0, 1], [0.5, 0, 0.5], view), [0.6, 0.7, 0.8], 1e-9, "to the light");
  near(shaded([0.2, 0.4, 0.6], [0, 0, 0], [0, 0, -1], [0.5, 0, 0.5], view), [0.1, 0.2, 0.3], 1e-9, "away from it");
  near(shaded([0, 0, 0], [0, 0, 0], [0, 0, 1], [0, 1, 0], view), [1, 1, 1], 1e-9, "mirrored to the eye");
  near(shaded([0, 0, 0], [0, 0, 0], [1, 0, 0], [0, 1, 0], view), Array(3).fill(Math.exp(-12)), 1e-9, "mirrored away");
});

test("solidView: the eye is where the camera looks from", () => {
  const camera = deepCamera({ frameCenter: [1, 2, 3] }), view = solidView(camera)!;
  near(view.eye, [1 + 20 * Math.sin(1.1) * Math.cos(-1.2), 2 + 20 * Math.sin(1.1) * Math.sin(-1.2), 3 + 20 * Math.cos(1.1)], 1e-6);
  assert.equal(solidView(new Camera()), null);
});

test("a shaded ball: bright to the light, dark behind it, also after it was turned; without a call nothing changes", () => {
  const camera = deepCamera({ lightSource: [-7, -9, 10] });
  const towards = [-7, -9, 10].map((x) => (x * 2) / Math.hypot(7, 9, 10)), away = [1.9, -0.3, -0.5];
  const lit = ball().setShading(0.6, 0, 0.8);
  const picture = draw([lit], camera);
  const light = picture.at(towards), dark = picture.at(away);
  near(light, [0x30, 0x60, 0xc0].map((c) => c + (255 - c) * 0.6), 6, "light");
  assert.ok(dark[2] < 0xc0 * 0.75, `dark: ${dark}`);
  near(draw([lit.copy().rotate(1, { axis: [1, 2, 3] })], camera).at(towards), light, 6, "turned");
  const gloss = draw([ball().setShading(0, 1, 0)], camera);
  assert.notDeepEqual(gloss.data, picture.data);
  assert.deepEqual(draw([ball()], camera).data, draw([ball().setShading(1).become(ball())], camera).data);
  // A face that got another color is shaded in that one.
  const red = ball().setShading(0, 0, 0);
  for (const f of red.submobjects as any[]) f.setFill("#ff0000");
  near(draw([red], camera).at(towards), [255, 0, 0], 2);
});

test("a cube keeps flat sides, an open surface has no seam", () => {
  const camera = deepCamera({ phi: 0.9, theta: -0.8 });
  const cube = draw([new Cube({ sideLength: 2, fillOpacity: 1, fillColor: "#808080" }).setShading(0.5, 0, 0.5)], camera);
  near(cube.at([0.3, 0.3, 1]), cube.at([-0.3, -0.3, 1]), 12, "one side");
  assert.ok(cube.at([0, 0, 1])[0] > cube.at([1, 0, 0])[0] + 30, "the top is brighter than the side away from the light");
  const saddle = new Surface((u, v) => [u, v, 0.1 * (u * u - v * v)], { uRange: [-2, 2], vRange: [-2, 2], resolution: 12, fillColor: "#808080", strokeWidth: 0 }).setShading(0.5, 0, 0.5);
  const s = draw([saddle], deepCamera({ phi: 0.2, theta: -1.5 }));
  for (const p of [[-1, -1, 0], [1, 1, 0], [1, -1, 0], [-1, 1, 0]]) assert.ok(s.at(p)[0] > 128, `${p}: ${s.at(p)}`);
});

test("both renderers get the same colors", () => {
  const view = solidView(deepCamera()), b = ball({ resolution: 8 }).setShading(0.4, 0.3, 0.5);
  const buf = collectBuffers([b], undefined, view);
  assert.equal(buf.opaque.positions.length, 8 * 8 * 4 * 9 + 8 * 8 * 9);
  assert.ok(new Set(buf.opaque.colors.map((c) => c.toFixed(2))).size > 30);
  const lit = collectBuffers([b.setMaterial({ metalness: 1 })], undefined, solidView(deepCamera(), true));
  assert.equal(lit.opaque.positions.length, 0);
  assert.deepEqual(lit.materials.map((m) => [m.alpha, +m.roughness.toFixed(3), m.metalness]), [[1, 0.42, 1]]);
  near(lit.materials[0].colors.slice(0, 3), [0x30 / 255, 0x60 / 255, 0xc0 / 255], 1e-6, "the lights shade it");
  assert.throws(() => b.setMaterial({ roughness: 2 }), /from 0 to 1/);
});

test("cutting: polygons and lines", () => {
  const square = [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]];
  assert.deepEqual(clipPolygon(square, [[1, 0, 0, -1]]), [[1, 0, 0], [2, 0, 0], [2, 2, 0], [1, 2, 0]]);
  assert.deepEqual(clipPolygon(square, [[1, 0, 0, -3]]), []);
  assert.deepEqual(clipSegment([0, 0, 0], [4, 0, 0], [[1, 0, 0, -1], [-1, 0, 0, 3]]), [[1, 0, 0], [3, 0, 0]]);
  assert.equal(clipSegment([0, 0, 0], [4, 0, 0], [[0, 1, 0, -1]]), null);
  const s = new Square();
  assert.throws(() => s.setClipPlane([0, 0, 0], 1), /not zero/);
  assert.throws(() => s.setClipPlane([1, 0, 0], NaN), /a number/);
});

test("clip planes in 2D: shapes, text, the SVG; a box; and back again", () => {
  const camera = () => new Camera({ pixelWidth: W, pixelHeight: H });
  const big = (): any => new Rectangle({ width: 10, height: 6, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 });
  const whole = draw([big()], camera()).painted();
  const half = big().setClipPlane([1, 0, 0], 0), p = draw([half], camera());
  assert.ok(Math.abs(p.painted() / whole - 0.5) < 0.02);
  near(p.at([1, 0, 0]), [255, 255, 255], 0); near(p.at([-1, 0, 0]), [0, 0, 0], 0);
  const box = new Square({ sideLength: 2 }).shift([2, 1, 0]), inBox = draw([big().clipToBox(box)], camera());
  for (const [q, v] of [[[2, 1, 0], 255], [[1.2, 0.2, 0], 255], [[0.8, 1, 0], 0], [[2, 2.2, 0], 0]] as Array<[number[], number]>) near(inBox.at(q), [v, v, v], 0, String(q));
  assert.equal(draw([big().setClipPlane([1, 0, 0], -50)], camera()).painted(), 0);
  assert.equal(draw([half.deactivateClipPlane()], camera()).painted(), whole);
  const text = (): any => new Text("MMMMMM", { fontSize: 1, color: "#ffffff" });
  assert.ok(draw([text().setClipPlane([1, 0, 0], 0)], camera()).painted() < 0.7 * draw([text()], camera()).painted());
  const svg = new SVGRenderer(camera()).renderToString([big().setClipPlane([1, 0, 0], 0)]);
  assert.match(svg, /<clipPath id="(clip\d+)"[^>]*><polygon points="160,[^"]+"\/><\/clipPath>.*clip-path="url\(#\1\)"/s);
  assert.doesNotMatch(new SVGRenderer(camera()).renderToString([big()]), /clip/);
  // The state of the canvas is given back.
  const two = draw([big().setClipPlane([1, 0, 0], -50), new Square({ fillColor: "#00ff00", fillOpacity: 1 }).shift([-3, 0, 0])], camera());
  near(two.at([-3, 0, 0]), [0, 255, 0], 0);
});

test("clip planes in 3D cut in the middle of a face, and follow nothing", () => {
  const cut = ball({ resolution: 6 }).setClipPlane([0, 0, 1], -0.5);
  const p = draw([cut]);
  const whole = draw([ball({ resolution: 6 })]).painted();
  assert.ok(whole > 1.4 * p.painted() && p.painted() > 500, `${p.painted()} of ${whole} pixels`);
  for (const buf of [collectBuffers([cut], undefined, solidView(deepCamera()))]) {
    const z = buf.opaque.positions.filter((_, i) => i % 3 === 2);
    assert.ok(Math.min(...z) > 0.5 - 1e-9 && Math.min(...z) < 0.5 + 1e-6);
  }
  assert.equal(draw([cut.copy().shift([0, 0, -3])]).painted(), 0, "the plane stays where it is");
  // In one piece: text in the scene, and a title with its own edge.
  assert.equal(draw([(new Text("HI", { fontSize: 1 }) as any).setClipPlane([0, 0, 1], -1)]).painted(), 0);
  const title = (): any => new Rectangle({ width: 6, height: 1, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 }).fixInFrame();
  assert.ok(Math.abs(draw([title().setClipPlane([1, 0, 0], 0)]).painted() / draw([title()]).painted() - 0.5) < 0.03);
  const svg = (m: any): string => new SVGRenderer(deepCamera()).renderToString([m]);
  assert.match(svg(title().setClipPlane([1, 0, 0], 0)), /<polygon points="160,/);
  assert.ok(!svg(title().setClipPlane([1, 0, 0], -500)).includes("<path"), "nothing is left");
  const after = draw([title().setClipPlane([1, 0, 0], -500), title().shift([0, 2, 0])]);
  assert.equal(after.painted(), draw([title().shift([0, 2, 0])]).painted(), "one that is cut away does not cut the next");
});

test("deactivateDepthTest: over what is in front of it, each pixel once", () => {
  const camera = () => deepCamera({ phi: 0, theta: -Math.PI / 2 });
  const wall = new Square({ sideLength: 4, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 }).shift([0, 0, 1]);
  const behind = (): any => new Circle({ radius: 1, fillColor: "#ff0000", fillOpacity: 0.5, strokeWidth: 0 });
  near(draw([behind(), wall], camera()).at([0, 0, 0]), [255, 255, 255], 0);
  const p = draw([behind().deactivateDepthTest(), wall], camera());
  for (const q of [[0, 0, 0], [0.4, 0.3, 0], [-0.5, 0.2, 0]]) near(p.at(q), [255, 128, 128], 1, String(q));
  near(draw([behind().deactivateDepthTest().applyDepthTest(), wall], camera()).at([0, 0, 0]), [255, 255, 255], 0);
  const thick = new Square({ sideLength: 2, strokeColor: "#ff0000", strokeWidth: 20, strokeOpacity: 0.5 }).deactivateDepthTest();
  near(draw([thick, wall], camera()).at([1, 0, 0]), [255, 128, 128], 1, "stroke");
});

test("they move in an animation, and the cache sees them", async () => {
  const scene = new Scene({ fps: 10, camera: new Camera() });
  const s = new Square().setShading(0, 0, 0).setClipPlane([1, 0, 0], 0), seen: any[] = [];
  s.addUpdater(() => { seen.push([s.getReflectiveness(), (s as any)._clipPlanes[0][3]]); });
  await scene.play((s as any).animate.setShading(1, 0, 0), { runTime: 1, rateFunc: (t: number) => t });
  assert.deepEqual(s.getShading(), [1, 0, 0]);
  const a = new Square().setClipPlane([1, 0, 0], 0), b = new Square().setClipPlane([1, 0, 0], 4).setShading(1, 1, 1), m = a.copy();
  m.interpolate(a, b, 0.25);
  assert.deepEqual([(m as any)._clipPlanes[0], m.getShading()], [[1, 0, 0, 1], null]);
  m.interpolate(a, b, 1);
  assert.deepEqual([(m as any)._clipPlanes[0], m.getShading()], [[1, 0, 0, 4], [1, 1, 1]]);
  await scene.play(new Transform(a, b));
  assert.deepEqual(a.getShading(), [1, 1, 1]);
  const prints = [new Square(), new Square().setShading(1), new Square().setClipPlane([1, 0, 0], 1), new Square().deactivateDepthTest()].map((x) => new Fingerprinter().mobject(x));
  assert.equal(new Set(prints).size, 4);
});
