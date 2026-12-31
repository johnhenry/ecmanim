// scene.play(animation, { lagRatio }) (#144). CE sets it on every animation
// given to play() (Scene.compile_animations); a group has worked out its
// timings in its constructor by then (AnimationGroup.build_animations_with_timings).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Animation, AnimationGroup, Create, FadeIn, FadeInFromPoint, LaggedStart, Rotating, Scene, Square, Succession, TransformMatchingShapes, Uncreate, Unwrite, VGroup, Wait, Write, recordTimeline, render,
} from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { linear } from "../src/animation/rate_functions.ts";
import * as scenes from "./fixtures/play-lag-ratio-scene.ts";

const row = () => new VGroup(...[0, 1, 2].map((x) => new Square({ fillOpacity: 1 }).shift([3 * x, 0, 0])));
const each = (g: any) => g.submobjects.map((m: any) => [m.strokeEnd, m.strokeOpacity, m.fillOpacity, m.strokeWidth, m.getCenter()[0]]);

/** The state of `mob`'s parts after each of the four frames of a play of one second. */
async function frames(mob: any, anims: any[], options: object = {}): Promise<number[][][]> {
  const seen: number[][][] = [], scene = new Scene({ fps: 4 });
  scene.frameHandler = Object.assign(async () => { seen.push(each(mob)); }, {}) as any;
  await scene.play(...anims, { runTime: 1, rateFunc: linear, ...options });
  return seen;
}

test("it does what the same lagRatio in the constructor does, in place of the animation's own", async () => {
  for (const Class of [Create, Uncreate, Write, Unwrite, FadeIn] as any[]) {
    const run = async (own: object, options: object) => { const g = row(); return frames(g, [new Class(g, own)], options); };
    for (const lagRatio of [0, 0.3, 1]) {
      assert.deepEqual(await run({}, { lagRatio }), await run({ lagRatio }, {}), `${Class.name} ${lagRatio}`);
      assert.deepEqual(await run({ lagRatio: 0.7 }, { lagRatio }), await run({ lagRatio }, {}), `${Class.name} ${lagRatio} over its own`);
    }
    assert.notDeepEqual(await run({}, { lagRatio: 0 }), await run({}, { lagRatio: 1 }), Class.name);
    // Left out, or undefined, the animation keeps its own.
    assert.deepEqual(await run({ lagRatio: 0.7 }, { lagRatio: undefined }), await run({ lagRatio: 0.7 }, {}), Class.name);
  }
  const g = row();
  const drawn = await frames(g, [new Create(g)], { lagRatio: 0 });
  assert.deepEqual(drawn.map((f) => f.map((m) => m[0])), [0.25, 0.5, 0.75, 1].map((t) => [t, t, t]));
});

test("every animation gets it, and they still start together", async () => {
  const a = row(), b = row(), first = new Create(a), second = new Create(b);
  const [together, alone] = [await frames(b, [first, second], { lagRatio: 0.5 }), await (async () => { const g = row(); return frames(g, [new Create(g)], { lagRatio: 0.5 }); })()];
  assert.deepEqual(together, alone);
  // It stays on the animation, as runTime and rateFunc do and as in CE.
  assert.deepEqual([first.lagRatio, second.lagRatio], [0.5, 0.5]);
});

test("a group keeps its timing, and its parts keep their lagRatio", async () => {
  for (const Class of [AnimationGroup, Succession, LaggedStart] as any[]) {
    const run = async (options: object) => {
      const g = row(), anims = g.submobjects.map((m: any) => new Create(m));
      return frames(g, [new Class(anims)], options);
    };
    assert.deepEqual(await run({ lagRatio: 0.9 }), await run({}), Class.name);
  }
  const part = new Create(row(), { lagRatio: 0.2 });
  await frames(row(), [new AnimationGroup([part])], { lagRatio: 0.9 });
  assert.equal(part.lagRatio, 0.2);

  const matching = async (options: object) => {
    const source = row(), target = row().shift([0, 2, 0]), seen: number[] = [], scene = new Scene({ fps: 4 });
    const anim: any = new TransformMatchingShapes(source, target), moving = anim.animations.find((a: any) => a.targetCopy !== undefined || a.target)?.mobject;
    scene.frameHandler = Object.assign(async () => { seen.push(moving.getCenter()[1]); }, {}) as any;
    await scene.play(anim, { runTime: 1, ...options });
    return seen;
  };
  assert.deepEqual(await matching({ lagRatio: 0.9 }), await matching({}));
});

