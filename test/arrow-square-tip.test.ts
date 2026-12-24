// #258: a square tip sits on the end of its arrow, whichever way the arrow points.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Arrow } from "../src/mobject/geometry.ts";
import { CurvedArrow } from "../src/mobject/arcs.ts";
import { ArrowSquareFilledTip, ArrowSquareTip } from "../src/mobject/tips.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], msg = "") =>
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${msg}: ${a} vs ${b}`));

test("ArrowSquareTip.getTipPoint and getBase follow the tip as it is turned, moved and scaled", () => {
  const tip = new ArrowSquareTip({ tipLength: 0.4 });
  near(tip.getTipPoint(), [0.4, 0, 0]);
  near(tip.getBase(), [0, 0, 0]);
  tip.rotate(Math.PI / 2, { aboutPoint: [0, 0, 0] });
  near(tip.getTipPoint(), [0, 0.4, 0], "turned");
  near(tip.getBase(), [0, 0, 0], "turned");
  tip.shift([1, 2, 3]);
  near(tip.getTipPoint(), [1, 2.4, 3], "moved");
  near(tip.getBase(), [1, 2, 3], "moved");
  tip.scale(2);
  assert.ok(Math.abs(tip.length - 0.8) < 1e-9);
  assert.ok(Math.abs(tip.getTipAngle() - Math.PI / 2) < 1e-9);
});

for (const TipClass of [ArrowSquareTip, ArrowSquareFilledTip]) {
  test(`Arrow with ${TipClass.name}: the front edge is centred on the end, the back edge on the shaft`, () => {
    for (let k = 0; k < 12; k++) {
      const dir = [Math.cos((k * Math.PI) / 6), Math.sin((k * Math.PI) / 6), 0];
      const start = [1, -2, 0], end = V.add(start, V.scale(dir, 3));
      const arrow = new Arrow(start, end, { buff: 0, tipShape: TipClass, tipLength: 0.3 });
      const tip = arrow.tip as ArrowSquareTip;
      near(tip.getTipPoint(), end, `tip at ${k * 30} degrees`);
      near(tip.getBase(), V.sub(end, V.scale(dir, 0.3)), `base at ${k * 30} degrees`);
      near(tip.getCenter(), V.sub(end, V.scale(dir, 0.15)), `middle at ${k * 30} degrees`);
    }
  });
}

test("CurvedArrow with a square tip: the tip is on the end", () => {
  const arrow = new CurvedArrow([0, 0, 0], [0, 3, 0], { tipShape: ArrowSquareTip });
  near((arrow.tip as ArrowSquareTip).getTipPoint(), arrow.pointFromProportion(1));
});
