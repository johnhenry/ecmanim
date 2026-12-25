// #314: Transform's `matchStarts` lets the target's outlines start where that is nearest, so shapes twist less on the way.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Create, ReplacementTransform, Transform } from "../src/animation/Animation.ts";
import type { AnimationConfig } from "../src/animation/Animation.ts";
import { Repeat } from "../src/animation/repeat.ts";
import { ApplyMatrix, ClockwiseTransform, TransformFromCopy } from "../src/animation/transform_extra.ts";
import { TransformMatchingAuto } from "../src/animation/auto_matching.ts";
import { TransformMatchingShapes, TransformMatchingStrings, TransformMatchingTex } from "../src/animation/transform_matching.ts";
import { bestTurn, turned } from "../src/core/math/outline_start.ts";
import { Circle, Square } from "../src/mobject/geometry.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { render } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { Scene } from "../src/scene/Scene.ts";
import { matchStartsScene } from "./fixtures/match-starts-scene.ts";

before(async () => { await loadVectorFont(); await initMathTex(); });

const on = { matchStarts: true, rateFunc: (t: number) => t } as const;
const off = { rateFunc: on.rateFunc };
const points = (m: any): number[][] => m.getFamily().flatMap((p: any) => p.points);
const near = (a: number[][], b: number[][], message = ""): void => {
  assert.equal(a.length, b.length, message);
  a.forEach((p, i) => p.forEach((v, k) => assert.ok(Math.abs(v - b[i][k]) < 1e-9, `${message} point ${i}: ${p} and ${b[i]}`)));
};
/** A ring of `n` straight sides, from the angle `start` on. `open` leaves the last side out. */
const ring = (n: number, start: number, { open = false, ...config }: Record<string, any> = {}): VMobject => {
  const m = new VMobject({ fillOpacity: 1, strokeWidth: 0, ...config });
  const at = (i: number) => { const a = start + (2 * Math.PI * (i % n)) / n, r = 2 + 0.5 * Math.cos(a); return [r * Math.cos(a), r * Math.sin(a), 0]; };
  m.startNewPath(at(0));
  for (let i = 1; i <= (open ? n - 1 : n); i++) m.addLineTo(at(i));
  return m;
};
const area = (m: VMobject): number => m.points.reduce((sum, p, i) => { const q = m.points[(i + 1) % m.points.length]; return sum + (p[0] * q[1] - p[1] * q[0]) / 2; }, 0);
const halfWay = (a: VMobject, b: VMobject, config: AnimationConfig): number => { new Transform(a, b, config).begin().interpolate(0.5); return area(a); };

test("outlines that start on opposite sides keep their area half way, with the closing side given or left out", () => {
  for (const [openA, openB] of [[false, false], [true, true], [true, false], [false, true]]) {
    const make = () => [ring(24, 0, { open: openA }), ring(20, Math.PI, { open: openB })] as const;
    const full = area(ring(24, 0));
    assert.ok(halfWay(...make(), off) < 0.3 * full, "thin without the option");
    assert.ok(halfWay(...make(), on) > 0.95 * full, `${openA} ${openB}`);
  }
});

test("where the target stands does not count", () => {
  const [a, b] = [ring(24, 0), ring(24, Math.PI).shift([40, -7, 3])];
  assert.ok(halfWay(a, b, on) > 0.95 * area(ring(24, 0)));
  const far = ring(1000, Math.PI);
  const turn = bestTurn(ring(1000, 0).points, far.points);
  assert.equal(turn, 500);
  assert.equal(bestTurn(ring(1000, 0).points, far.shift([400, -70, 3]).points), turn);
});

test("a shape to itself from another corner stands still, whichever side is left out, also in a group", () => {
  const corners = [[2, 0, 0], [1, 2, 0], [-2, 1, 0], [-1, -2, 0], [1, -1, 0]];
  const shape = (from: number, open: boolean): VMobject => {
    const m = new VMobject({ fillOpacity: 1, strokeWidth: 0 }).startNewPath(corners[from]);
    for (let i = 1; i < (open ? 5 : 6); i++) m.addLineTo(corners[(from + i) % 5]);
    return m;
  };
  for (const openA of [false, true]) for (const openB of [false, true]) {
    const a = new VGroup(shape(0, openA), shape(1, openA)), b = new VGroup(shape(2, openB), shape(4, openB));
    const all = a.submobjects as VMobject[];
    const before = [new VGroup(shape(0, false)), new VGroup(shape(1, false))].map(points);
    new Transform(a, b, on).begin().interpolate(0.5);
    all.forEach((m, i) => near(m.points, before[i], `${openA} ${openB} ${i}`));
  }
});

