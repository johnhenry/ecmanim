// #162: clouds of different sizes in a Transform, CE's PMobject family, and what the WebGL renderer is given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DotCloud, Group, Mobject1D, PGroup, PMobject, PointCloudDot, Scene, TrueDot, Transform } from "../src/index.ts";
import { dotMesh } from "../src/renderer/dot_shader.ts";

const near = (a: number[], b: number[], what = ""): void => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9), `${what} ${a} ~ ${b}`);
const line = (n: number, y: number, config = {}): DotCloud => new DotCloud(Array.from({ length: n }, (_, i) => [i, y, 0]), config);

test("Transform: each dot of the smaller cloud stands for several, and at the ends there are only its own", async () => {
  for (const [from, to] of [[2, 6], [6, 2], [1, 5]]) for (const config of [{}, { pathArc: Math.PI / 2 }]) {
    const a = line(from, 0, { color: "#ff0000" }), b = line(to, 2, { colors: ["#0000ff", "#00ff00"], radius: 0.1 });
    const t = new Transform(a, b, config);
    t.begin();
    t.interpolate(0);
    near(a.points.flat(), line(from, 0).points.flat(), "start");
    t.interpolate(0.5);
    assert.equal(a.points.length, Math.max(from, to));
    if (!("pathArc" in config)) assert.ok(a.points.every((p) => Math.abs(p[1] - 1) < 1e-9));
    assert.ok(Math.abs(a.radiusAt(0) - 0.075) < 1e-9);
    t.interpolate(1);
    near(a.points.flat(), b.points.flat(), "end");
    assert.deepEqual(a.getColors().map((c) => c.toHex()), b.getColors().map((c) => c.toHex()));
    t.interpolate(0);
    near(a.points.flat(), line(from, 0).points.flat(), "start again");
  }
});

test("a cloud in a group, and an empty one", async () => {
  const scene = new Scene({ fps: 5 }), a = new Group(line(3, 0)), b = new Group(line(7, 1));
  await scene.play(new Transform(a, b));
  near(a.submobjects[0].points.flat(), line(7, 1).points.flat());
  const empty = new DotCloud(), t = new Transform(empty, line(3, 0));
  t.begin();
  t.interpolate(0.5);
  assert.equal(empty.points.length, 3);
  t.interpolate(1);
  near(empty.points.flat(), line(3, 0).points.flat());
});

test("PMobject: points with colors", () => {
  const m = new PMobject({ strokeWidth: 6 });
  m.addPoints([[2, 0], [0, 0], [1, 0]]).addPoints([[3, 0, 0]], { color: "#ff0000", alpha: 0.5 });
  assert.deepEqual(m.getColors().map((c) => c.toHex()), ["#ffffff", "#ffffff", "#ffffff", "#ff0000"]);
  assert.equal(m.colorAt(3).a, 0.5);
  assert.throws(() => m.addPoints([[0, 0, 0]], { colors: [] }), /1 points, but 0 colors/);
  m.sortPoints();
  assert.deepEqual(m.points.map((p) => p[0]), [0, 1, 2, 3]);
  m.filterOut((p) => p[0] === 1);
  assert.deepEqual(m.points.map((p) => p[0]), [0, 2, 3]);
  m.setColorByGradient("#000000", "#ffffff");
  assert.deepEqual(m.getColors().map((c) => c.r), [0, 0.5, 1]);
  m.setColorsByRadialGradient([0, 0, 0], 4, "#ffffff", "#000000");
  assert.deepEqual(m.getColors().map((c) => c.r), [1, 0.5, 0.25]);
  m.fadeTo("#ffffff", 1);
  assert.ok(m.getColors().every((c) => c.toHex() === "#ffffff"));
  assert.deepEqual(m.pointFromProportion(0.5), [2, 0, 0]);
  assert.deepEqual(new PMobject().pointwiseBecomePartial(m, 0.4, 1).points.map((p) => p[0]), [2, 3]);
});

