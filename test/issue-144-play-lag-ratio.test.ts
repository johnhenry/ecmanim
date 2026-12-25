// scene.play(animation, { lagRatio }) (#144). CE sets it on every animation
// given to play() (Scene.compile_animations); a group has worked out its
// timings in its constructor by then (AnimationGroup.build_animations_with_timings).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AnimationGroup, Create, FadeIn, LaggedStart, Scene, Square, Succession, TransformMatchingShapes, Uncreate, Unwrite, VGroup, Write, render,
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
  const run = async (options: object) => { const g = row(); return frames(g, [g.animate.shift([1, 1, 0])], options); };
  assert.deepEqual(await run({ lagRatio: 0.5 }), await run({}));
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
