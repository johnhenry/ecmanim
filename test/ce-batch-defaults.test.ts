// The Manim CE defaults of #127, #128, #134, #143, #149 and #157. The numbers
// are read from CE at 3e19ee0. The old output is pinned, option by option, in
// ce-batch-legacy-output.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../src/core/math/vector.ts";
import { Arrow, Rectangle, Square, Line } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Vector, DoubleArrow } from "../src/mobject/vectors.ts";
import { StealthTip, ArrowSquareTip, ArrowCircleTip, ArrowTriangleTip } from "../src/mobject/tips.ts";
import { Polygram, RoundedRectangle } from "../src/mobject/polygram.ts";
import { SurroundingRectangle, BackgroundRectangle } from "../src/mobject/shape_matchers.ts";
import { LabeledArrow } from "../src/mobject/labeled.ts";
import { Graph, DiGraph } from "../src/mobject/graph.ts";
import { Axes, NumberLine, NumberPlane } from "../src/mobject/coordinate_systems.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Table } from "../src/mobject/table.ts";
import { Flash, Wiggle, Circumscribe, FocusOn } from "../src/animation/extra.ts";
import { ApplyWave } from "../src/animation/indication_extra.ts";
import { config } from "../src/_config.ts";
import { linear } from "../src/animation/rate_functions.ts";

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const nearPt = (a: number[], b: number[], eps = 1e-6) => assert.ok(V.distance(a, [b[0], b[1], b[2] ?? 0]) < eps, `${a} vs ${b}`);
const hex = (c: any) => c.toHex().toLowerCase();
const rect = (width: number, height: number) => new Rectangle({ width, height });
const shaftEnd = (m: any): number[] => m.points[m.points.length - 1];

// --- #127 --------------------------------------------------------------------

test("Arrow: the shaft stops at the tip's base; getEnd is the tip's point", () => {
  const a = new Arrow([0, 0, 0], [4, 0, 0]); // CE: buff 0.25, tip 0.35
  nearPt(a.points[0], [0.25, 0]);
  nearPt(shaftEnd(a), [3.4, 0]);
  nearPt(a.getStart(), [0.25, 0]);
  nearPt(a.getEnd(), [3.75, 0]);
  near(a.getLength(), 3.5);
  nearPt(shaftEnd(new Vector([2, 0, 0])), [2 - 0.35, 0]);
  nearPt(new Vector([2, 0, 0]).getEnd(), [2, 0]);
  // Live after transforms, and in a copy.
  const moved = a.copy().rotate(Math.PI / 2, { aboutPoint: V.ORIGIN }).shift([1, 0, 0]);
  nearPt(moved.getEnd(), [1, 3.75]);
  nearPt(shaftEnd(moved), [1, 3.4]);
  nearPt(a.getEnd(), [3.75, 0]);
  a.remove(a.tip);
  nearPt(a.getEnd(), [3.4, 0]);
});

test("Arrow: every tip shape's base, at any angle", () => {
  for (const [tipShape, length] of [[StealthTip, 0.35], [ArrowSquareTip, 0.35], [ArrowCircleTip, 0.35], [ArrowTriangleTip, 0.35]] as const) {
    const a = new Arrow([0, 0, 0], [3, 4, 0], { buff: 0, tipShape });
    nearPt(a.getEnd(), [3, 4], 1e-5);
    near(V.distance(shaftEnd(a), [3, 4, 0]), length, 1e-4);
    near(V.cross2d(V.sub(shaftEnd(a), [0, 0, 0]), [0.6, 0.8, 0]), 0, 1e-4);
  }
});

test("Arrow: a curved shaft keeps its shape, a zero-length or out-of-plane one is not cut", () => {
  const curved = new Arrow([-2, 0, 0], [2, 0, 0], { buff: 0, pathArc: Math.PI / 2 });
  nearPt(curved.getStart(), [-2, 0]);
  nearPt(curved.getEnd(), [2, 0]);
  near(V.distance(shaftEnd(curved), [2, 0, 0]), 0.35);
  assert.ok(curved.points.every((p) => p.every(Number.isFinite)));
  const dot = new Arrow([1, 1, 0], [1, 1, 0]);
  assert.ok(dot.getFamily().every((m: any) => m.points.every((p: number[]) => p.every(Number.isFinite))));
  nearPt(shaftEnd(new Arrow([0, 0, 0], [0, 3, 4], { buff: 0 })), [0, 3, 4]);
});

