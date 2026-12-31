// #160 slice 1: the Three/WebGL renderer honours fixed-in-frame and
// fixed-orientation under a 3D camera, as CanvasRenderer.renderScene3D does.
// ThreeDCamera.toPixel is the projection the Three camera reproduces, so a
// placed vertex is checked by projecting it back with toPixel.
import { test } from "node:test";
import assert from "node:assert/strict";

import { ThreeRenderer } from "../src/renderer/ThreeRenderer.ts";
import { collectBuffers } from "../src/renderer/geometry_util.ts";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { Square, Circle, Line } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Sphere } from "../src/mobject/surface.ts";
import * as V from "../src/core/math/vector.ts";
import { fixWith } from "../src/renderer/fixed_with.ts";

function mockTHREE(): any {
  const V3 = () => ({ set(this: any, x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } });
  const cam = (extra: object) => ({ position: V3(), up: V3(), lookAt() {}, updateProjectionMatrix() {}, ...extra });
  return {
    ColorManagement: { enabled: true },
    DoubleSide: 2,
    Color: class { c: unknown; constructor(c: unknown) { this.c = c; } },
    WebGLRenderer: class { setPixelRatio() {} setSize() {} render() {} dispose() {} },
    Scene: class { children: unknown[] = []; add(o: unknown) { this.children.push(o); } },
    Group: class { children: unknown[] = []; add(o: unknown) { this.children.push(o); } clear() { this.children = []; } },
    PerspectiveCamera: class { constructor(fov: number, aspect: number) { Object.assign(this, cam({ isPerspectiveCamera: true, fov, aspect })); } },
    OrthographicCamera: class { constructor() { Object.assign(this, cam({ isOrthographicCamera: true })); } },
    BufferGeometry: class { attrs: Record<string, any> = {}; setAttribute(k: string, v: unknown) { this.attrs[k] = v; } dispose() {} },
    Float32BufferAttribute: class { array: number[]; constructor(arr: number[]) { this.array = arr; } },
    MeshBasicMaterial: class { constructor(o: object) { Object.assign(this, o); } dispose() {} },
    LineBasicMaterial: class { constructor(o: object) { Object.assign(this, o); } dispose() {} },
    Mesh: class { isMesh = true; renderOrder = 0; geometry: any; material: any; constructor(g: any, m: any) { this.geometry = g; this.material = m; } },
    LineSegments: class { isLine = true; renderOrder = 0; geometry: any; material: any; constructor(g: any, m: any) { this.geometry = g; this.material = m; } },
  };
}

const W = 640, H = 360;
const mkCamera = (extra: Record<string, unknown> = {}) => new ThreeDCamera({
  pixelWidth: W, pixelHeight: H, phi: 65 * V.DEGREES, theta: -40 * V.DEGREES, gamma: 12 * V.DEGREES, zoom: 1.5, ...extra,
});
const mkRenderer = (camera: any) => new ThreeRenderer(mockTHREE(), { camera, canvas: {} });
const flat = (camera: any, p: number[]): [number, number] => [
  ((p[0] - camera.frameCenter[0]) / camera.frameWidth + 0.5) * W,
  (0.5 - (p[1] - camera.frameCenter[1]) / camera.frameHeight) * H,
];
const triples = (arr: number[]): number[][] => {
  const out: number[][] = [];
  for (let i = 0; i < arr.length; i += 3) out.push([arr[i], arr[i + 1], arr[i + 2]]);
  return out;
};
const positions = (obj: any): number[] => Array.from(obj.geometry.attrs.position.array as number[]);
const fixedOf = (r: any) => r.group.children.filter((c: any) => c.renderOrder >= 100000);
const sceneOf = (r: any) => r.group.children.filter((c: any) => !(c.renderOrder >= 100000));
const hud = () => new Square({ sideLength: 1, fillColor: "#ff0000", fillOpacity: 1, strokeWidth: 0 }).shift([-4, 2.5, 0]);

