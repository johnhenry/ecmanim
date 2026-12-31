// #420: FadeToColor, Shift, MoveTo and ScaleAnim gave their options to the method
// they animate, so that runTime, rateFunc and the rest did nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FadeToColor, MoveTo, ScaleAnim, Scene, Shift, Square, rate_functions } from "../src/index.ts";

const { linear, smooth } = rate_functions as any;
const square = () => new Square({ sideLength: 2 }).shift([1, 0, 0]);
const make: Record<string, (m: any, config?: any) => any> = {
  FadeToColor: (m, c) => new FadeToColor(m, "#ff0000", c),
  Shift: (m, c) => Shift(m, [2, 0, 0], c),
  MoveTo: (m, c) => MoveTo(m, [3, 0, 0], c),
  ScaleAnim: (m, c) => ScaleAnim(m, 2, c),
};
const near = (a: number[], b: number[]) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${a} vs ${b}`));
/** What the mobject looks like when the animation is at `t`. */
const at = (name: string, t: number, config?: any) => {
  const m = square(), a = make[name](m, config);
  a.begin(); a.interpolate(t);
  return [m.points, m.strokeColor.toHex()];
};

for (const name of Object.keys(make)) {
  test(`${name} uses its options`, async () => {
    const a = make[name](square(), { runTime: 5, rateFunc: linear, lagRatio: 0.5, remover: true, timeSpan: [1, 6] });
    assert.deepEqual([a.runTime, a.lagRatio, a.remover, a.timeSpan, a.getRateFunc()], [6, 0.5, true, [1, 6], linear]);
    assert.deepEqual(at(name, 0.25, { rateFunc: linear }), at(name, 0.25, { rateFunc: (t: number) => t }));
    assert.notDeepEqual(at(name, 0.25, { rateFunc: linear }), at(name, 0.25));
    assert.deepEqual(at(name, 1, { runTime: 3 }), at(name, 1), "it ends where it ends without options");

    const scene = new Scene();
    await scene.play(make[name](square(), { runTime: 2.5 }));
    assert.ok(Math.abs(scene.time - 2.5) < 0.05, `${scene.time}`);
  });

  test(`${name} without options is what it was`, () => {
    for (const config of [undefined, null, {}]) {
      const a = make[name](square(), config);
      assert.deepEqual([a.runTime, a.lagRatio, a.remover, a.getRateFunc()], [1, 0, false, smooth]);
      assert.equal("pathFunc" in a, false);
      assert.deepEqual(at(name, 0.4, config), at(name, 0.4));
    }
  });
}

test("ScaleAnim still gives aboutPoint and scaleStroke to scale()", () => {
  const m = new Square({ strokeWidth: 4 }).shift([1, 0, 0]), a = ScaleAnim(m, 2, { aboutPoint: [0, 0, 0], scaleStroke: true, runTime: 3 });
  a.begin(); a.finish();
  near(m.getCenter(), [2, 0, 0]);
  assert.deepEqual([m.strokeWidth, a.runTime], [8, 3]);
});

test("MoveTo with options moves the middle of the mobject, not its lower left corner", () => {
  const m = square(), a = MoveTo(m, [3, 1, 0], { runTime: 2 });
  a.begin(); a.finish();
  near(m.getCenter(), [3, 1, 0]);
});

test("pathArc and pathFunc, as for Transform", () => {
  const m = square(), a = Shift(m, [2, 0, 0], { pathArc: Math.PI, rateFunc: linear });
  a.begin(); a.interpolate(0.5);
  near(m.getCenter(), [2, -1, 0]); // half a turn counterclockwise, from the left to the right
  a.finish();
  near(m.getCenter(), [3, 0, 0]);
  const b = MoveTo(square(), [3, 0, 0], { pathFunc: (from: number[][]) => from });
  b.begin(); b.interpolate(0.5);
  near(b.mobject.getCenter(), [1, 0, 0]);
});