test("the beginning is the source, the end the target, whose points start where they did", () => {
  for (const [a, b] of [[ring(24, 0, { open: true }), ring(20, 2, { open: true })], [ring(24, 0), ring(20, 2)], [new Text("C"), new Text("O")], [new Text("hello"), new Text("wo")]] as any[]) {
    const plainA = a.copy(), given = points(b), plain = new Transform(plainA, b.copy(), off).begin().finish();
    const t = new Transform(a, b, on).begin();
    t.interpolate(0.3);
    t.finish();
    assert.deepEqual(points(b), given, "the target is not touched");
    const box = (m: any) => [m.getWidth(), m.getHeight(), ...m.getCenter()].map((v: number) => v.toFixed(9));
    assert.deepEqual(box(a), box(plain.mobject));
    const drawn = (m: any) => m.getFamily().filter((p: any) => p.points.length && p.fillOpacity > 0);
    assert.deepEqual(drawn(a).map((p: any) => p.points[0].map((v: number) => v.toFixed(9))), drawn(plainA).map((p: any) => p.points[0].map((v: number) => v.toFixed(9))));
    // Played on after the end, as Repeat and a scrubbed preview do.
    t.interpolate(0);
    const again = points(a);
    t.interpolate(1);
    t.interpolate(0);
    near(points(a), again);
  }
});

test("without the option nothing changes, and a false one is no option", () => {
  const run = (config: AnimationConfig) => { const a = new Text("Ca8"), b = new Text("O2X"), t = new Transform(a, b, config).begin(); t.interpolate(0.4); return [points(a), Object.keys(t)]; };
  assert.deepEqual(run({ ...off, matchStarts: false }), run(off));
  assert.notDeepEqual(run(on)[0], run(off)[0]);
});

test("open lines, and stroked outlines that stop short, keep their start", () => {
  for (const config of [{ fillOpacity: 0, strokeWidth: 4 }, { fillOpacity: 1, strokeWidth: 4 }]) {
    const at = (c: AnimationConfig) => { const a = ring(24, 0, { ...config, open: true }); new Transform(a, ring(20, 2, { ...config, open: true }), c).begin().interpolate(0.5); return points(a); };
    assert.deepEqual(at(on), at(off));
  }
});

test("dashes and a stroke drawn in part keep their place, on either side", () => {
  const make = (config: AnimationConfig, change: (a: any, b: any) => void, stroke = [4, 4]) => {
    const a = ring(24, 0, { strokeWidth: stroke[0] }), b = ring(20, 2, { strokeWidth: stroke[1] });
    change(a, b);
    new Transform(a, b, config).begin().interpolate(0.5);
    return points(a);
  };
  const changes: Array<[string, (a: any, b: any) => void]> = [
    ["dashes here", (a) => a.setDash([0.37])], ["dashes there", (_, b) => b.setDash([0.37])], ["other dashes", (a, b) => { a.setDash([0.1]); b.setDash([0.37]); }],
    ["end here", (a) => { a.strokeEnd = 0.5; }], ["end there", (_, b) => { b.strokeEnd = 0.5; }], ["start", (a) => { a.strokeStart = 0.2; }],
  ];
  for (const [name, change] of changes) {
    // Also where only one of the two has a stroke: strokeEnd is the source's to the end.
    for (const stroke of [[4, 4], [0, 4], [4, 0]]) assert.deepEqual(make(on, change, stroke), make(off, change, stroke), `${name} ${stroke}`);
    assert.notDeepEqual(make(on, change, [0, 0]), make(off, change, [0, 0]), `${name}, nothing to see`);
  }
  assert.notDeepEqual(make(on, () => {}), make(off, () => {}));
});

test("an animation that ends at the start leaves the source its own outline", async () => {
  const back = (t: number) => 4 * t * (1 - t);
  for (const make of [
    (a: any, b: any, c: AnimationConfig) => new Transform(a, b, { ...c, rateFunc: back }),
    (a: any, b: any, c: AnimationConfig) => new Repeat(new Transform(a, b, c), { count: 2, yoyo: true }),
  ]) {
    const a = ring(24, 0, { open: true }), scene = new Scene({ fps: 4 });
    const own = a.points.map((p) => [...p]);
    scene.add(a);
    await scene.play(make(a, ring(20, 2), { ...on, runTime: 0.5 }));
    near([a.points[0], a.points.at(-1)!], [own[0], own.at(-1)!]);
    for (const p of a.points) assert.ok(p.some((v, k) => k < 2 && Math.abs(v) > 1e-9));
    // The line back to the start, which a stroke would show, is not left in.
    const closing = [own[0], own.at(-1)!].map((p) => p.slice(0, 2)), mid = closing[0].map((v, k) => (v + closing[1][k]) / 2);
    assert.ok(a.points.every((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) > 0.05));
  }
});

test("the drawback: a turn of a shape onto itself does not show", () => {
  const square = new Square(), before = points(square);
  const t = square.animate({ ...on }).rotate(Math.PI / 2).build().begin();
  for (const at of [0.25, 0.5, 0.75]) { t.interpolate(at); near(points(square), before); }
  const same = new Square(), turn = new ApplyMatrix([[0, -1], [1, 0]], same, on).begin();
  turn.interpolate(0.5);
  near(points(same), before);
  const plain = new Square();
  plain.animate({ ...off }).rotate(Math.PI / 2).build().begin().interpolate(0.5);
  assert.ok(area(plain) < 0.51 * area(new Square()), "without it the square shrinks to half its area on the way");
  // A tie keeps the start: a square's corners are as near to a circle in four ways.
  const round = (c: AnimationConfig) => { const s = new Square(); new Transform(s, new Circle(), c).begin().interpolate(0.5); return points(s); };
  assert.deepEqual(round(on), round(off));
});

