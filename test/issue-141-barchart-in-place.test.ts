// #141 (first slice): BarChart.changeBarValues reshapes the existing bars, so
// references stay valid and chart.animate.changeBarValues(...) interpolates.

import { test } from "node:test";
import assert from "node:assert/strict";
import { BarChart } from "../src/mobject/probability.ts";
import { Color } from "../src/core/color.ts";

const geometry = (chart: any) => chart.getBars().submobjects.map((b: any) => b.points.map((p: number[]) => p.map((v) => Math.round(v * 1e9) / 1e9)));
const style = (chart: any) => chart.getBars().submobjects.map((b: any) => [b.fillColor.toHex(), b.strokeColor.toHex(), b.fillOpacity, b.strokeWidth, b.barValue]);

test("changeBarValues keeps the same bar mobjects", () => {
  const chart = new BarChart([1, 2, 3], { yRange: [0, 6, 1] }) as any;
  const group = chart.getBars();
  const bars = [...group.submobjects];
  const family = chart.getFamily().length;
  chart.changeBarValues([4, 5, 6]);
  assert.equal(chart.getBars(), group, "same bar group");
  assert.deepEqual(chart.getBars().submobjects, bars, "same bar mobjects");
  assert.equal(chart.getFamily().length, family);
  assert.deepEqual(chart.values, [4, 5, 6]);
});

test("the reshaped bars equal those of a chart built with the new values", () => {
  const changed = new BarChart([1, 2, 3], { yRange: [0, 6, 1] }) as any;
  changed.changeBarValues([4, 0, 6]);
  const fresh = new BarChart([4, 0, 6], { yRange: [0, 6, 1] }) as any;
  assert.deepEqual(geometry(changed), geometry(fresh));
  assert.deepEqual(style(changed), style(fresh));
});

test("updateColors: false keeps a bar's own colour; the default re-applies barColors", () => {
  const chart = new BarChart([1, 2], { yRange: [0, 4, 1] }) as any;
  const original = chart.getBars().submobjects[0].fillColor.toHex();
  chart.getBars().submobjects[0].setColor("#123456");
  chart.changeBarValues([2, 2], { updateColors: false });
  assert.equal(Color.parse(chart.getBars().submobjects[0].fillColor).toHex().toUpperCase(), "#123456");
  chart.changeBarValues([3, 3]);
  assert.equal(chart.getBars().submobjects[0].fillColor.toHex(), original);
});

test("a different number of values rebuilds the bars", () => {
  const chart = new BarChart([1, 2, 3], { yRange: [0, 6, 1] }) as any;
  chart.changeBarValues([1, 2]);
  assert.equal(chart.getBars().submobjects.length, 2);
  assert.equal(chart.submobjects.filter((m: any) => m === chart.getBars()).length, 1);
});

test("copy() gives the copy its own bars", () => {
  const chart = new BarChart([1, 2, 3], { yRange: [0, 6, 1] }) as any;
  const before = JSON.stringify(geometry(chart));
  const copy = chart.copy();
  assert.notEqual(copy.getBars(), chart.getBars());
  assert.ok(copy.submobjects.includes(copy.getBars()));
  copy.changeBarValues([6, 6, 6]);
  assert.equal(JSON.stringify(geometry(chart)), before, "changing the copy leaves the original alone");
  assert.deepEqual(chart.values, [1, 2, 3]);
});

test("chart.animate.changeBarValues interpolates the bar heights", () => {
  const chart = new BarChart([2, 2], { yRange: [0, 6, 1] }) as any;
  const family = chart.getFamily().length;
  const h0 = chart.getBars().submobjects[0].getHeight();
  const anim = chart.animate.changeBarValues([4, 6]).build();
  assert.equal(anim.target.getFamily().length, family, "the target has the same structure as the chart");
  anim.begin();
  anim.interpolate(0.5);
  // Compare against the heights at the ends (rate function is smooth; 0.5 maps to 0.5).
  const mid = chart.getBars().submobjects.map((b: any) => b.getHeight());
  assert.ok(Math.abs(mid[0] - 1.5 * h0) < 1e-6, `bar 0 halfway from 2 to 4: ${mid[0]} vs ${1.5 * h0}`);
  assert.ok(Math.abs(mid[1] - 2 * h0) < 1e-6, `bar 1 halfway from 2 to 6: ${mid[1]} vs ${2 * h0}`);
  anim.finish();
  const end = chart.getBars().submobjects.map((b: any) => b.getHeight());
  assert.ok(Math.abs(end[0] - 2 * h0) < 1e-6 && Math.abs(end[1] - 3 * h0) < 1e-6);
  assert.equal(chart.getFamily().length, family);
});