test("animations that do not stagger are unchanged by it", async () => {
  const run = async (options: object) => { const g = row(); return frames(g, [new Rotating(g)], options); };
  assert.deepEqual(await run({ lagRatio: 0.5 }), await run({}));
});

/** What `run` writes with console.warn. */
async function warnings(run: () => Promise<unknown>): Promise<string[]> {
  const warn = console.warn, seen: string[] = [];
  console.warn = (...args: any[]) => { seen.push(args.join(" ")); };
  try { await run(); } finally { console.warn = warn; }
  return seen;
}

test("play() warns once per class when the lagRatio has no effect", async () => {
  class Move extends Animation { constructor(m: any, _target: any, config: any = {}) { super(m, config); } }
  class Other extends Move {}
  const play = (make: (g: any) => any, options: object, mob: any = row()) => new Scene({ fps: 4 }).play(make(mob), options);
  const move = (Class: any) => (g: any) => new Class(g, g.copy().shift([1, 0, 0]));
  // Nothing to say: no lag, one part, a group, an animation that uses it, or none given to play().
  assert.deepEqual(await warnings(async () => {
    await play(move(Move), { lagRatio: 0 });
    await play(move(Move), { lagRatio: 1 }, new Square());
    await play(move(Move), { lagRatio: 1 }, new VGroup(new Square()));
    await play((g) => new Move(g, g.copy(), { lagRatio: 1 }), {});
    await play((g) => new AnimationGroup([move(Move)(g)]), { lagRatio: 1 });
    await play((g) => new Create(g), { lagRatio: 1 });
    await new Scene({ fps: 4 }).play(new Wait(0.25), { lagRatio: 1 });
  }), []);
  const seen = await warnings(async () => { for (const C of [Move, Other, Move, Other]) await play(move(C), { lagRatio: 0.5 }); });
  assert.deepEqual(seen, ["Move", "Other"].map((n) => `[ecmanim] play(): ${n} does not use lagRatio, so the submobjects move together.`));
});

