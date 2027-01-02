// #258: a square tip sits on the end of its arrow, whichever way the arrow points.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Arrow, Line } from "../src/mobject/geometry.ts";
import { CurvedArrow } from "../src/mobject/arcs.ts";
import { ArrowCircleFilledTip, ArrowCircleTip, ArrowSquareFilledTip, ArrowSquareTip, ArrowTriangleFilledTip, ArrowTriangleTip, StealthTip } from "../src/mobject/tips.ts";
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

test("a tip on an arrow is filled or an outline, as alone (CE)", () => {
  for (const [Tip, fill] of [[ArrowTriangleTip, 0], [ArrowCircleTip, 0], [ArrowSquareTip, 0], [ArrowTriangleFilledTip, 1], [ArrowCircleFilledTip, 1], [ArrowSquareFilledTip, 1], [StealthTip, 1]] as const) {
    const arrow = new Arrow([0, 0, 0], [3, 0, 0], { tipShape: Tip, color: "#ff0000" }), line = new Line([0, 0, 0], [3, 0, 0]).addBothTips({ tipShape: Tip });
    const bent = new CurvedArrow([0, 0, 0], [0, 3, 0], { tipShape: Tip });
    assert.deepEqual([arrow.tip!, ...line.getTips().submobjects, bent.tip].map((t: any) => t.fillOpacity), [fill, fill, fill, fill], Tip.name);
    assert.equal(arrow.tip!.strokeColor.toHex(), arrow.strokeColor.toHex());
  }
});
