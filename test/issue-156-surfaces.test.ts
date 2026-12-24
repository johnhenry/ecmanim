// #156: SurfaceMesh, Disk3D, Square3D, VGroup3D, VCube, VPrism, Prismify, and
// the new Surface options.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  Surface, Sphere, Cylinder, Cone, Torus, SurfaceMesh, Disk3D, Square3D, VGroup3D, VCube, VPrism, Prismify, Dot3D, Line3D,
  Square, Circle, Difference, VGroup, VMobject, ThreeDCamera, CanvasRenderer,
  OUT, RIGHT, PI,
} from "../src/node.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9, msg = "") =>
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${msg} ${a} vs ${b}`));
const size = (m: any) => { const b = m.getBoundingBox(); return V.sub(b.max, b.min); };
const lum = (f: any) => f.fillColor.r + f.fillColor.g + f.fillColor.b;
const normal = (f: any) => { const a = f.getAnchors(); return V.normalize(V.cross(V.sub(a[1], a[0]), V.sub(a[2], a[0]))); };

test("SurfaceMesh has ManimGL's 21 + 11 thin grey lines, just off the surface", () => {
  const s = new Sphere({ radius: 1 });
  const m = new SurfaceMesh(s);
  assert.equal(m.submobjects.length, 32);
  const l = m.submobjects[5] as any;
  assert.equal(l.strokeWidth, 1);
  assert.equal(l.fillOpacity, 0);
  assert.equal(l.strokeColor.toHex().toLowerCase(), "#dddddd");
  for (const line of m.submobjects as any[]) for (const p of line.getAnchors()) {
    assert.ok(V.length(p) > 1.005 && V.length(p) < 1.0101, String(V.length(p)));
  }
});

test("SurfaceMesh: lines run along u and v, follow a moved surface, and take options", () => {
  const s = new Surface((u, v) => [u, v, u * v], { uRange: [0, 2], vRange: [0, 1], resolution: [8, 4] });
  s.shift([1, 0, 0]);
  const m = new SurfaceMesh(s, { resolution: [3, 2], normalNudge: 0, strokeWidth: 3, color: "#ff0000" });
  assert.equal(m.submobjects.length, 5);
  const ends = m.submobjects.map((l: any) => [l.points[0], l.points[l.points.length - 1]]);
  near(ends[1][0], [2, 0, 0]); near(ends[1][1], [2, 1, 1]);
  near(ends[4][0], [1, 1, 0]); near(ends[4][1], [3, 1, 2]);
  assert.equal((m.submobjects[0] as any).strokeWidth, 3);
  assert.equal((m.submobjects[0] as any).strokeColor.toHex().toLowerCase(), "#ff0000");
  // A line between two rows of the surface's grid.
  const between = new SurfaceMesh(new Surface((u, v) => [u, v, 0], { resolution: [2, 2] }), { resolution: [4, 1], normalNudge: 0 });
  near((between.submobjects[1] as any).points[0], [1 / 3, 0, 0], 1e-6);
});

test("Disk3D and Square3D are flat, grey surfaces", () => {
  const d = new Disk3D({ radius: 2 });
  near(size(d), [4, 4, 0], 1e-2);
  assert.ok(d.submobjects.every((f: any) => f.points.every((p: number[]) => p[2] === 0)));
  near(size(new Disk3D()), [2, 2, 0], 1e-2);
  const q = new Square3D();
  near(size(q), [2, 2, 0]);
  assert.equal(q.submobjects.length, 1);
  // 99 wedges with outlines would be a black disk.
  assert.ok([...d.submobjects, ...q.submobjects].every((f: any) => f.strokeWidth === 0));
  near(size(new Square3D({ sideLength: 3, resolution: [2, 2] })), [3, 3, 0]);
});

test("VCube has six outward, shaded, opaque faces without strokes", () => {
  const c = new VCube();
  assert.equal(c.submobjects.length, 6);
  near(size(c), [2, 2, 2]);
  const seen = new Set<string>();
  for (const f of c.submobjects as any[]) {
    const n = normal(f);
    near(V.scale(n, 1), f.getCenter(), 1e-9, "outward");
    seen.add(n.map((v) => Math.round(v)).join());
    assert.equal(f.fillOpacity, 1);
    assert.equal(f.strokeWidth, 0);
  }
  assert.equal(seen.size, 6);
  assert.ok(new Set(c.submobjects.map((f) => lum(f).toFixed(4))).size > 1);
  const flat = new VCube({ sideLength: 1, color: "#ff0000", shade: false, fillOpacity: 0.4, strokeWidth: 2 });
  assert.ok(flat.submobjects.every((f: any) => f.fillColor.toHex().toLowerCase() === "#ff0000" && f.fillOpacity === 0.4 && f.strokeWidth === 2));
});

test("VPrism is 3 x 2 x 1, or the size asked for", () => {
  near(size(new VPrism()), [3, 2, 1]);
  near(size(new VPrism({ width: 1, height: 4, depth: 2 })), [1, 4, 2]);
});

test("VGroup3D shades by direction, and again from a new color or light", () => {
  const a = new Square({ fillOpacity: 1, fillColor: "#808080" }), b = a.copy().rotate(PI / 2, { axis: [1, 0, 0] }) as VMobject;
  const g = new VGroup3D(a, [b], { lightDirection: OUT });
  assert.equal(g.submobjects.length, 2);
  const one = lum(a);
  g.applyShading();
  assert.equal(lum(a), one, "shading twice changes nothing");
  g.applyShading(RIGHT);
  assert.notEqual(lum(a), one);
  a.fillColor = (new VMobject({ fillColor: "#ffffff" }) as any).fillColor;
  g.applyShading(OUT);
  assert.ok(lum(a) > one);
});

test("Prismify extrudes a square into six outward faces, away from the viewer", () => {
  const p = new Prismify(new Square({ sideLength: 2, fillColor: "#ff0000", fillOpacity: 1 }), { depth: 3 });
  assert.equal(p.submobjects.length, 6);
  near(size(p), [2, 2, 3]);
  const box = p.getBoundingBox();
  near([box.min[2], box.max[2]], [-3, 0]);
  const c = p.getCenter();
  for (const f of p.submobjects as any[]) assert.ok(V.dot(normal(f), V.sub(f.getCenter(), c)) > 0, "outward");
  const up = new Prismify(new Square({ fillOpacity: 1 }), { direction: OUT }).getBoundingBox();
  near([up.min[2], up.max[2]], [0, 1]);
  assert.throws(() => new Prismify(new Square(), { depth: 0 }), /must not be zero/);
});

test("Prismify handles curves, holes and groups", () => {
  const disc = new Prismify(new Circle({ radius: 1, fillOpacity: 1 }), { curveSegments: 4 });
  const sides = new Circle({ radius: 1 }).getSubpaths()[0].length / 3 | 0;
  assert.equal(disc.submobjects.length, sides * 4 + 2);
  const ring = new Prismify(new Difference(new Square({ sideLength: 2, fillOpacity: 1 }), new Square({ sideLength: 1 })) as any);
  // 8 walls, and each end as triangles covering 4 - 1.
  const flat = (f: any) => { const n = normal(f); return Math.abs(n[2]) > 0.99; };
  const area = (f: any) => { const a = f.getAnchors(); return V.length(V.cross(V.sub(a[1], a[0]), V.sub(a[2], a[0]))) / 2; };
  const walls = (ring.submobjects as any[]).filter((f) => !flat(f));
  assert.equal(walls.length, 8);
  // The filled part only: the outlines are drawn by faces of their own.
  const ends = (ring.submobjects as any[]).filter((f) => flat(f) && f.fillOpacity > 0);
  assert.ok(Math.abs(ends.reduce((s, f) => s + area(f), 0) - 6) < 1e-9);
  // Walls of the hole face the hole.
  for (const f of walls) {
    const c = f.getCenter(), r = Math.hypot(c[0], c[1]);
    const out = V.dot(normal(f), [c[0], c[1], 0]) > 0;
    assert.equal(out, r > 0.75, String(c));
  }
  const group = new Prismify(new VGroup(new Circle({ fillOpacity: 1 }), new Square().shift([3, 0, 0])), { depth: 0.2, curveSegments: 4 });
  assert.equal(group.submobjects.length, sides * 4 + 2 + 6);
  assert.ok(group.getFamily().every((m: any) => m.points.every((p: number[]) => p.every(Number.isFinite))));
});

test("surfacePieceConfig styles the faces, not the fill color", () => {
  const s = new Surface((u, v) => [u, v, 0], {
    fillColor: "#00ff00", shade: false, surfacePieceConfig: { strokeColor: "#ff0000", strokeWidth: 5, fillOpacity: 0.3 },
  });
  const f = s.submobjects[0] as any;
  assert.equal(f.strokeWidth, 5);
  assert.equal(f.fillOpacity, 0.3);
  assert.equal(f.strokeColor.toHex().toLowerCase(), "#ff0000");
  assert.equal(f.fillColor.toHex().toLowerCase(), "#00ff00");
});

test("Sphere's center is the middle of the whole sphere, also for a part of it", () => {
  near(new Sphere({ center: [1, 2, 3] }).getCenter(), [1, 2, 3], 1e-9);
  const all = new Sphere({ radius: 2, center: [1, 0, 0] });
  const part = new Sphere({ radius: 2, center: [1, 0, 0], vRange: [0, 1], uRange: [0, 1] });
  for (const f of [...all.submobjects, ...part.submobjects] as any[]) for (const p of f.getAnchors()) {
    assert.ok(Math.abs(V.distance(p, [1, 0, 0]) - 2) < 1e-9);
  }
});

// Faces as CE builds them (test/fixtures/ce-3e19ee0/generate.py).
const ce = JSON.parse(readFileSync(new URL("./fixtures/ce-3e19ee0/brace-surface.json", import.meta.url), "utf8"));
const sameFaces = (mine: any, theirs: number[][][], msg: string) => {
  assert.equal(mine.submobjects.length, theirs.length, msg);
  mine.submobjects.forEach((f: any, i: number) => {
    for (let k = 0; k < 4; k++) near(f.points[3 * k], theirs[i][k], 1e-6, `${msg} face ${i} corner ${k}`);
  });
};

test("Sphere: u is the azimuth and v the angle from the bottom, as in CE", () => {
  sameFaces(new Sphere({ radius: 2, resolution: [4, 3] }), ce.sphere.full, "sphere");
  sameFaces(new Sphere({ resolution: [2, 2], uRange: [(3 * PI) / 2, 2 * PI], vRange: [PI / 2, PI] }), ce.sphere.patch, "patch");
  // Not CE's (24, 12): the default has the 36 x 18 faces it always had.
  assert.deepEqual(new Sphere().resolution, [36, 18]);
});

test("Cylinder: u is the height and v the azimuth, as in CE", () => {
  const open = { showEnds: false };
  sameFaces(new Cylinder({ radius: 2, height: 3, resolution: [2, 4], ...open }), ce.cylinder.full, "cylinder");
  sameFaces(new Cylinder({ resolution: [1, 3], vRange: [0, PI], ...open }), ce.cylinder.half, "half");
  assert.deepEqual(new Cylinder().resolution, [8, 36]);
  // The end caps have as many sides as the wall.
  const caps = new Cylinder({ resolution: [2, 7] }).submobjects.slice(14) as any[];
  assert.deepEqual(caps.map((f) => f.getAnchors().length), [8, 8]);
});

test("setURange and setVRange rebuild the surface where it was built", () => {
  const s = new Surface((u, v) => [u, v, 0]);
  assert.equal(s.setURange([0, 3]), s);
  near(size(s), [3, 1, 0]);
  s.setVRange([-2, 2]);
  near(size(s), [3, 4, 0]);
  const ball = new Sphere({ center: [5, 0, 0] }).setVRange([0, 1]);
  for (const f of ball.submobjects as any[]) for (const p of f.getAnchors()) assert.ok(Math.abs(V.distance(p, [5, 0, 0]) - 1) < 1e-9);
  const cyl = new Cylinder({ direction: RIGHT, height: 4, resolution: [6, 2] });
  const n = cyl.submobjects.length;
  cyl.setVRange(cyl.vRange);
  assert.equal(cyl.submobjects.length, n, "ends are kept");
  near(size(cyl), size(new Cylinder({ direction: RIGHT, height: 4, resolution: [6, 2] })), 1e-9);
  const cone = new Cone({ direction: RIGHT, height: 2, showBase: true });
  const k = cone.submobjects.length;
  cone.setURange(cone.uRange);
  assert.equal(cone.submobjects.length, k);
  assert.ok(new Torus().setURange([0, PI]).submobjects.length > 0);
});

const span = (m: any, axis: number) => { const b = m.getBoundingBox(); return [b.min[axis], b.max[axis]]; };

test("setURange moves the ends of a Cylinder and setVRange the base of a Cone", () => {
  const cyl = new Cylinder({ height: 2 });
  const n = cyl.submobjects.length;
  cyl.setURange([-1, 0]);
  assert.equal(cyl.submobjects.length, n);
  near(span(cyl, 2), [-1, 0], 1e-9, "no cap left at z = 1");
  near(cyl.submobjects.slice(-2).map((f) => f.getCenter()[2]), [0, -1]);
  near(cyl.getStart(), [0, 0, 0], 1e-9);
  near(cyl.getEnd(), [0, 0, -1], 1e-9);
  cyl.setVRange([0, PI]);
  near(span(cyl, 2), [-1, 0], 1e-9, "a later setVRange keeps them");
  cyl.setURange([-1, 1]).setVRange([0, 2 * PI]);
  const fresh = new Cylinder({ height: 2 });
  cyl.submobjects.forEach((f, i) => f.points.forEach((p, k) => near(p, fresh.submobjects[i].points[k])));
  near(size(new Cylinder({ height: 4, direction: RIGHT }).setURange([0, 1])), size(new Cylinder({ height: 1, direction: RIGHT })), 1e-9, "turned");

  const cone = new Cone({ height: 2, direction: OUT, showBase: true }).setVRange([0, 0.5]);
  near(span(cone, 2), [1, 2], 1e-9, "no base left at z = 0");
  near(size(cone.submobjects[cone.submobjects.length - 1]), [1, 1, 0], 1e-2);
  near(cone.getStart(), [0, 0, 2], 1e-9);
  near(cone.getEnd(), [0, 0, 1], 1e-9);
});

test("setURange and setVRange keep the constructor's point", () => {
  const at = [3, 1, -2];
  const same = (a: any, b: any, msg: string) => near(a.getCenter(), b, 1e-9, msg);
  for (const [name, make] of Object.entries({
    Surface: () => new Surface((u, v) => [u, v, 0], { point: at }),
    Sphere: () => new Sphere({ point: at }),
    Torus: () => new Torus({ point: at }),
    Cylinder: () => new Cylinder({ point: at }),
    "Cylinder without ends": () => new Cylinder({ point: at, showEnds: false, direction: RIGHT }),
    "turned Cylinder": () => new Cylinder({ point: at, direction: RIGHT }),
    Cone: () => new Cone({ point: at }),
    "Cone with a base": () => new Cone({ point: at, direction: OUT, showBase: true }),
    Dot3D: () => new Dot3D({ point: at }),
    Disk3D: () => new Disk3D({ point: at }),
    Line3D: () => new Line3D([2, 1, -2], [4, 1, -2]),
  } as Record<string, () => Surface>)) {
    const s = make();
    same(s.setURange(s.uRange), at, `${name} setURange`);
    same(s.setVRange([s.vRange[0], (s.vRange[0] + s.vRange[1]) / 2]), at, `${name} setVRange`);
  }
  // The same surface as before, not only the same middle, with the ends on the tube.
  const cyl = new Cylinder({ point: at }), again = new Cylinder({ point: at }).setVRange([0, 2 * PI]);
  cyl.submobjects.forEach((f, i) => f.points.forEach((p, k) => near(p, again.submobjects[i].points[k])));
  near(size(cyl), [2, 2, 2], 1e-9);
  near(size(new Cylinder({ point: at, direction: RIGHT })), [2, 2, 2], 1e-9);
  near(size(new Cone({ point: at, height: 2, showBase: true })), [2, 2, 2], 1e-9);
  const line = new Line3D([2, 1, -2], [4, 1, -2]);
  near(span(line.setVRange([0, PI]), 0), [2, 4], 1e-9);
  const point = [...at], ball = new Sphere({ point });
  point[0] = 99;
  same(ball.setVRange([0, 2 * PI]), at, "a copy of the point");
});

test("the new solids draw with the canvas renderer", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const draw = (m: any) => {
    const camera = new ThreeDCamera({ pixelWidth: 160, pixelHeight: 90, phi: 60 * V.DEGREES, theta: -60 * V.DEGREES });
    const canvas = createCanvas(160, 90);
    new CanvasRenderer(canvas.getContext("2d") as any, camera as any).renderScene([m]);
    const px = canvas.getContext("2d").getImageData(0, 0, 160, 90).data;
    let lit = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 60) lit++;
    return lit;
  };
  for (const m of [new VCube(), new VPrism(), new Disk3D(), new Square3D(), new SurfaceMesh(new Sphere()),
    new Prismify(new Circle({ fillOpacity: 1, fillColor: "#ffffff" }))]) assert.ok(draw(m) > 50, m.constructor.name);
});
