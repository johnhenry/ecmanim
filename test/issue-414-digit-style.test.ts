// #414: VectorDecimalNumber keeps its opacity and stroke when the value changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FadeIn, FadeOut, Scene, VectorDecimalNumber } from "../src/node.ts";

const styles = (n: any) => [...new Set(n.submobjects.map((d: any) => [d.fillOpacity, d.strokeWidth, d.strokeOpacity].map((v) => +v.toFixed(6)).join(" ")))];

test("what the style methods set is there after setValue(), also with more digits", () => {
  const n = new VectorDecimalNumber(1.5);
  assert.deepEqual(styles(n.setValue(2)), ["1 0 0"], "as before when nothing was set");
  assert.deepEqual(styles(n.setColor("#ff0000").setValue(123)), ["1 0 0"]);
  assert.deepEqual(styles(n.setOpacity(0.3).setValue(1234)), ["0.3 0 0.3"]);
  assert.deepEqual(styles(n.setFill(null, 0.5).setValue(1)), ["0.5 0 0.3"]);
  assert.deepEqual(styles(n.setFill("#00ff00", { opacity: 0.6 }).setValue(1)), ["0.6 0 0.3"]);
  assert.deepEqual(styles(n.setStroke("#0000ff", 2, 1).setValue(22)), ["0.6 2 1"]);
  assert.deepEqual(styles(n.setStroke(null, { width: 3 }).setValue(22)), ["0.6 3 1"]);
  assert.deepEqual(styles(n.setStyle({ fillOpacity: 0.1 }).setValue(3)), ["0.1 3 1"]);
  assert.deepEqual(styles(n.setFill(null, 0.9, false).setValue(3)), ["0.1 3 1"], "not for the family");
  assert.deepEqual(styles(n.copy().setValue(5)), ["0.1 3 1"]);
  assert.deepEqual(styles(new VectorDecimalNumber(1).matchStyle(n).setValue(5)), ["0.1 3 1"]);
});

test("restore() and become() take it back", () => {
  const n = new VectorDecimalNumber(1).saveState();
  n.setOpacity(0.3).restore();
  assert.deepEqual(styles(n.setValue(2)), ["1 0 0"]);
  assert.deepEqual(styles(n.setOpacity(0.3).become(new VectorDecimalNumber(4)).setValue(5)), ["1 0 0"]);
});

test("animations: .animate keeps it, a fade leaves nothing behind", async () => {
  const s = new Scene({ fps: 10 }), n = new VectorDecimalNumber(1) as any, quick = { runTime: 0.3 };
  await s.play(new FadeIn(n), quick);
  assert.deepEqual(styles(n.setValue(20)), ["1 0 0"]);
  await s.play(n.animate.setOpacity(0.3), quick);
  assert.deepEqual(styles(n.setValue(300)), ["0.3 0 0.3"]);
  await s.play(n.animate.setValue(5), quick);
  assert.deepEqual(styles(n), ["0.3 0 0.3"]);
  await s.play(new FadeOut(n), quick);
  assert.deepEqual(styles(n.setValue(6)), ["0.3 0 0.3"]);
});
