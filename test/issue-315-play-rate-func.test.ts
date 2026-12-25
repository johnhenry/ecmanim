// scene.play(animation, { rateFunc }) (#315). CE sets every keyword of play()
// on the animations it was given (Scene.compile_animations): the outermost
// ones only, for good, and in place of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AnimationGroup, LaggedStart, Scene, Square, Succession, Transform, TransformMatchingShapes, UpdateFromAlphaFunc, VGroup, render,
} from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { linear, rushInto, smooth } from "../src/animation/rate_functions.ts";
import * as scenes from "./fixtures/play-rate-func-scene.ts";

const square = (t: number) => t * t;
const shift = (m: any, by: number, config = {}) => new Transform(m, m.copy().shift([by, 0, 0]), config);
const TIMES = [0.25, 0.5, 0.75, 1];

/** Where `mob` is after each of the four frames of a play of one second. */
async function positions(mob: any, anims: any[], options: object = {}, scene = new Scene({ fps: 4 })): Promise<number[]> {
  const xs: number[] = [];
  scene.add(mob);
  scene.frameHandler = Object.assign(async () => { xs.push(mob.getCenter()[0]); }, {}) as any;
  await scene.play(...anims, { runTime: 1, ...options });
  return xs;
}
const near = (got: number[], want: number[]) => {
  assert.equal(got.length, want.length);
  got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-6, `[${got}] is not [${want}]`));
};
const at10 = (f: (t: number) => number) => TIMES.map((t) => 10 * f(t));

test("it replaces the rate function of an animation, given as a function or by name", async () => {
  const one = (config = {}) => { const m = new Square(); return [m, [shift(m, 10, config)]] as const; };
  near(await positions(...one()), at10(smooth));
  near(await positions(...one(), { rateFunc: square }), at10(square));
  near(await positions(...one({ rateFunc: smooth }), { rateFunc: linear }), at10(linear));
  near(await positions(...one(), { rateFunc: "rushInto" }), at10(rushInto));
  near(await positions(...one({ rateFunc: square }), { rateFunc: undefined }), at10(square));
});

test("every animation gets it, also an .animate builder with its own", async () => {
  const a = new Square(), b = new Square(), xs: number[] = [];
  const scene = new Scene({ fps: 4 });
  scene.add(b);
  near(await positions(a, [a.animate({ rateFunc: smooth }).shift([10, 0, 0]), new UpdateFromAlphaFunc(b, (_: any, t: number) => { xs.push(t); })], { rateFunc: square }, scene), at10(square));
  for (const t of TIMES) assert.ok(xs.some((x) => Math.abs(x - square(t)) < 1e-9), `${xs}`);
});

test("a group gets it as a whole, and its parts keep theirs", async () => {
  let m = new Square();
  near(await positions(m, [new AnimationGroup([shift(m, 10)])], { rateFunc: square }), at10((t) => smooth(t * t)));
  m = new Square();
  near(await positions(m, [new LaggedStart([shift(m, 10, { rateFunc: linear })])], { rateFunc: square }), at10(square));
  // Two halves of 10 each, so the group's time is all there is to see.
  m = new Square();
  const second = new Square();
  near(await positions(m, [new Succession([shift(m, 10, { rateFunc: linear }), shift(second, 10)])], { rateFunc: square }), [1.25, 5, 10, 10]);
});

test("a matching transform does not apply it twice", async () => {
  const build = (config = {}) => {
    const source = new VGroup(new Square()), target = new VGroup(new Square().shift([10, 0, 0]));
    const anim = new TransformMatchingShapes(source, target, config);
    return [(anim.animations.find((a: any) => a instanceof Transform) as any).mobject, [anim]] as const;
  };
  near(await positions(...build({ rateFunc: linear }), { rateFunc: square }), at10(square));
  // The parts' own default runs inside it, as in CE.
  near(await positions(...build(), { rateFunc: square }), at10((t) => smooth(t * t)));
  // Given to the constructor it reaches the parts only (#304).
  near(await positions(...build({ rateFunc: square })), at10(square));
});

test("it stays on the animation, as runTime does and as in CE", async () => {
  const m = new Square(), anim = shift(m, 10), scene = new Scene({ fps: 4 });
  await positions(m, [anim], { rateFunc: square }, scene);
  assert.equal(anim.rateFunc, square);
  // Another animation of the same mobject is not touched.
  assert.equal(shift(m, 1).rateFunc, smooth);
});

test("the cache key has it, and workers give the same picture", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-315-"));
  const path = fileURLToPath(new URL("./fixtures/play-rate-func-scene.ts", import.meta.url));
  const options = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };
  const pixels = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
  try {
    const cached = join(dir, "cached", "v.mp4"), fresh = join(dir, "fresh", "v.mp4"), parallel = join(dir, "parallel", "v.mp4");
    await render(scenes.Plain, { ...options, output: cached });
    const plain = pixels(cached);
    const second = await render(scenes.Eased, { ...options, output: cached }) as any;
    assert.equal(second.reusedPartials, 1, "only the wait, which looks the same, is reused");
    assert.equal(((await render(scenes.Eased, { ...options, output: cached })) as any).reusedPartials, 4);
    await render(scenes.Eased, { ...options, output: fresh });
    assert.equal((await renderParallel(path, "Eased", { ...options, output: parallel, workers: 2 }) as any).workers, 2);
    assert.notDeepEqual(plain, pixels(fresh));
    assert.deepEqual(pixels(cached), pixels(fresh));
    assert.deepEqual(pixels(parallel), pixels(fresh));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
