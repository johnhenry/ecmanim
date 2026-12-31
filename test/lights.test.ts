// Light mobjects (#180, step 1) on a recording mock of Three.js (no GPU).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AmbientLight, SunLight, PointLight, SpotLight, Circle, Camera, CanvasRenderer, Group, Scene, mobjectsToSVG,
} from "../src/index.ts";
import { ThreeRenderer } from "../src/renderer/ThreeRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";

const V3 = () => ({ set(x: number, y: number, z: number) { Object.assign(this, { x, y, z }); return this; } }) as any;
const at = (v: any) => [v.x, v.y, v.z];
function mockTHREE(): any {
  const cam = (extra: any) => ({ position: V3(), up: V3(), lookAt() {}, updateProjectionMatrix() {}, ...extra });
  const light = (kind: string, params: string[], target = false) => class {
    [k: string]: any;
    constructor(color: any, ...args: any[]) {
      this.kind = kind; this.color = color; this.visible = true; this.position = V3();
      params.forEach((p, i) => { this[p] = args[i]; });
      if (target) this.target = { isTarget: true, position: V3() };
    }
  };
  const node = () => class { children: any[] = []; add(o: any) { this.children.push(o); } clear() { this.children = []; } };
  const bag = () => class { constructor(o: any) { Object.assign(this, o); } dispose() {} };
  return {
    ColorManagement: { enabled: true }, DoubleSide: 2,
    Color: class { args: any[]; constructor(...a: any[]) { this.args = a; } },
    WebGLRenderer: class { setPixelRatio() {} setSize() {} render() {} dispose() {} },
    Scene: node(), Group: node(),
    PerspectiveCamera: class { constructor() { Object.assign(this, cam({ isPerspectiveCamera: true })); } },
    OrthographicCamera: class { constructor() { Object.assign(this, cam({ isOrthographicCamera: true })); } },
    BufferGeometry: class { setAttribute() {} computeVertexNormals() {} dispose() {} },
    Float32BufferAttribute: class {},
    MeshBasicMaterial: bag(), MeshStandardMaterial: bag(), LineBasicMaterial: bag(),
    Mesh: class { isMesh = true; }, LineSegments: class { isLine = true; },
    AmbientLight: light("ambient", ["intensity"]),
    DirectionalLight: light("directional", ["intensity"], true),
    PointLight: light("point", ["intensity", "distance", "decay"]),
    SpotLight: light("spot", ["intensity", "distance", "angle", "penumbra", "decay"], true),
  };
}
const renderer = (lit?: boolean) => new ThreeRenderer(mockTHREE(), { camera: new ThreeDCamera({ pixelWidth: 64, pixelHeight: 36 }), canvas: {}, lit } as any) as any;
/** The lights that would light the frame: visible, anywhere in the three scene. */
function active(r: any): any[] {
  const out: any[] = [];
  const walk = (o: any) => { if (o.kind && o.visible) out.push(o); (o.children ?? []).forEach(walk); };
  walk(r.scene);
  return out;
}
async function warningsOf(fn: () => any): Promise<string[]> {
  const orig = console.warn, seen: string[] = [];
  console.warn = (...a: any[]) => { seen.push(String(a[0])); };
  try { await fn(); } finally { console.warn = orig; }
  return seen;
}
const near = (a: number[], b: number[]) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${a} vs ${b}`));

test("lit scene without light mobjects keeps exactly the default pair", () => {
  const r = renderer(true);
  r.render([new Circle({ radius: 1, fillOpacity: 1 })]);
  const l = active(r);
  assert.deepEqual(l.map((x) => [x.kind, x.intensity]), [["directional", 0.74 * Math.PI], ["ambient", 0.26 * Math.PI]]);
  assert.equal(r.scene.children.filter((c: any) => c.kind).length, 2);
  assert.equal(r._lightGroup, null, "nothing extra is added to the scene");
});

test("light mobjects replace the default pair, also inside a group; it returns when they leave", async () => {
  const r = renderer(true);
  const point = new PointLight({ position: [1, 2, 3], color: "#FF0000", intensity: 4, distance: 9, decay: 1 });
  const spot = new SpotLight({ position: [0, 0, 5], lookAt: [1, 0, 0], angle: 0.4, penumbra: 0.5 });
  const warnings = await warningsOf(() => r.render([new AmbientLight({ intensity: 0.1 }), new Group(point, spot), new Circle({ fillOpacity: 1 })]));
  assert.deepEqual(warnings, []);
  const l = active(r);
  assert.deepEqual(l.map((x) => x.kind), ["ambient", "point", "spot"]);
  assert.equal(l[0].intensity, 0.1);
  assert.deepEqual([l[1].intensity, l[1].distance, l[1].decay], [4, 9, 1]);
  assert.deepEqual(l[1].color.args, [1, 0, 0]);
  assert.deepEqual(at(l[1].position), [1, 2, 3]);
  assert.deepEqual([l[2].angle, l[2].penumbra, l[2].decay], [0.4, 0.5, 2]);
  assert.deepEqual(at(l[2].target.position), [1, 0, 0]);
  assert.ok(r._lightGroup.children.includes(l[2].target), "the target is in the scene graph");

  r.render([point]);
  assert.deepEqual(active(r).map((x) => x.kind), ["point"], "rebuilt, not accumulated");
  r.render([]);
  assert.deepEqual(active(r).map((x) => x.kind), ["directional", "ambient"]);
});

test("without lit: no lights are added and each light warns once", async () => {
  const r = renderer();
  const sun = new SunLight();
  const warnings = await warningsOf(() => { r.render([sun]); r.render([sun]); r.render([new Circle()]); });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ThreeRenderer.*SunLight.*lit: true/);
  assert.deepEqual(active(r), []);
});

test("CanvasRenderer (2D and 3D) warns once per light and draws the same pixels as without it", async (t) => {
  let canvasMod: any;
  try { canvasMod = await import("@napi-rs/canvas"); } catch { return t.skip("@napi-rs/canvas not installed"); }
  for (const make of [() => new Camera({ pixelWidth: 64, pixelHeight: 36 }), () => new ThreeDCamera({ pixelWidth: 64, pixelHeight: 36 })]) {
    const shot = (mobs: any[], times = 1) => {
      const ctx = canvasMod.createCanvas(64, 36).getContext("2d");
      const r = new CanvasRenderer(ctx, make());
      for (let i = 0; i < times; i++) r.renderScene(mobs);
      return Buffer.from(ctx.getImageData(0, 0, 64, 36).data);
    };
    const c = new Circle({ radius: 1, fillColor: "#58C4DD", fillOpacity: 1 });
    const plain = shot([c]);
    let withLight!: Buffer;
    const warnings = await warningsOf(() => { withLight = shot([new PointLight(), c], 2); });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /CanvasRenderer: PointLight has no effect/);
    assert.ok(plain.equals(withLight));
  }
});

test("SVGRenderer writes nothing for a light", () => {
  const opts: any = { camera: new Camera({ pixelWidth: 64, pixelHeight: 36 }) };
  assert.equal(mobjectsToSVG([new SunLight()], opts), mobjectsToSVG([], opts));
});

test("a light moves, copies and animates like a mobject", async () => {
  const spot = new SpotLight({ position: [1, 0, 0], lookAt: [0, 0, 0] });
  const saved = spot.copy();
  spot.shift([0, 2, 0]);
  near(spot.getPosition(), [1, 2, 0]);
  near(spot.lookAt, [0, 2, 0]);
  near(saved.getPosition(), [1, 0, 0]);
  spot.moveTo([5, 5, 5]);
  near(spot.getCenter(), [5, 5, 5]);

  const scene = new Scene({ fps: 4 });
  const lamp = new PointLight({ position: [0, 0, 1], intensity: 1 });
  scene.add(lamp);
  const mid: number[] = [];
  scene.frameHandler = async () => { mid.push(lamp.intensity); };
  await scene.play((lamp as any).animate.setIntensity(3).shift([2, 0, 0]), { runTime: 1 });
  assert.equal(lamp.intensity, 3);
  near(lamp.getPosition(), [2, 0, 1]);
  assert.ok(mid.some((v) => v > 1 && v < 3), `intensity is animated: ${mid}`);
});

test("SunLight direction and argument checks", () => {
  near(new SunLight({ direction: [0, 0, -2] }).getPosition(), [0, 0, 10]);
  assert.throws(() => new SunLight({ direction: [0, 0, 0] }), /zero vector/);
  assert.throws(() => new SunLight({ direction: [0, 0, 1], position: [0, 0, 1] }), /not both/);
  assert.throws(() => new PointLight({ intensity: -1 }), /intensity must be a finite number >= 0/);
  assert.throws(() => new PointLight({ position: [NaN, 0, 0] }), /position must be a point/);
  assert.throws(() => new SpotLight({ angle: 2 }), /at most PI \/ 2/);
});
