// #141: the options of BarChart and the braces of SampleSpace, as in Manim CE.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { BarChart, initMathTex, Line, MathTex, SampleSpace, Text } from "../src/index.ts";

before(() => initMathTex());
const close = (a: number, b: number, what?: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${what ?? ""} ${a} is not ${b}`);
const values = [5, -2, 3], options = { yRange: [-4, 6, 2], barNames: ["one", "two", "three"] };

test("BarChart: barWidth is barWidthRatio", () => {
  close(new BarChart(values, { ...options, barWidth: 0.9 }).bars.submobjects[0].getWidth(), new BarChart(values, { ...options, barWidthRatio: 0.9 }).bars.submobjects[0].getWidth());
});

test("BarChart: the names are at the axis, above it for a negative bar, and only when asked for", () => {
  assert.equal(new BarChart(values, options).barNameLabels, undefined);
  const chart = new BarChart(values, { ...options, includeBarNames: true }), axis = chart.coordsToPoint(0, 0)[1];
  const names = chart.barNameLabels!.submobjects;
  assert.deepEqual(names.map((m: any) => m.getCenter()[1] > axis), [false, true, false]);
  names.forEach((m, i) => close(m.getCenter()[0], chart.coordsToPoint(i + 0.5, 0)[0]));
  const copy = chart.copy();
  assert.ok(copy.getFamily().includes(copy.barNameLabels!) && copy.barNameLabels !== chart.barNameLabels, "a copy has its own");
  chart.shift([1, 0, 0]);
  close(names[0].getCenter()[0], chart.coordsToPoint(0.5, 0)[0], "they move with the chart");
});

test("BarChart: labelConstructor makes the names and the values", () => {
  const chart = new BarChart(values, { ...options, includeBarNames: true, labelConstructor: (t) => new MathTex(t) });
  assert.ok(chart.barNameLabels!.submobjects.every((m) => m instanceof MathTex));
  assert.ok(chart.getBarValueLabels().submobjects.every((m) => m instanceof MathTex));
  assert.ok(chart.getBarValueLabels({ labelConstructor: (t) => new Text(t) }).submobjects.every((m) => m instanceof Text));
});

test("BarChart: getBarValueLabels() has the values at the ends of the bars, in their color", () => {
  const chart = new BarChart(values, { ...options, barColors: ["#ff0000", "#00ff00", "#0000ff"] }), labels = chart.getBarValueLabels({ buff: 0.2 }).submobjects as any[];
  assert.deepEqual(labels.map((m) => m.text), ["5", "-2", "3"]);
  close(labels[0].getBottom()[1], chart.bars.submobjects[0].getTop()[1] + 0.2);
  close(labels[1].getTop()[1], chart.bars.submobjects[1].getBottom()[1] - 0.2);
  assert.deepEqual(labels.map((m) => m.color.toHex().toLowerCase().slice(0, 7)), ["#ff0000", "#00ff00", "#0000ff"]);
  assert.equal((chart.getBarValueLabels({ color: "#ffffff" }).submobjects[0] as any).color.toHex().toLowerCase().slice(0, 7), "#ffffff");
  chart.changeBarValues([1, 2, 3]);
  assert.deepEqual(chart.getBarValueLabels().submobjects.map((m: any) => m.text), ["1", "2", "3"]);
});

test("BarChart: updateColors() gives the bars their colors again", () => {
  const chart = new BarChart(values, options), look = (): string[] => chart.bars.submobjects.flatMap((m: any) => [m.fillColor.toHex(), m.strokeColor.toHex()]), was = look();
  chart.bars.setColor("#123456");
  assert.notDeepEqual(look(), was);
  assert.equal(chart.updateColors(), chart);
  assert.deepEqual(look(), was);
});

test("SampleSpace: completePList() adds what is missing to 1", () => {
  const space = new SampleSpace();
  for (const [given, all] of [[0.3, [0.3, 0.7]], [[0.2, 0.3], [0.2, 0.3, 0.5]], [[0.4, 0.6], [0.4, 0.6]], [[0.5, 0.49995], [0.5, 0.49995]]] as const) space.completePList(given as any).forEach((p, i) => close(p, all[i]));
  assert.equal(space.completePList([0.4, 0.6]).length, 2);
});

test("SampleSpace: braces and labels are beside their part", () => {
  const space = new SampleSpace();
  assert.throws(() => space.getSideBracesAndLabels(["a"]), /call divideHorizontally\(\) first/);
  assert.throws(() => space.getTopBracesAndLabels(["a"]), /call divideVertically\(\) first/);
  const rows = space.divideHorizontally([0.3, 0.7]), columns = space.divideVertically([0.2, 0.8]), mark = new Line([0, 0, 0], [0.1, 0, 0]);
  const check = (both: any, parts: any, axis: 0 | 1, side: number): void => {
    const [braces, labels] = both.submobjects;
    assert.deepEqual([braces.submobjects.length, labels.submobjects.length], [2, 2]);
    for (let i = 0; i < 2; i++) {
      const part = parts.submobjects[i], brace = braces.submobjects[i], label = labels.submobjects[i], across = 1 - axis;
      assert.ok(Math.abs(brace.getCenter()[across] - part.getCenter()[across]) < 0.02);
      assert.ok(Math.abs(label.getCenter()[across] - brace.getCenter()[across]) < 1e-6);
      assert.ok(side * (brace.getCenter()[axis] - part.getCenter()[axis]) > 1.5 && side * (label.getCenter()[axis] - brace.getCenter()[axis]) > 0.1);
    }
  };
  const left = space.getSideBracesAndLabels(["a", mark]);
  check(left, rows, 0, -1);
  assert.equal(left.submobjects[1].submobjects[1], mark);
  check(space.getSideBracesAndLabels(["a", "b"], [1, 0, 0]), rows, 0, 1);
  check(space.getTopBracesAndLabels(["a", "b"]), columns, 1, 1);
  const below = space.getBottomBracesAndLabels(["a", "b"], { labelConstructor: (t) => new Text(t) });
  check(below, columns, 1, -1);
  assert.ok(below.submobjects[1].submobjects[0] instanceof Text);
  assert.equal(space.getBottomBracesAndLabels(["a"]).submobjects[0].submobjects.length, 1, "no label, no brace");
});

test("SampleSpace: addBracesAndLabels() adds the last ones of each direction", () => {
  const space = new SampleSpace();
  space.divideHorizontally([0.3, 0.7]); space.divideVertically([0.2, 0.8]);
  const top = space.getTopBracesAndLabels(["a"]), below = space.getBottomBracesAndLabels(["a"]), side = space.getSideBracesAndLabels(["b"]);
  space.addBracesAndLabels();
  assert.ok(!space.submobjects.includes(top) && space.submobjects.includes(below) && space.submobjects.includes(side));
});