test("putStartAndEndOn moves the tips along", () => {
  const a = new Arrow([0, 0, 0], [4, 0, 0]);
  const tip = a.tip;
  a.putStartAndEndOn([0, 0, 0], [0, 1, 0]);
  assert.equal(a.tip, tip);
  nearPt(a.getEnd(), [0, 1]);
  nearPt(shaftEnd(a), [0, 0.65]); // the tip keeps its size (#133)
  const d = new DoubleArrow([0, 0, 0], [4, 0, 0]).putStartAndEndOn([0, 0, 0], [0, 4, 0]);
  nearPt(d.getStart(), [0, 0]); nearPt(d.getEnd(), [0, 4]);
  nearPt(d.points[0], [0, 0.35]); nearPt(shaftEnd(d), [0, 3.65]);
  // Built without a length, so the tips get their size here.
  const late = new DoubleArrow([0, 0, 0], [0, 0, 0]).putStartAndEndOn([0, 0, 0], [4, 0, 0]);
  nearPt(late.points[0], [0.35, 0]); nearPt(shaftEnd(late), [3.65, 0]);
  // Out of the plane the tip turns with the shaft, so the shaft can stop at its base.
  const up = new Arrow([0, 0, 0], [4, 0, 0]).putStartAndEndOn([0, 0, 0], [0, 0, 2]);
  near(V.distance(shaftEnd(up), [0, 0, 1.65]), 0);
});

test("a square tip is centred on the end and the shaft stops at its back edge", () => {
  const a = new Arrow([0, 0, 0], [3, 3, 0], { buff: 0, tipShape: ArrowSquareTip });
  nearPt(a.getEnd(), [3, 3]);
  const k = 3 - 0.35 / Math.SQRT2;
  nearPt(shaftEnd(a), [k, k]);
  a.putStartAndEndOn([0, 0, 0], [0, 2, 0]);
  nearPt(a.getEnd(), [0, 2]); nearPt(shaftEnd(a), [0, 1.65]);
  a.buildTip();
  assert.equal(a.submobjects.length, 1);
  nearPt(shaftEnd(a), [0, 1.65]);
});

test("become keeps the tips attached", () => {
  const a = new Arrow([0, 0, 0], [4, 0, 0]).become(new Arrow([0, 0, 0], [0, 4, 0]));
  nearPt(a.getEnd(), [0, 3.75]);
  assert.equal(a.tip, a.submobjects[0]);
  const d = new DoubleArrow([0, 0, 0], [4, 0, 0]).become(new DoubleArrow([0, 0, 0], [0, 4, 0]));
  nearPt(d.getStart(), [0, 0.25]); nearPt(d.getEnd(), [0, 3.75]);
  nearPt(d.putStartAndEndOn([0, 0, 0], [1, 0, 0]).getEnd(), [1, 0]);
});

test("DoubleArrow: CE's default buff and a shaft between the tip bases; buff 0 for the old length", () => {
  const d = new DoubleArrow([-2, 0, 0], [2, 0, 0]);
  nearPt(d.getStart(), [-1.75, 0]); nearPt(d.getEnd(), [1.75, 0]);
  nearPt(d.points[0], [-1.4, 0]); nearPt(shaftEnd(d), [1.4, 0]);
  nearPt(d.tipStart.points[0], [-1.75, 0]); nearPt(d.tipEnd.points[0], [1.75, 0]);
  const old = new DoubleArrow([-2, 0, 0], [2, 0, 0], { buff: 0 });
  nearPt(old.getStart(), [-2, 0]); nearPt(old.getEnd(), [2, 0]);
  nearPt(shaftEnd(old), [1.65, 0]);
  nearPt(new DoubleArrow([0, 0, 0], [0.4, 0, 0]).getEnd(), [0.4, 0]); // shorter than 2 * buff: not trimmed
  const options = new (DoubleArrow as any)({ start: [-2, 0, 0], end: [2, 0, 0], buff: 0.5 });
  nearPt(options.getEnd(), [1.5, 0]);
  const copy = d.copy().shift([0, 1, 0]);
  nearPt(copy.getEnd(), [1.75, 1]); nearPt(d.getEnd(), [1.75, 0]);
});

test("Axes tips: the axis still ends at the last value", () => {
  const ax = new Axes({ xRange: [0, 5, 1], yRange: [0, 3, 1] });
  nearPt(ax.c2p(5, 0), ax.xAxis.axisLine.getEnd());
  near(ax.c2p(5, 0)[0] - shaftEnd(ax.xAxis.axisLine)[0], 0.35);
  near(ax.c2p(2, 0)[0] - ax.c2p(1, 0)[0], ax.xLength / 5);
});

