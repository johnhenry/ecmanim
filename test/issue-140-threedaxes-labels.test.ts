// #140: ThreeDAxes.getAxisLabels draws string labels instead of returning
// invisible marker lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDAxes } from "../src/scene/three_d.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { Square } from "../src/mobject/geometry.ts";

// Before MathJax is loaded, as in Node code outside render().
const early = (() => {
  const axes = new ThreeDAxes();
  let message = "";
  try { axes.getAxisLabels(); } catch (e) { message = (e as Error).message; }
  return { message, own: axes.getAxisLabels(new Square(), 1, 2).submobjects.length };
})();

await initMathTex();

test("without MathJax a string label throws and says what to call; mobjects and numbers work", () => {
  assert.match(early.message, /await initMathTex\(\)/);
  assert.equal(early.own, 3);
});

test("string labels are MathTex with points, just past the axis ends", () => {
  const axes = new ThreeDAxes({ xRange: [-2, 3, 1], yRange: [-2, 4, 1], zRange: [-1, 2, 1] });
  const labels = axes.getAxisLabels("a", "b", "c").submobjects as any[];
  assert.equal(labels.length, 3);
  const ends = [axes.c2p(3, 0, 0), axes.c2p(0, 4, 0), axes.c2p(0, 0, 2)];
  labels.forEach((label, i) => {
    assert.ok(label instanceof MathTex, "MathTex, as on 2D Axes");
    assert.equal(label.label, "abc"[i], ".label is kept");
    assert.ok(label.getFamily().some((m: any) => m.points.length > 0), "has points");
    assert.ok(label.getWidth() > 0.05 && label.getHeight() > 0.05, "has a visible size");
    const c = label.getCenter();
    for (const k of [0, 1, 2]) {
      const d = c[k] - ends[i][k];
      if (k === i) assert.ok(d > 0.2 && d < 1, `label ${i} is just past its axis end (${d})`);
      else assert.ok(Math.abs(d) < 1e-9, `label ${i} is on its axis`);
    }
  });
});

test("defaults are x, y, z; a mobject is still used as it is, on the axis end; a number becomes Text", () => {
  const axes = new ThreeDAxes();
  assert.deepEqual(axes.getAxisLabels().submobjects.map((m: any) => m.label), ["x", "y", "z"]);
  const mine = new Square({ sideLength: 0.3 });
  const [x, y] = axes.getAxisLabels(mine, 7).submobjects as any[];
  assert.equal(x, mine);
  assert.ok(mine.getCenter().every((v, i) => Math.abs(v - axes.c2p(4, 0, 0)[i]) < 1e-9));
  assert.ok(y instanceof Text);
  assert.equal(y.label, "7");
});

test("getZAxisLabel and addAxisLabels", () => {
  const axes = new ThreeDAxes();
  const z: any = axes.getZAxisLabel("w");
  assert.equal(z.label, "w");
  assert.ok(z.getCenter()[2] > 4);
  const before = axes.submobjects.length;
  const labels = axes.addAxisLabels("x", "y", "z");
  assert.equal(axes.submobjects.length, before + 1);
  assert.ok(axes.submobjects.includes(labels));
});
