// An animation that copies the points at its start, with a Transform of the same mobject to one with more points or parts (#375).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const quick = { runTime: 0.4 };
const copying: Record<string, (a: any, options: any) => any> = {
  Rotate: (a, o) => new E.Rotate(a, 1, o),
  Rotating: (a, o) => new E.Rotating(a, o),
  Indicate: (a, o) => new E.Indicate(a, o),
  Wiggle: (a, o) => new E.Wiggle(a, o),
  ApplyWave: (a, o) => new E.ApplyWave(a, o),
  "ApplyWave with ripples": (a, o) => new E.ApplyWave(a, { ...o, ripples: 2 }),
  Homotopy: (a, o) => new E.Homotopy((x: number, y: number, z: number, t: number) => [x + t, y, z], a, o),
  SmoothedVectorizedHomotopy: (a, o) => new E.SmoothedVectorizedHomotopy((x: number, y: number, z: number, t: number) => [x + t, y, z], a, o),
  GrowFromCenter: (a, o) => new E.GrowFromCenter(a, o),
  SpinInFromNothing: (a, o) => new E.SpinInFromNothing(a, o),
  ShrinkToCenter: (a, o) => new E.ShrinkToCenter(a, o),
  FadeIn: (a, o) => new E.FadeIn(a, o),
  "FadeIn with lagRatio": (a, o) => new E.FadeIn(a, { ...o, lagRatio: 0.5 }),
  FadeOut: (a, o) => new E.FadeOut(a, o),
  SpiralIn: (a, o) => new E.SpiralIn(a, o),
  Blink: (a, o) => new E.Blink(a, o),
  "ChangeSpeed of a Rotate": (a, o) => new E.ChangeSpeed(new E.Rotate(a, 1, o), { 0: 1, 1: 2 }),
};
const targets: Record<string, () => any> = {
  Star: () => new E.Star(),
  Text: () => new E.Text("abc"),
  VGroup: () => new E.VGroup(new E.Square(), new E.Circle()),
  Annulus: () => new E.Annulus(),
};
const outline = (m: any): number[][][] => m.getFamily().map((x: any) => x.points.map((p: number[]) => [...p]));
/** The same points. Their order may differ: where a Transform pairs outlines goes by the shape it starts from, and GrowFromCenter starts as a point. */
function same(got: number[][][], want: number[][][], what: string) {
  assert.deepEqual(got.map((points) => points.length), want.map((points) => points.length), what);
  const within = (some: number[][], all: number[][]) => some.every((p) => all.some((q) => p.every((v, k) => Math.abs(v - q[k]) < 1e-9)));
  got.forEach((points, i) => assert.ok(within(points, want[i]) && within(want[i], points), `${what}, part ${i}`));
}

for (const [name, make] of Object.entries(copying)) {
  test(`${name} with a Transform of the same mobject`, async () => {
    for (const [to, target] of Object.entries(targets)) {
      for (const source of [() => new E.Square(), () => new E.VGroup(new E.Square(), new E.Triangle())]) {
        const run = async (play: (scene: any, a: any, c: any) => Promise<unknown>) => {
          const scene = new E.Scene({ fps: 10 }), a = source();
          scene.add(a);
          await play(scene, a, target());
          return outline(a);
        };
        // The one that is given last sets the points last.
        const alone = await run((scene, a, c) => scene.play(new E.Transform(a, c, quick)));
        same(await run((scene, a, c) => scene.play(make(a, quick), new E.Transform(a, c, quick))), alone, `${to}, play()`);
        same(await run((scene, a, c) => scene.play(new E.AnimationGroup([make(a, quick), new E.Transform(a, c, quick)], { lagRatio: 0 }))), alone, `${to}, AnimationGroup`);
        // Overlapping, and longer than the Transform.
        for (const [options, lagRatio] of [[quick, 0.5], [{ runTime: 0.8 }, 0]] as const) {
          const points = await run((scene, a, c) => scene.play(new E.AnimationGroup([make(a, options), new E.Transform(a, c, quick)], { lagRatio })));
          assert.ok(points.flat(2).every(Number.isFinite), to);
        }
      }
    }
  });
}