test("LabeledArrow: the label is measured to the tip's point", () => {
  const l = new LabeledArrow([-2, 0, 0], [2, 0, 0], { label: "a", labelPosition: 0.75 });
  nearPt(l.label.getCenter(), [-1.75 + 0.75 * 3.5, 0]);
});

test("directed graph edges keep their tips on the vertices when these move", () => {
  const g = new DiGraph(["a", "b"], [["a", "b"]], { layout_config: { positions: { a: [0, 0, 0], b: [4, 0, 0] } }, edge_config: { buff: 0 } } as any);
  const edge = [...g.edges.values()][0] as any;
  for (const to of [[0, 4, 0], [3, 0, 0]]) {
    (g.vertices.get("b") as any).moveTo(to);
    g.updateEdges();
    const [a, b] = ["a", "b"].map((k) => (g.vertices.get(k) as any).getCenter());
    for (const [point, middle] of [[edge.getStart(), a], [edge.getEnd(), b]]) assert.ok(Math.abs(V.distance(point, middle) - 0.08) < 1e-3); // on the outline of the dot
    near(V.distance(shaftEnd(edge), edge.getEnd()), 0.35);
    assert.equal(edge.submobjects.length, 1);
  }
  assert.ok(Graph);
});

// --- #128 --------------------------------------------------------------------

test("NumberLine runs from -7 to 7; NumberPlane has 2 wide grid lines and no axis ticks", () => {
  const n = new NumberLine();
  assert.deepEqual([n.xMin, n.xMax, n.xStep], [-7, 7, 1]);
  near(n.length, 14);
  const p = new NumberPlane();
  assert.ok(p.backgroundLines.submobjects.every((l: any) => l.strokeWidth === 2));
  assert.equal(p.fadedLines.submobjects.length, 0); // CE's faded_line_ratio is 1
  assert.equal(p.xAxis.includeTicks || p.yAxis.includeTicks, false);
  assert.equal(new NumberPlane({ axisConfig: { includeTicks: true } }).xAxis.includeTicks, true);
  assert.equal(new NumberPlane({ yAxisConfig: { includeTicks: true } }).yAxis.includeTicks, true);
  assert.equal(new Axes().xAxis.includeTicks, true, "Axes keeps its ticks");
});

// --- #134 --------------------------------------------------------------------

test("arrangeInGrid: every column and row has its own size", () => {
  const g = new VGroup(rect(1, 1), rect(3, 0.5), rect(0.5, 2), rect(2, 1)).arrangeInGrid({ cols: 2, buff: [0.5, 0.25] });
  // Columns 1 and 3 wide, rows 1 and 2 high: 4.5 x 3.25 in all, centred.
  const want = [[-1.75, 1.125], [0.75, 1.125], [-1.75, -0.625], [0.75, -0.625]];
  g.submobjects.forEach((m, i) => nearPt(m.getCenter(), want[i]));

  const sized = new VGroup(rect(1, 1), rect(1, 1)).arrangeInGrid({ colWidths: [2, 4], buff: 0 });
  near(sized.submobjects[1].getCenter()[0] - sized.submobjects[0].getCenter()[0], 3); // half of each column
  assert.throws(() => new VGroup(rect(1, 1), rect(1, 1), rect(1, 1)).arrangeInGrid({ rows: 1, cols: 2 }), RangeError);
  assert.throws(() => new VGroup(rect(1, 1), rect(1, 1)).arrangeInGrid({ cols: 2, colWidths: [1] }), RangeError);
});

test("arrangeInGrid: equal members are placed as before", () => {
  const make = () => new VGroup(...Array.from({ length: 7 }, () => new Square({ side: 1 })));
  const a = make().arrangeInGrid({ cols: 3 }), b = make().arrangeInGrid({ cols: 3, uniformCells: true });
  a.submobjects.forEach((m, i) => nearPt(m.getCenter(), b.submobjects[i].getCenter(), 1e-9));
});

test("Table keeps its equal cells", async () => {
  await initMathTex();
  const t = new Table([["1", "123456"], ["2", "3"], ["4", "5"]]) as any;
  const [a, b, c, , e] = t.elements.map((m: any) => m.getCenter());
  near(a[1] - c[1], c[1] - e[1], 1e-6);
  assert.ok(b[0] > a[0]);
});

