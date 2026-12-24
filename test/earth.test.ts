// VectorizedEarth (#165): the bundled Natural Earth outlines and the globe drawn from them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VectorizedEarth } from "../src/earth.ts";
import { Color, GREEN, BLUE_C, Scene } from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RAD = Math.PI / 180;

/** Is the point inside the path, even-odd, of polylines? */
function inside(path: number[][][], x: number, y: number): boolean {
  let hit = false;
  for (const sp of path) for (let i = 0, j = sp.length - 1; i < sp.length; j = i++) {
    const [ax, ay] = sp[i], [bx, by] = sp[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
const flatten = (sp: number[][]): number[][] => {
  const out = [sp[0]];
  for (let i = 0; i + 3 < sp.length; i += 3) {
    // Coast is straight; an arc of the horizon takes many chords, or places near the edge fall outside them.
    const n = Math.hypot(sp[i + 3][0] - sp[i][0], sp[i + 3][1] - sp[i][1]) > 0.05 ? 32 : 1;
    for (let k = 1; k <= n; k++) {
      const t = k / n, u = 1 - t;
      out.push([0, 1].map((d) => u ** 3 * sp[i][d] + 3 * u * u * t * sp[i + 1][d] + 3 * u * t * t * sp[i + 2][d] + t ** 3 * sp[i + 3][d]));
    }
  }
  return out;
};
/** For a view: whether a place is land on the drawing, or null when it is behind the globe or close to its edge. */
function atlas(lon0: number, lat0: number) {
  const earth = new VectorizedEarth({ view: [lon0, lat0] });
  const path = earth.land.getSubpaths().map(flatten);
  return (lon: number, lat: number): boolean | null => {
    const a = (lon - lon0) * RAD, b = lat * RAD, c = lat0 * RAD;
    const front = Math.sin(c) * Math.sin(b) + Math.cos(c) * Math.cos(b) * Math.cos(a);
    if (front < 0.1) return null;
    return inside(path, Math.cos(b) * Math.sin(a), Math.cos(c) * Math.sin(b) - Math.sin(c) * Math.cos(b) * Math.cos(a));
  };
}

const LAND: Array<[string, number, number]> = [
  ["Paris", 2.3, 48.8], ["Kansas", -98, 38], ["Amazon", -60, -5], ["Sahara", 10, 23], ["Delhi", 77, 28.6], ["Alice Springs", 133.9, -23.7],
  ["Chukotka, east of 180", -175, 66.5], ["Chukotka, west of 180", 177, 67.5], ["South Pole", 0, -90], ["Antarctica at 180", 180, -85], ["Greenland", -42, 72],
];
const SEA: Array<[string, number, number]> = [
  ["North Atlantic", -40, 35], ["Gulf of Guinea", 0, 0], ["Pacific", -150, 0], ["Indian Ocean", 80, -30], ["Caspian Sea", 51, 41], ["North Pole", 0, 90], ["Ross Sea", 180, -72],
];

test("known places are land or sea, from every side of the globe", () => {
  let checked = 0;
  for (let lat0 = -90; lat0 <= 90; lat0 += 30) for (let lon0 = -180; lon0 < 180; lon0 += 40) {
    const at = atlas(lon0, lat0);
    for (const [list, want] of [[LAND, true], [SEA, false]] as const) for (const [name, lon, lat] of list) {
      const got = at(lon, lat);
      if (got === null) continue;
      checked++;
      assert.equal(got, want, `${name} seen from ${lon0}, ${lat0}`);
    }
  }
  assert.ok(checked > 300, `${checked}`);
});

test("land covers about 29% of the sphere", () => {
  const views = [[0, 0], [120, 0], [-120, 0], [0, 90], [0, -90]].map(([a, b]) => atlas(a, b));
  let land = 0, all = 0;
  for (let i = 0; i < 4000; i++) { // evenly spread points
    const lat = Math.asin(1 - (2 * (i + 0.5)) / 4000) / RAD, lon = ((i * 137.50776405) % 360) - 180;
    const seen = views.map((v) => v(lon, lat)).filter((v) => v !== null);
    if (!seen.length) continue;
    all++;
    if (seen.filter(Boolean).length * 2 > seen.length) land++;
  }
  assert.ok(all > 3900);
  assert.ok(land / all > 0.27 && land / all < 0.31, `${land / all}`);
});

test("every view is a set of closed, finite paths inside the disc", () => {
  for (let lat = -90; lat <= 90; lat += 7.5) for (let lon = -180; lon <= 180; lon += 24) {
    const e = new VectorizedEarth({ height: 2, view: [lon, lat] });
    assert.ok(Math.abs(e.getWidth() - 2) < 1e-6 && Math.abs(e.getHeight() - 2) < 1e-6, "the land does not widen the globe");
    for (const sp of e.land.getSubpaths()) {
      assert.equal(sp.length % 3, 1);
      assert.ok(sp[0].every((v, i) => Math.abs(v - sp.at(-1)![i]) < 1e-9), `closed at ${lon}, ${lat}`);
      for (let i = 0; i < sp.length; i += 3) assert.ok(Math.hypot(sp[i][0], sp[i][1]) <= 1 + 1e-9);
    }
  }
});

test("size, place, colours and options; the parts survive copy()", () => {
  const e = new VectorizedEarth();
  assert.ok(Math.abs(e.getHeight() - 2) < 1e-6 && Math.abs(e.getWidth() - 2) < 1e-6);
  assert.equal(e.land.fillColor.toHex(), Color.parse(GREEN).toHex());
  assert.equal(e.ocean.fillColor.toHex(), Color.parse(BLUE_C).toHex());
  assert.deepEqual(e.submobjects, [e.ocean, e.land]);
  const big = new VectorizedEarth({ height: 6, point: [1, 2, 0], landColor: "#ffffff", ocean: { color: "#112233" } });
  assert.ok(Math.abs(big.getHeight() - 6) < 1e-6);
  assert.ok(big.getCenter().every((v, i) => Math.abs(v - [1, 2, 0][i]) < 1e-6));
  assert.equal(big.land.fillColor.toHex(), Color.parse("#ffffff").toHex());
  assert.deepEqual([big.ocean.fillColor.toHex(), big.ocean.strokeColor.toHex()], Array(2).fill(Color.parse("#112233").toHex()));
  const c = e.copy();
  assert.ok(c.land !== e.land && c.submobjects[1] === c.land);
  // A longitude is an angle: a whole turn more is the same picture.
  const turned = new VectorizedEarth({ view: [320, 25] });
  assert.equal(turned.land.points.length, e.land.points.length);
  assert.ok(turned.land.points.every((p, i) => p.every((v, k) => Math.abs(v - e.land.points[i][k]) < 1e-9)));
  assert.throws(() => new VectorizedEarth({ view: [0, 91] }), /latitude/);
  assert.throws(() => new VectorizedEarth({ view: [NaN, 0] }), /latitude/);
  assert.throws(() => new VectorizedEarth({ height: 0 }), /height/);
});

test("the view is part of a scene's cache key", () => {
  const key = (view: [number, number]) => { const s = new Scene({ fps: 30 }); s.add(new VectorizedEarth({ view })); return (s as any)._sceneContentFingerprint(); };
  assert.equal(key([10, 10]), key([10, 10]));
  assert.notEqual(key([10, 10]), key([10.01, 10]));
});

// ---- the data stays out of everything that does not ask for a globe ----------------------------------------------------

test("no other source file imports the globe or its data", () => {
  const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
  const importers = (name: string) => [...walk("src"), ...walk("bin")]
    .filter((f) => f.endsWith(".ts") && f !== `src/${name}.ts` && new RegExp(`["'][^"']*/${name}(\\.ts|\\.js)?["']`).test(readFileSync(join(ROOT, f), "utf8")));
  assert.deepEqual(importers("earth_data"), ["src/earth.ts"]);
  assert.deepEqual(importers("earth"), []);
});

test("the data file is small and names its source and licence, and so does the notices file", () => {
  const data = readFileSync(join(ROOT, "src/earth_data.ts"), "utf8");
  assert.ok(data.length < 16_000, `${data.length} bytes`);
  for (const text of [data, readFileSync(join(ROOT, "THIRD_PARTY_NOTICES.md"), "utf8")]) {
    assert.match(text, /Natural Earth/);
    assert.match(text, /public domain/i);
  }
});
