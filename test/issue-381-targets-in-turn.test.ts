// In a Succession an animation that works on its mobject as it is does so when its turn comes, as in Manim CE (#381).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const q = { runTime: 0.3 }, away = (a: any) => new E.Rotate(a, 0.5, { aboutPoint: [4, 0, 0], ...q });
const near = (got: number[], want: number[], what: string) => want.forEach((w, i) => assert.ok(Math.abs(got[i] - w) < 0.006, `${what}: ${got} instead of ${want}`));
const scene = (): any => { const s: any = new E.Scene({ fps: 10 }); s.frameHandler = async () => {}; return s; };
const inWorld = (a: any) => { const [x, y] = a.getCenter(); return [x, y, a.getWidth()]; };

test("ScaleInPlace after a Rotate about another point: the numbers of Manim CE 0.22.1", async () => {
  const wraps: Record<string, (a: any) => any> = {
    plain: (a) => new E.Succession([away(a), new E.ScaleInPlace(a, 2, q)]),
    nested: (a) => new E.Succession([new E.Succession([away(a)]), new E.Succession([new E.ScaleInPlace(a, 2, q), new E.Wait(0.1)])]),
    "a Succession in a group": (a) => new E.AnimationGroup([new E.Succession([away(a), new E.ScaleInPlace(a, 2, q)]), new E.FadeIn(new E.Dot())]),
    "a group in a Succession": (a) => new E.Succession([away(a), new E.AnimationGroup([new E.ScaleInPlace(a, 2, q), new E.FadeIn(new E.Dot())])]),
    repeated: (a) => new E.Succession([away(a), new E.Repeat(new E.ScaleInPlace(a, 2, q), { count: 1 })]),
  };
  for (const [what, wrap] of Object.entries(wraps)) {
    const s = scene(), a = new E.Square();
    await s.play(wrap(a));
    near(inWorld(a), [0.49, -1.92, 5.43], what);
  }
});

const line = (p: number[]) => [p[0] + p[1], p[1], 0], half = (p: number[]) => [p[0] / 2, p[1] + 1, 0];
const kinds: Record<string, (a: any) => any> = {
  ScaleInPlace: (a) => new E.ScaleInPlace(a, 2, q),
  ShrinkToCenter: (a) => new E.ShrinkToCenter(a, q),
  ApplyMatrix: (a) => new E.ApplyMatrix([[1, 1], [0, 1]], a, q),
  ApplyFunction: (a) => new E.ApplyFunction(half, a, q),
  ApplyPointwiseFunction: (a) => new E.ApplyPointwiseFunction(line, a, q),
  ApplyPointwiseFunctionToCenter: (a) => new E.ApplyPointwiseFunctionToCenter(half, a, q),
  ApplyComplexFunction: (a) => new E.ApplyComplexFunction((z: any) => ({ re: z.re * 2, im: z.im }), a, q),
  TurnInsideOut: (a) => new E.TurnInsideOut(a, q),
};

test("each of them draws what separate play() calls draw", async () => {
  const points = (s: any) => s.mobjects.map((m: any) => m.getFamily().map((x: any) => x.points.map((p: number[]) => p.map((v) => +v.toFixed(6) + 0))));
  for (const [name, make] of Object.entries(kinds)) {
    const run = async (together: boolean) => {
      const s = scene(), a = new E.Square(), frames: any[] = [];
      s.frameHandler = async () => { frames.push(points(s)); };
      if (together) await s.play(new E.Succession([away(a), make(a), away(a)]));
      else { await s.play(away(a)); await s.play(make(a)); await s.play(away(a)); }
      return [...frames, points(s)];
    };
    const one = await run(true), two = await run(false);
    assert.equal(one.length, two.length, name);
    // The frame where one ends and the next begins is shared.
    two.forEach((f, i) => { if (i % 3 !== 2 || i >= two.length - 2) assert.deepEqual(one[i], f, `${name}, frame ${i}`); });
  }
  const s = scene(), a = new E.Square();
  await s.play(new E.Succession([away(a), kinds.ApplyMatrix(a)]));
  near(a.getCenter(), [0.4897 - 1.9177, -1.9177], "ApplyMatrix");
});

test("TransformFromCopy starts where the mobject is then", async () => {
  const s = scene(), a = new E.Square(), b = new E.Circle().shift([0, 3, 0]);
  const copy: any = new E.TransformFromCopy(a, b, q);
  s.add(a);
  await s.play(new E.Succession([away(a), copy]));
  near(copy.startState.getCenter(), [0.49, -1.92], "start");
  near(a.getCenter(), [0.49, -1.92], "the original stays");
});

test("what Manim CE fixes when it is written stays fixed", async () => {
  const end = async (second: (a: any) => any) => {
    const s = scene(), a: any = new E.Square();
    a.saveState(); a.generateTarget(); a.target.shift([1, 0, 0]);
    const next = second(a);
    await s.play(new E.Succession([away(a), next]));
    return [a, next];
  };
  near((await end((a) => a.animate(q).shift([1, 0, 0])))[0].getCenter(), [1, 0], ".animate");
  near((await end((a) => new E.MoveToTarget(a, q)))[0].getCenter(), [1, 0], "MoveToTarget");
  near((await end((a) => new E.Restore(a, q)))[0].getCenter(), [0, 0], "Restore");
  near((await end((a) => new E.GrowFromCenter(a, q)))[1].point, [0, 0], "GrowFromCenter");
  near((await end((a) => new E.GrowFromEdge(a, [1, 0, 0], q)))[1].point, [1, 0], "GrowFromEdge");
});

test("the cache key sees a function that only matters at its turn", async () => {
  // The same on the line as written, not after it has turned.
  const key = async (k: number) => {
    const s = scene(), a = new E.Line([-1, 0, 0], [1, 0, 0]);
    await s.play(new E.Succession([new E.Rotate(a, 1, q), new E.ApplyMatrix([[1, k], [0, 1]], a, q)]));
    return s.playRecords.at(-1).hash;
  };
  assert.equal(await key(1), await key(1));
  assert.notEqual(await key(1), await key(2));
});

test("two functions that differ only in a captured value never share a clip", async () => {
  const last = async (second: (a: any) => any) => {
    const s = scene(), a = new E.Line([0, -1, 0], [0, 1, 0]);
    await s.play(new E.Succession([new E.Rotate(a, 1, q), second(a)]));
    return s.playRecords.at(-1);
  };
  // Their text is the same, and so is what they do to the line as written.
  const pointwise = (k: number) => (a: any) => new E.ApplyPointwiseFunction((p: number[]) => [p[0] * k, p[1], 0], a, q);
  assert.equal((await last(pointwise(2))).uncached, true);
  assert.equal((await last(pointwise(3))).uncached, true);
  assert.ok(!(await last((a) => new E.ApplyMatrix([[2, 0], [0, 1]], a, q))).uncached, "a matrix can be read");
});