test("the width of the points does not scale, and is copied and blended", () => {
  const m = new PointCloudDot({ strokeWidth: 4 }), r = m.getRadius();
  m.scale(3);
  assert.deepEqual([m.getRadius(), m.getStrokeWidth()], [r, 4]);
  new Group(m).scale(0.5);
  assert.equal(m.getRadius(), r);
  assert.equal(m.copy().getStrokeWidth(), 4);
  const to = m.copy().setStrokeWidth(8), live = m.copy();
  live.interpolate(m, to, 0.5);
  assert.equal(live.getStrokeWidth(), 6);
  assert.ok(Math.abs(live.getRadius() - 1.5 * r) < 1e-12);
});

test("PointCloudDot has the points of CE, Mobject1D.addLine and PGroup", () => {
  // numpy: [int(2*pi*(r+eps)/eps) for r in arange(eps, 2, eps)], eps = 0.1
  const counts = Array.from({ length: 19 }, (_, k) => Math.floor(2 * Math.PI * (k + 2)));
  for (const density of [-1, 0, Infinity, NaN]) for (const Cloud of [PointCloudDot, Mobject1D]) assert.throws(() => new Cloud({ density }), /density must be a number above 0/);
  assert.throws(() => new PointCloudDot({ radius: Infinity }), /radius must be a number/);
  const dot = new PointCloudDot({ center: [1, 2, 0] });
  assert.equal(dot.points.length, counts.reduce((a, b) => a + b, 0));
  assert.equal(dot.colorAt(0).toHex(), "#ffff00");
  near(dot.points[0], [1.1, 2, 0]);
  assert.deepEqual(new PointCloudDot({ density: 20, radius: 1 }).thinOut(4).points.length, Math.ceil(new PointCloudDot({ density: 20, radius: 1 }).points.length / 4));
  const l = new Mobject1D({ density: 2 }).addLine([0, 0, 0], [2, 0, 0], "#ff0000").addLine([5, 5, 0], [5, 5, 0]);
  assert.deepEqual(l.points, [[0, 0, 0], [0.5, 0, 0], [1, 0, 0], [1.5, 0, 0], [5, 5, 0]]);
  const g = new PGroup(new PointCloudDot({ radius: 0.5 }), new PointCloudDot({ radius: 0.5, color: "#ff0000" }));
  const total = g.submobjects.reduce((n, m) => n + m.points.length, 0);
  g.ingestSubmobjects();
  assert.deepEqual([g.points.length, g.submobjects.length, g.colorAt(total - 1).toHex()], [total, 0, "#ff0000"]);
  assert.throws(() => new PGroup(new DotCloud() as any), /PGroup: every member must be a PMobject, got DotCloud/);
});

test("the WebGL mesh has one instance for each dot that can be seen, the far ones first", () => {
  class Plain { [k: string]: any; constructor(...args: any[]) { this.args = args; } }
  const THREE = {
    InstancedBufferGeometry: class { attrs: any = {}; instanceCount = 0; setAttribute(k: string, v: any): void { this.attrs[k] = v.args[0]; } },
    InstancedBufferAttribute: Plain, Float32BufferAttribute: Plain, Vector3: Plain,
    ShaderMaterial: class { constructor(o: any) { Object.assign(this, o); } },
    Mesh: class { geometry: any; material: any; constructor(g: any, m: any) { this.geometry = g; this.material = m; } },
  };
  const cloud = new DotCloud([[0, 0, 3], [1, 0, 1], [2, 0, 2]], { radii: [0.1, 0.2, 0], colors: ["#ff0000", "#00ff00", "#0000ff"], opacity: 0.5 } as any);
  const mesh = dotMesh(THREE, cloud, { depth: (p) => p[2] });
  assert.equal(mesh.geometry.instanceCount, 2);
  assert.deepEqual([...mesh.geometry.attrs.dotCenter], [1, 0, 1, 0, 0, 3]);
  assert.deepEqual([...mesh.geometry.attrs.dotColor], [0, 1, 0, 0.5, 1, 0, 0, 0.5]);
  assert.equal(mesh.frustumCulled, false);
  assert.equal(dotMesh(THREE, new DotCloud()), null);
  assert.equal(dotMesh(THREE, new TrueDot().make3d()).material.uniforms.uShaded.value, true);
});