test("fixed-in-frame: vertices land where the flat frame mapping puts them, whatever the camera does", () => {
  for (const extra of [{}, { phi: 20 * V.DEGREES, theta: 100 * V.DEGREES, gamma: 0, zoom: 1 }, { frameCenter: [1, -2, 0.5] }]) {
    const camera = mkCamera(extra);
    const r = mkRenderer(camera);
    const square = hud().fixInFrame();
    r.render([square]);
    const fixed = fixedOf(r);
    assert.equal(fixed.length, 1, "one fixed fill mesh");
    assert.equal(sceneOf(r).length, 0, "and it is not also drawn as scene geometry");
    // The mesh holds the flattened loop of the square; compare with the same
    // buffers built from the square's own (frame) coordinates.
    const expected = triples(collectBuffers([square]).opaque.positions);
    const got = triples(positions(fixed[0]));
    assert.equal(got.length, expected.length);
    got.forEach((world, i) => {
      const [px, py] = camera.toPixel(world);
      const [ex, ey] = flat(camera, expected[i]);
      assert.ok(Math.abs(px - ex) < 1e-6 && Math.abs(py - ey) < 1e-6, `vertex ${i}: (${px}, ${py}) vs (${ex}, ${ey})`);
    });
  }
});

test("fixed-in-frame: the screen position does not move while the camera orbits", () => {
  const square = hud().fixInFrame();
  const shots = [0, 45, 170].map((deg) => {
    const camera = mkCamera({ theta: deg * V.DEGREES });
    const r = mkRenderer(camera);
    r.render([square]);
    return triples(positions(fixedOf(r)[0])).map((p) => camera.toPixel(p));
  });
  for (const shot of shots.slice(1)) {
    shot.forEach(([x, y], i) => assert.ok(Math.abs(x - shots[0][i][0]) < 1e-6 && Math.abs(y - shots[0][i][1]) < 1e-6));
  }
});

test("fixed mobjects are drawn last, on top, without depth testing, in tree order", () => {
  const r = mkRenderer(mkCamera());
  const sphere = new Sphere({ radius: 1, resolution: [6, 12], strokeWidth: 0 });
  const panel = new Square({ sideLength: 2, fillColor: "#000000", fillOpacity: 0.5, strokeWidth: 0 }).fixInFrame();
  const mark = new Circle({ radius: 0.3, fillColor: "#ffffff", fillOpacity: 1, strokeColor: "#00ff00", strokeWidth: 2 }).fixInFrame();
  r.render([panel, sphere, mark]);
  const fixed = fixedOf(r);
  // panel (translucent fill), then the mark's fill, then the mark's stroke.
  assert.equal(fixed.length, 3);
  assert.ok(fixed[0].isMesh && fixed[0].material.opacity === 0.5);
  assert.ok(fixed[1].isMesh && fixed[1].material.opacity === 1);
  assert.ok(fixed[2].isLine);
  assert.ok(fixed[0].renderOrder < fixed[1].renderOrder && fixed[1].renderOrder < fixed[2].renderOrder);
  for (const obj of fixed) {
    assert.equal(obj.material.depthTest, false);
    assert.equal(obj.material.depthWrite, false);
    assert.equal(obj.material.transparent, true, "in the transparent pass, after all scene geometry");
  }
  // The sphere is drawn exactly as it is without the fixed mobjects.
  const alone = mkRenderer(mkCamera());
  alone.render([sphere]);
  assert.deepEqual(sceneOf(r).map(positions), alone.group.children.map(positions));
  for (const obj of sceneOf(r)) assert.equal(obj.renderOrder, 0);
});

test("fixed-orientation: drawn flat around the spot its centre projects to", () => {
  const camera = mkCamera();
  const r = mkRenderer(camera);
  const label = new Square({ sideLength: 0.6, fillColor: "#00ff00", fillOpacity: 1, strokeWidth: 0 }).shift([2, 1, 1.5]);
  new ThreeDScene().addFixedOrientationMobjects(label);
  r.render([label]);
  const fixed = fixedOf(r);
  assert.equal(fixed.length, 1);
  const c = label.getCenter();
  const [cx, cy] = camera.toPixel(c);
  const [fx, fy] = flat(camera, c);
  const expected = triples(collectBuffers([label]).opaque.positions);
  triples(positions(fixed[0])).forEach((world, i) => {
    const [px, py] = camera.toPixel(world);
    const [ex, ey] = flat(camera, expected[i]);
    assert.ok(Math.abs(px - (ex - fx + cx)) < 1e-6 && Math.abs(py - (ey - fy + cy)) < 1e-6, `vertex ${i}`);
  });
});