test("a render with a cache or with workers warns once", { timeout: 120_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-144-"));
  try {
    // In a process of its own: a worker writes to the stderr of the process, not to console.warn here.
    const src = (path: string) => JSON.stringify(new URL(path, import.meta.url).href);
    const run = (code: string) => { writeFileSync(join(dir, "run.mjs"), code); return spawnSync(process.execPath, [join(dir, "run.mjs")], { encoding: "utf8" }); };
    const options = `{ pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false, output: ${JSON.stringify(join(dir, "v.mp4"))} }`;
    const count = (r: any) => { assert.equal(r.status, 0, r.stderr); return r.stderr.split("Drift does not use lagRatio").length - 1; };
    assert.equal(count(run(`import { renderParallel } from ${src("../src/node-parallel.ts")};
      const r = await renderParallel(${JSON.stringify(fileURLToPath(new URL("./fixtures/play-lag-ratio-scene.ts", import.meta.url)))}, "Ignored", { ...${options}, workers: 2 });
      if (r.workers !== 2) throw new Error("not parallel");`)), 1);
    // The segments are cached now; the scene still runs, twice in one process.
    assert.equal(count(run(`import { render } from ${src("../src/node.ts")}; import { Ignored } from ${src("./fixtures/play-lag-ratio-scene.ts")};
      await render(Ignored, ${options}); await render(Ignored, ${options});`)), 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("FadeIn gives a turn only to what has points, as in CE", async () => {
  const opacity = async (mob: any, anim: any) => (await frames(mob, [anim])).map((f) => f.map((m) => m[2]));
  const near = (got: number[][], want: number[][]) => got.forEach((f, i) => f.forEach((x, j) => assert.ok(Math.abs(x - want[i][j]) < 1e-9, JSON.stringify(got))));
  const want = [[0.75, 0, 0], [1, 0.5, 0], [1, 1, 0.25], [1, 1, 1]];
  let g = row();
  near(await opacity(g, new FadeIn(g, { lagRatio: 1 })), want);
  g = row();
  near(await opacity(g, new FadeInFromPoint(g, [0, 3, 0], { lagRatio: 1 })), want);
  // Groups inside the group do not count either.
  const parts = row(), nested = new VGroup(new VGroup(parts.submobjects[0]), new VGroup(parts.submobjects[1], parts.submobjects[2]));
  near(await opacity(parts, new FadeIn(nested, { lagRatio: 1 })), want);
  // Without a lagRatio all of them go together, as before.
  g = row();
  near(await opacity(g, new FadeIn(g)), [0.25, 0.5, 0.75, 1].map((t) => [t, t, t]));
});

test("the timeline names the easing unless the parts run at different times", async () => {
  const names = async (make: (g: any) => any, options: object = {}) => {
    const scene = new Scene({ fps: 10 }), g = row(), recorder = recordTimeline(scene);
    scene.frameHandler = Object.assign(async () => {}, {}) as any;
    scene.add(g);
    await scene.play(make(g), { rateFunc: "rushInto", ...options });
    return JSON.stringify(recorder.build()).includes("rushInto");
  };
  const move = (g: any) => g.animate.shift([1, 0, 0]), parts = (g: any) => g.submobjects.map((m: any) => new FadeIn(m, { rateFunc: linear }));
  assert.equal(await names(move), true);
  assert.equal(await names(move, { lagRatio: 0.5 }), false);
  class Whole extends Animation { interpolateMobject(alpha: number): void { this.mobject.moveTo([alpha, 0, 0]); } }
  assert.equal(await names((g) => new Whole(g), { lagRatio: 0.5 }), true);
  assert.equal(await names((g) => new FadeIn(g), { lagRatio: 0.5 }), false);
  assert.equal(await names((g) => new FadeIn(g)), true);
  assert.equal(await names((g) => new AnimationGroup(parts(g)), { lagRatio: 0.5 }), true);
  assert.equal(await names((g) => new LaggedStart(parts(g))), false);
});

test("something that is not a number is refused", async () => {
  for (const [bad, shown] of [["1", "1"], [NaN, "NaN"], [{}, "an object"]] as const) {
    await assert.rejects(new Scene({ fps: 4 }).play(new Create(new Square()), { lagRatio: bad }), new RegExp(`lagRatio must be a number, got ${shown}`));
  }
});

test("the cache key has it, and workers give the same picture", { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-144-"));
  const path = fileURLToPath(new URL("./fixtures/play-lag-ratio-scene.ts", import.meta.url));
  const options = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };
  const pixels = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 26 });
  try {
    const cached = join(dir, "cached", "v.mp4"), fresh = join(dir, "fresh", "v.mp4"), parallel = join(dir, "parallel", "v.mp4");
    await render(scenes.Plain, { ...options, output: cached });
    const plain = pixels(cached);
    assert.equal(((await render(scenes.Lagged, { ...options, output: cached })) as any).reusedPartials, 1, "only the wait, which looks the same, is reused");
    assert.equal(((await render(scenes.Lagged, { ...options, output: cached })) as any).reusedPartials, 4);
    await render(scenes.Lagged, { ...options, output: fresh });
    assert.equal((await renderParallel(path, "Lagged", { ...options, output: parallel, workers: 2 }) as any).workers, 2);
    assert.notDeepEqual(plain, pixels(fresh));
    assert.deepEqual(pixels(cached), pixels(fresh));
    assert.deepEqual(pixels(parallel), pixels(fresh));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
