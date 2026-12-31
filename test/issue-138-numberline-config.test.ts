// The NumberLine config keys rotation, labelConstructor and decimalNumberConfig (issue
// #138), as in Manim CE 0.22.0 (number_line.py at 3e19ee0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Axes, Circle, ComplexPlane, NumberLine, Text, ThreeDAxes, PI } from "../src/index.ts";

const near = (got: number[], want: number[], what = "") =>
  want.forEach((w, i) => assert.ok(Math.abs((got[i] ?? 0) - w) < 1e-9, `${what} [${got}] is not [${want}]`));
const texts = (group: any): string[] => group.submobjects.map((m: any) => m.text);

test("rotation turns the line and its ticks, not the numbers", () => {
  const line = new NumberLine({ xRange: [0, 4, 1], rotation: PI / 2, includeNumbers: true });
  near(line.numberToPoint(0), [0, -2, 0]);
  near(line.numberToPoint(4), [0, 2, 0]);
  const tick = line.ticks.submobjects[0];
  assert.ok(tick.getWidth() > 0.19 && tick.getHeight() < 1e-9, "ticks stay across the line");
  const flat = new NumberLine({ xRange: [0, 4, 1], includeNumbers: true });
  near([line.numbers.submobjects[3].getWidth()], [flat.numbers.submobjects[3].getWidth()], "upright");
  // CE: labels go on the side labelDirection says, on the turned line.
  const left = new NumberLine({ xRange: [0, 4, 1], rotation: PI / 2, includeNumbers: true, labelDirection: [-1, 0, 0] });
  const label = left.numbers.submobjects[1];
  near([label.getRight()[0], label.getCenter()[1]], [-0.25, -1]);
  near(new NumberLine({ xRange: [0, 4, 1], rotation: 0.5, includeTip: true }).numberToPoint(4), [2 * Math.cos(0.5), 2 * Math.sin(0.5), 0], "with a tip");
});

test("decimalNumberConfig decides how numbers are written", () => {
  const written = (xRange: number[], decimalNumberConfig: any) => texts(new NumberLine({ xRange, includeNumbers: true, decimalNumberConfig }).numbers);
  assert.deepEqual(written([0, 1, 0.5], { numDecimalPlaces: 2 }), ["0.00", "0.50", "1.00"]);
  assert.deepEqual(written([-1, 1, 1], { includeSign: true }), ["−1", "+0", "+1"]);
  assert.deepEqual(written([0, 2000, 1000], {}), ["0", "1,000", "2,000"]);
  assert.deepEqual(written([0, 2000, 1000], { groupWithCommas: false, unit: " m" }), ["0 m", "1000 m", "2000 m"]);
  assert.deepEqual(written([0, 1, 0.5], { unit: "%" }), ["0%", "0.5%", "1%"], "a number keeps its own decimals");
  const line = new NumberLine({ xRange: [0, 3, 1], decimalNumberConfig: { numDecimalPlaces: 1 } });
  assert.equal(line.getNumberMobject(2).text, "2.0");
  assert.deepEqual(texts(line.addNumbers([1, 3]).numbers), ["1.0", "3.0"]);
  assert.deepEqual(texts(line.addLabels({ 1: 7 }).labels), ["7.0"]);
});

test("labelConstructor builds the labels where the default ones would be", () => {
  const seen: any[] = [];
  const labelConstructor = (text: string, style: any) => { seen.push([text, style.fontSize]); return new Circle({ radius: 0.1 }); };
  const line = new NumberLine({ xRange: [0, 2, 1], includeNumbers: true, fontSize: 0.5, decimalNumberConfig: { numDecimalPlaces: 1 }, labelConstructor });
  assert.deepEqual(seen, [["0.0", 0.5], ["1.0", 0.5], ["2.0", 0.5]]);
  const plain = new NumberLine({ xRange: [0, 2, 1], includeNumbers: true, fontSize: 0.5 });
  line.numbers.submobjects.forEach((m, i) => {
    assert.ok(m instanceof Circle);
    near([m.getCenter()[0], m.getTop()[1]], [plain.numbers.submobjects[i].getCenter()[0], plain.numbers.submobjects[i].getTop()[1]]);
  });
  const beside = new NumberLine({ xRange: [0, 2, 1], includeNumbers: true, labelDirection: [0, 1, 0], labelConstructor });
  near(beside.numbers.submobjects[1].getBottom(), [0, 0.25, 0]);

  seen.length = 0;
  line.addLabels({ 1: "one", 2: new Text("two") });
  assert.deepEqual(seen, [["one", 0.5]], "a mobject is used as it is");
  line.addLabels({ 1: "one" }, { labelConstructor: (v) => new Text(`${v}!`) });
  assert.deepEqual(texts(line.labels), ["one!"], "the call's own constructor wins");
});

test("each axis writes its own numbers", () => {
  const yAxisConfig = { includeNumbers: true, decimalNumberConfig: { unit: "%" } };
  const axes = new Axes({ xRange: [0, 2, 1], yRange: [0, 2, 1], tips: false, yAxisConfig });
  assert.deepEqual(texts(axes.yAxis.numbers), ["1%", "2%"]);
  axes.addCoordinates();
  assert.deepEqual([texts(axes.xAxis.numbers), texts(axes.yAxis.numbers)], [["1", "2"], ["1%", "2%"]]);
  const space = new ThreeDAxes({ zRange: [0, 2, 1], zAxisConfig: { includeNumbers: true, decimalNumberConfig: { numDecimalPlaces: 1 } } });
  assert.deepEqual(texts(space.zAxis.numbers), ["1.0", "2.0"]);
  const plane = new ComplexPlane({ xRange: [0, 1, 1], yRange: [0, 1, 1], axisConfig: { decimalNumberConfig: { numDecimalPlaces: 1 } } });
  assert.deepEqual(texts(plane.addCoordinates().coordinateLabels), ["1.0", "1.0i"]);
});

test("the axes classes keep turning their own lines", () => {
  for (const Class of [Axes, ThreeDAxes]) {
    const plain = new Class({ xRange: [0, 2, 1] } as any), given = new Class({ xRange: [0, 2, 1], axisConfig: { rotation: 1 } } as any);
    assert.deepEqual(given.getAllPoints(), plain.getAllPoints());
  }
});