test("a long outline: few starts are tried, and the best is found all the same", () => {
  const wave = (n: number, start: number) => { const m = ring(n, start); return m.points; };
  const n = 20000, a = wave(n, 0), b = wave(n, 1);
  const began = performance.now(), turn = bestTurn(a, b), took = performance.now() - began;
  assert.ok(Math.abs(turn - (n - n / (2 * Math.PI))) <= 2, String(turn));
  assert.ok(took < 1000, `${took} ms`);
  assert.deepEqual(turned([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0], [5, 0, 0], [0, 0, 0]], 1).map((p) => p[0]), [3, 4, 5, 0, 1, 2, 3]);
});

test("the other transforms pass the option on", async () => {
  const kinds: Array<[string, (a: any, b: any, c: AnimationConfig) => any]> = [
    ["ReplacementTransform", (a, b, c) => new ReplacementTransform(a, b, c)],
    ["ClockwiseTransform", (a, b, c) => new ClockwiseTransform(a, b, c)],
    ["TransformFromCopy", (a, b, c) => new TransformFromCopy(a, b, c)],
    ["TransformMatchingShapes", (a, b, c) => new TransformMatchingShapes(a, b, { ...c, transformMismatches: true })],
    ["TransformMatchingTex", (a, b, c) => new TransformMatchingTex(a, b, { ...c, transformMismatches: true })],
    ["TransformMatchingAuto", (a, b, c) => new TransformMatchingAuto(a, b, { ...c, transformMismatches: true })],
    ["TransformMatchingStrings", (a, b, c) => new TransformMatchingStrings(a, b, { ...c, matchedPairs: [[a, b]] })],
  ];
  const inside = (t: any): any[] => (t.animations ? t.animations.flatMap(inside) : [t]);
  for (const [name, make] of kinds) {
    for (const [x, y] of [[new Text("C2"), new Text("OA")], [new MathTex("C"), new MathTex("O")]]) {
      const frame = (c: AnimationConfig) => { const t = make(x.copy(), y.copy(), c); t.begin(); t.interpolate(0.5); return inside(t).filter((s) => s instanceof Transform); };
      const turnedOnes = frame(on), plain = frame(off);
      assert.ok(turnedOnes.length > 0 && turnedOnes.every((t) => t.matchStarts === true), name);
      assert.notDeepEqual(turnedOnes.map((t) => points(t.mobject)), plain.map((t) => points(t.mobject)), name);
    }
  }
});

test("after a play the scene goes on from the target", async () => {
  for (const Kind of [Transform, ReplacementTransform]) {
    const scene = new Scene(), a = ring(24, 0), b = ring(20, 2);
    scene.add(a);
    await scene.play(new Kind(a, b, { matchStarts: true, runTime: 0.2 }));
    const shown = scene.mobjects[0] as any;
    near([shown.points[0]], [b.points[0]]);
    await scene.play(new Create(shown, { runTime: 0.1 }), new Repeat(new Transform(new Square(), new Circle(), { matchStarts: true, runTime: 0.1 }), { count: 2, yoyo: true }));
  }
});

test("the option is part of the cache key, and leaves the key alone when it is off", async () => {
  const key = async (config: AnimationConfig): Promise<string> => {
    const scene = new Scene(), a = ring(24, 0);
    let hash = "";
    scene.onSegment = ((s: any) => { assert.ok(!s.uncached); hash = s.hash; }) as any;
    scene.add(a);
    await scene.play(new Transform(a, ring(20, 2), { ...config, runTime: 0.1 }));
    return hash;
  };
  assert.equal(await key({}), await key({ matchStarts: false }));
  assert.equal(await key({ matchStarts: true }), await key({ matchStarts: true }));
  assert.notEqual(await key({}), await key({ matchStarts: true }));
});

test("the frames are the same with --workers and from the cache", { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-starts-"));
  const options = { pixelWidth: 96, pixelHeight: 64, fps: 8, verbose: false };
  const partials = (run: string) => readdirSync(join(dir, run, "partial")).sort().map((name) => [name, readFileSync(join(dir, run, "partial", name), "hex")]);
  try {
    const first = await render(matchStartsScene, { ...options, output: join(dir, "one", "out.mp4") });
    assert.equal(first.frames, 16);
    const path = fileURLToPath(new URL("./fixtures/match-starts-scene.ts", import.meta.url));
    const workers = await renderParallel(path, "matchStartsScene", { ...options, output: join(dir, "two", "out.mp4"), workers: 2 });
    assert.equal(workers.workers, 2);
    assert.equal(partials("one").length, 4);
    assert.ok(JSON.stringify(partials("two")) === JSON.stringify(partials("one")), "the same names and the same bytes");
    assert.equal((await render(matchStartsScene, { ...options, output: join(dir, "one", "out.mp4") })).frames, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