test("fixed-orientation: a group is placed as one, by its own centre (#482)", () => {
  const camera = mkCamera();
  const part = (x: number, y: number) => new Square({ sideLength: 0.5, fillColor: "#00ff00", fillOpacity: 1, strokeWidth: 0 }).shift([x, y, 1.5]);
  for (const flag of [(g: any) => { new ThreeDScene().addFixedOrientationMobjects(g); }, (g: any) => { g.fixOrientation(); }]) {
    const label = new VGroup(part(1, 1), new VGroup(part(2.5, 1.8)));
    flag(label);
    const r = mkRenderer(camera);
    r.render([label]);
    const c = label.getCenter(), [cx, cy] = camera.toPixel(c), [fx, fy] = flat(camera, c);
    const expected = triples(collectBuffers([label]).opaque.positions);
    const got = triples(fixedOf(r).flatMap(positions));
    assert.equal(got.length, expected.length);
    got.forEach((world, i) => {
      const [px, py] = camera.toPixel(world), [ex, ey] = flat(camera, expected[i]);
      assert.ok(Math.abs(px - (ex - fx + cx)) < 1e-6 && Math.abs(py - (ey - fy + cy)) < 1e-6, `vertex ${i}`);
    });
  }
});

test("a highlight about a part of a fixed label is placed by the centre of the label (#496)", () => {
  const camera = mkCamera(), r = mkRenderer(camera);
  const part = () => new Square({ sideLength: 0.5, fillColor: "#00ff00", fillOpacity: 1, strokeWidth: 0 });
  const glyph = part().shift([2.5, 1.8, 1.5]), label = new VGroup(part().shift([1, 1, 1.5]), glyph);
  new ThreeDScene().addFixedOrientationMobjects(label);
  const rect: any = part().shift([2.5, 1.8, 1.5]);
  r.render([label, rect]);
  assert.equal(sceneOf(r).length, 1, "a mobject that is about nothing is in the scene");
  fixWith(rect, glyph);
  r.render([label, rect]);
  assert.equal(sceneOf(r).length, 0);
  // The rectangle is as large as the glyph, so it lies on it.
  const all = triples(fixedOf(r).flatMap(positions)), n = all.length / 3; // the two glyphs, then the rectangle
  const last = all.slice(2 * n), before = all.slice(n, 2 * n);
  assert.ok(n >= 3);
  last.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - before[i][k]) < 1e-9)));
});

test("the flag is inherited by submobjects, and a line stays a line", () => {
  const r = mkRenderer(mkCamera());
  const a = new Square({ fillOpacity: 1, strokeWidth: 0 });
  const b = new Line([-1, 0, 0], [1, 0, 0]);
  const group = new VGroup(a, b);
  (group as any)._fixedInFrame = true; // on the parent only
  r.render([group]);
  assert.equal(sceneOf(r).length, 0);
  const fixed = fixedOf(r);
  assert.equal(fixed.length, 2);
  assert.ok(fixed[0].isMesh && fixed[1].isLine);
  group.unfixFromFrame();
  r.render([group]);
  assert.equal(fixedOf(r).length, 0, "unfixFromFrame() puts it back in the scene");
  assert.equal(sceneOf(r).length, 2);
});

test("nothing fixed: the scene is built exactly as collectBuffers gives it", () => {
  const r = mkRenderer(mkCamera());
  const sphere = new Sphere({ radius: 1, resolution: [6, 12], strokeWidth: 0 });
  r.render([sphere]);
  assert.equal(r.group.children.length, 1);
  assert.deepEqual(positions(r.group.children[0]), collectBuffers([sphere]).opaque.positions);
  assert.equal(r.group.children[0].renderOrder, 0);
  assert.notEqual(r.group.children[0].material.depthTest, false);
});

test("a 2D camera ignores the flags, as the Canvas renderer does", () => {
  const r = mkRenderer(new Camera({ pixelWidth: W, pixelHeight: H }));
  const square = hud().fixInFrame();
  r.render([square]);
  assert.equal(fixedOf(r).length, 0);
  assert.deepEqual(positions(r.group.children[0]), collectBuffers([square]).opaque.positions);
});

test("collectBuffers(mobjects, skip) leaves out the skipped mobject but not its children", () => {
  const child = new Square({ fillOpacity: 1, strokeWidth: 0 });
  const parent = new Circle({ fillOpacity: 1, strokeWidth: 0 });
  parent.add(child);
  const all = collectBuffers([parent]).opaque.positions;
  const onlyChild = collectBuffers([parent], new Set([parent])).opaque.positions;
  assert.deepEqual(onlyChild, collectBuffers([child]).opaque.positions);
  assert.ok(all.length > onlyChild.length);
  assert.deepEqual(collectBuffers([parent], new Set()).opaque.positions, all);
});
