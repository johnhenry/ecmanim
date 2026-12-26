// #164: ManimGL's Slider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { initMathTex, LogBase, Scene, Slider, ValueTracker } from "../src/node.ts";

await initMathTex();
const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));

test("the tip and the number follow the tracker", async () => {
  const s = new Scene({ fps: 10 });
  const x = new ValueTracker(-1);
  const slider = new Slider(x, { xRange: [-2, 2], width: 4, varName: "x" });
  s.add(slider);
  near(slider.tip.getTipPoint(), [-1, 0, 0]);
  assert.equal(slider.decimal.getTex(), "-1.00");
  await s.play((x as any).animate.setValue(1.5));
  near(slider.tip.getTipPoint(), [1.5, 0, 0]);
  assert.equal(slider.decimal.getTex(), "1.50");
  assert.ok(slider.tip.getBottom()[1] > -1e-9 && slider.label.getBottom()[1] > slider.tip.getTop()[1], "tip above the line, number above the tip");
  assert.equal(slider.label.submobjects.length, 3, "name, =, value");
  slider.shift([1, 2, 0]).scale(2);
  slider.update(0.1);
  near(slider.tip.getTipPoint(), slider.numberLine.numberToPoint(1.5));
});

test("a slider that was scaled keeps its proportions", () => {
  for (const varName of [undefined, "x"]) {
    const x = new ValueTracker(1), slider = new Slider(x, { varName });
    const size = () => [slider.decimal.getHeight(), slider.label.getWidth(), slider.label.getBottom()[1] - slider.tip.getTop()[1], slider.tip.getHeight()];
    const before = size();
    slider.scale(2);
    slider.update(0.1);
    slider.update(0.1);
    near(size(), before.map((s) => 2 * s));
    slider.scale(0.5);
    slider.update(0.1);
    near(size(), before);
  }
});

test("the same value gives the same picture, however it got there", () => {
  const points = (m: Slider) => m.getFamily().map((k) => k.points);
  const x = new ValueTracker(0), a = new Slider(x);
  for (const v of [100, -3.25, 1]) { x.setValue(v); a.update(0.1); }
  const b = new Slider(new ValueTracker(1));
  const pa = points(a).flat(), pb = points(b).flat();
  assert.equal(pa.length, pb.length);
  pa.forEach((p, i) => near(p, pb[i]));
});

test("angle and labelDirection", () => {
  const up = new Slider(new ValueTracker(1), { xRange: [-2, 2], width: 4, angle: Math.PI / 2 });
  near(up.tip.getTipPoint(), [0, 1, 0]);
  assert.ok(up.label.getRight()[0] < up.tip.getLeft()[0], "on the left of a line turned by a quarter");
  assert.ok(up.numberLine.numbers.getLeft()[0] > 0, "tick labels on the other side");
  const right = new Slider(new ValueTracker(1), { angle: Math.PI / 2, labelDirection: [1, 0, 0], addTickLabels: false });
  assert.ok(right.label.getLeft()[0] > right.tip.getRight()[0]);
  assert.equal(right.numberLine.numbers, undefined);
});

test("cache keys: by value; a copy with its updaters drives itself", async () => {
  const hashes: string[] = [];
  const s = new Scene({ fps: 10 });
  s.onSegment = (rec) => { hashes.push(rec.hash); return undefined; };
  const x = new ValueTracker(0), slider = new Slider(x);
  s.add(slider);
  await s.wait(0.2);
  await s.wait(0.2);
  x.setValue(1);
  await s.wait(0.2);
  assert.equal(hashes[0], hashes[1]);
  assert.notEqual(hashes[1], hashes[2]);
  const copy = slider.copy({ keepUpdaters: true });
  x.setValue(3);
  copy.update(0.1);
  near(copy.tip.getTipPoint(), slider.numberLine.numberToPoint(3));
  near(slider.tip.getTipPoint(), slider.numberLine.numberToPoint(1));
  assert.throws(() => new Slider(3 as any), TypeError);
});

test("no name for an empty one, a logarithmic line, and clear errors (#414)", () => {
  assert.equal(new Slider(new ValueTracker(1), { varName: "" }).label.submobjects.length, 1);
  const log = { xRange: [1, 100], width: 4, numberLineConfig: { scaling: new LogBase(10) } };
  const x = new ValueTracker(10), slider = new Slider(x, log);
  near(slider.tip.getTipPoint(), [0, 0, 0]);
  x.setValue(0);
  assert.throws(() => slider.showValue(), /value 0 has no place on the line/);
  assert.throws(() => new Slider(x, { ...log, xRange: [0, 3] }), /range 0 to 3 does not fit/);
});

test("a faded slider stays faded when its value changes (#414)", () => {
  const x = new ValueTracker(1), slider = new Slider(x).setOpacity(0.3);
  x.setValue(12);
  slider.update(0.1);
  for (const d of slider.decimal.submobjects as any[]) assert.equal(d.fillOpacity, 0.3);
});