test("setColorByGradient: a group in sequence, one shape smoothly", async () => {
  const g = new VGroup(new Square(), new Square(), new Square()).setColorByGradient("#ff0000", "#0000ff");
  assert.deepEqual(g.submobjects.map((m: any) => hex(m.strokeColor)), ["#ff0000", "#800080", "#0000ff"]);
  assert.equal(g.gradientColors, undefined);
  const s = new Square().setColorByGradient("#ff0000", "#0000ff");
  assert.deepEqual(s.gradientColors!.map(hex), ["#ff0000", "#0000ff"]);
  await initMathTex();
  const tex = new MathTex("x+y").setColorByGradient("#ff0000", "#0000ff") as any;
  const glyphs = tex.familyMembersWithPoints();
  assert.equal(hex(glyphs[0].fillColor), "#ff0000");
  assert.equal(hex(glyphs[glyphs.length - 1].fillColor), "#0000ff");
});

// --- #143 --------------------------------------------------------------------

test("indication defaults are CE's", () => {
  const f = new Flash([0, 0, 0]);
  const ray = f.lines.submobjects[0] as any;
  assert.equal(hex(ray.strokeColor), "#ffff00");
  assert.equal(ray.strokeWidth, 3);
  nearPt(ray.getStart(), [0.1, 0]); nearPt(ray.getEnd(), [0.3, 0]);
  assert.equal(f.lines.submobjects.length, 12);
  assert.equal(f.timeWidth, 1);
  assert.equal(f.runTime, 1);

  for (const A of [Wiggle, ApplyWave, FocusOn] as any[]) {
    assert.equal(new A(new Square()).runTime, 2, A.name);
    assert.equal(new A(new Square(), { runTime: 0.5 }).runTime, 0.5, A.name);
    assert.equal(new A(new Square(), { runTime: undefined }).runTime, 2, A.name);
  }
  const w = new ApplyWave(new Square());
  assert.equal(w.ripples, 1);
  assert.ok(w.waveFunc);
  assert.equal(new ApplyWave(new Square(), { wavelength: 1 }).waveFunc, null);

  const c = new Circumscribe(rect(2, 1), { rateFunc: linear });
  assert.deepEqual([c.fadeOut, c.fadeIn, c.timeWidth, c.runTime], [false, false, 0.3, 1]);
  c.begin();
  c.interpolate(0.5);
  near(c.rect.strokeStart, 0.35); near(c.rect.strokeEnd, 0.65);
});

// --- #149 --------------------------------------------------------------------

test("a single corner radius draws arcs everywhere", () => {
  const poly = new Polygram([[[2, 2, 0], [-2, 2, 0], [-2, -2, 0], [2, -2, 0]]]).roundCorners(1);
  const rr = new RoundedRectangle({ width: 4, height: 4, cornerRadius: 1 });
  const sr = new SurroundingRectangle(new Square({ side: 3 }), { buff: 0.5, cornerRadius: 1 }) as any;
  for (const m of [poly, rr, sr]) {
    assert.equal(m.getNumCurves(), 8);
    let worst = 0;
    for (let i = 0; i <= 1000; i++) {
      const p = m.pointFromProportion(i / 1000);
      if (p[0] > 1 && p[1] > 1) worst = Math.max(worst, Math.abs(V.distance(p, [1, 1, 0]) - 1));
    }
    assert.ok(worst < 3e-4, `${worst}`);
    assert.equal(m._straightPath, false);
  }
  assert.equal(new RoundedRectangle({ cornerRadius: 0 }).getNumCurves(), 4);
});

// --- #157 --------------------------------------------------------------------

test("BackgroundRectangle takes config.background", () => {
  const target = new Line([0, 0, 0], [1, 1, 0]);
  assert.equal(hex(new BackgroundRectangle(target).fillColor), "#000000", "unchanged on the default black background");
  const saved = config.background;
  config.background = "#123456";
  try {
    assert.equal(hex(new BackgroundRectangle(target).fillColor), "#123456");
    assert.equal(hex(new BackgroundRectangle(target, { color: undefined }).fillColor), "#123456");
    assert.equal(hex(new BackgroundRectangle(target, { color: "#000000" }).fillColor), "#000000");
    assert.equal(hex((new VGroup(target).addBackgroundRectangle().backgroundRectangle as any).fillColor), "#123456");
  } finally {
    config.background = saved;
  }
});
