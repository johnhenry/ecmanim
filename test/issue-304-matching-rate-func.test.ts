// A custom rateFunc of a matching transform is applied once (#304). CE hands
// it to the parts and nothing to the group (transform_matching_parts.py).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { Circle, MathTex, Square, Transform, TransformMatchingAuto, TransformMatchingShapes, TransformMatchingTex, VGroup, initMathTex } from "../src/index.ts";
import { smooth } from "../src/animation/rate_functions.ts";

before(async () => { await initMathTex(); });

const group = () => new VGroup(new Square(), new Circle({ radius: 0.3 }).shift([0, 2, 0]));
const kinds: Record<string, [any, () => any]> = {
  TransformMatchingTex: [TransformMatchingTex, () => new MathTex("a", "+", "b")],
  TransformMatchingShapes: [TransformMatchingShapes, group],
  TransformMatchingAuto: [TransformMatchingAuto, group],
};

for (const [name, [Kind, make]] of Object.entries(kinds)) {
  const xs = (config: object): number[] => {
    const source = make(), target = make().shift([10, 0, 0]);
    const anim = new Kind(source, target, config);
    const part = anim.animations.find((a: any) => a instanceof Transform).mobject, start = part.getCenter()[0];
    anim.begin();
    return [0, 0.25, 0.5, 1].map((t) => { anim.interpolate(t); return part.getCenter()[0] - start; });
  };
  const near = (got: number[], want: number[]) => got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-6, `${got} is not ${want}`));

  test(`${name}: the rate function is applied once`, () => {
    near(xs({ rateFunc: (t: number) => t * t }), [0, 0.625, 2.5, 10]);
    near(xs({ rateFunc: (t: number) => t }), [0, 2.5, 5, 10]);
  });
  test(`${name}: without one the motion is as before`, () => {
    near(xs({}), [0, 0.25, 0.5, 1].map((t) => 10 * smooth(t)));
  });
}
