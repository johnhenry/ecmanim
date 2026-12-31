// #132: DashedVMobject, CurvesAsSubmobjects, Polyline, SmallDot, TangentialArc,
// ArcPolygon, ArcPolygonFromArcs, Label and LabeledPolygram. The "CE" numbers
// are printed by Manim CE 0.22.1.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DashedVMobject, CurvesAsSubmobjects, Polyline, SmallDot, Dot, TangentialArc, ArcBetweenPoints, ArcPolygon,
  ArcPolygonFromArcs, Label, LabeledPolygram, LabeledLine, polylabel, Circle, Arc, Line, Polygon, Annulus, Arrow, CurvedDoubleArrow,
  DoubleArrow, VMobject, FunctionGraph, Text, BLUE, RED,
} from "../src/node.ts";

type P = number[];
const near = (a: P, b: P, eps = 1e-6, msg = "") =>
  assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0)) <= eps, `${msg} ${a} vs ${b}`);
const ends = (m: any): P[][] => m.submobjects.map((d: any) => [d.points[0], d.points[d.points.length - 1]]);
const lengths = (m: any): number[] => m.submobjects.map((d: any) => d.getArcLength(64));

// --- DashedVMobject --------------------------------------------------------------------

test("DashedVMobject: a closed outline has as many gaps as dashes, an open one ends with a dash", () => {
  const circle = new DashedVMobject(new Circle({ radius: 1 }), { numDashes: 4 });
  assert.equal(circle.submobjects.length, 4);
  assert.equal(circle.points.length, 0);
  ends(circle).forEach(([from, to], i) => {
    near(from, [Math.cos((i * Math.PI) / 2), Math.sin((i * Math.PI) / 2), 0], 1e-3);
    near(to, [Math.cos(((i + 0.5) * Math.PI) / 2), Math.sin(((i + 0.5) * Math.PI) / 2), 0], 1e-3);
  });
  // 3 dashes and 2 gaps of 0.5 and 0.75 on a line of 3.
  const line = new DashedVMobject(new Line([-1, 0, 0], [2, 0, 0]), { numDashes: 3 });
  assert.deepEqual(ends(line).map((d) => d.map((p) => +p[0].toFixed(9))), [[-1, -0.5], [0.25, 0.75], [1.5, 2]]);
  assert.equal(new DashedVMobject(new Circle()).submobjects.length, 15);
  assert.equal(new DashedVMobject(new Circle(), { numDashes: 0 }).submobjects.length, 0);
  assert.equal(new DashedVMobject(new VMobject()).submobjects.length, 0);
});

test("DashedVMobject: dashes are equally long, or with equalLengths: false equal parts of the parameter", () => {
  const triangle = () => new Polygon([[0, 0, 0], [3, 0, 0], [0, 1, 0]]);
  const even = lengths(new DashedVMobject(triangle(), { numDashes: 6 }));
  for (const l of even) assert.ok(Math.abs(l - (4 + Math.sqrt(10)) / 12) < 1e-6, String(l));
  // CE splits by curve: two dashes on each side.
  const uneven = lengths(new DashedVMobject(triangle(), { numDashes: 6, equalLengths: false }));
  [0.75, 0.75, Math.sqrt(10) / 4, Math.sqrt(10) / 4, 0.25, 0.25].forEach((l, i) => assert.ok(Math.abs(uneven[i] - l) < 1e-6));
  // A curve whose parameter runs unevenly.
  const cubic = lengths(new DashedVMobject(new FunctionGraph((x: number) => x ** 5, { xRange: [-1, 1] }), { numDashes: 6 }));
  assert.ok(Math.max(...cubic) - Math.min(...cubic) < 0.01, String(cubic));
});

test("DashedVMobject: dashOffset moves the dashes along; the ends match CE", () => {
  const at = (m: any) => ends(m).map((d) => d.map((p) => p.slice(0, 2).map((v) => +v.toFixed(2) + 0)));
  // A closed outline: the last dash runs over the start as one stroke.
  const circle = new DashedVMobject(new Circle({ radius: 1 }), { numDashes: 2, dashOffset: 0.75 });
  assert.deepEqual(at(circle), [[[-0.71, 0.71], [-0.71, -0.71]], [[0.71, -0.71], [0.71, 0.71]]]);
  assert.equal((circle.submobjects[1] as VMobject).getSubpaths().length, 1);
  // An open one: what leaves at the end comes in at the start.
  const line = new DashedVMobject(new Line([0, 0, 0], [3, 0, 0]), { numDashes: 2, dashedRatio: 0.5, dashOffset: 0.95 });
  assert.deepEqual(at(line).flat().map((p) => p[0]).sort((a, b) => a - b), [0, 0.64, 2.14, 2.89].map((v) => v));
  const same = (offset: number) => at(new DashedVMobject(new Circle(), { dashOffset: offset }));
  assert.deepEqual(same(-0.25), same(0.75));
  assert.deepEqual(same(2), same(0));
});

test("DashedVMobject: a dash does not bridge the gap between two outlines", () => {
  const ring = new Annulus({ innerRadius: 1, outerRadius: 2 });
  const dashed = new DashedVMobject(ring, { numDashes: 7, dashedRatio: 0.8 });
  for (const d of dashed.submobjects as VMobject[]) {
    for (const sp of d.getSubpaths()) {
      for (let i = 0; i < sp.length; i += 3) {
        const r = Math.hypot(sp[i][0], sp[i][1]);
        assert.ok(Math.abs(r - 1) < 1e-2 || Math.abs(r - 2) < 1e-2, String(r));
      }
      const [a, b] = [sp[0], sp[sp.length - 1]].map((p) => Math.hypot(p[0], p[1]));
      assert.ok(Math.abs(a - b) < 1e-2, "one subpath stays on one ring");
    }
  }
  assert.ok(Math.abs(lengths(dashed).length - 7) === 0);
});

test("DashedVMobject: takes the stroke, not the fill, and leaves the original alone", () => {
  const src = new Circle({ color: BLUE, strokeWidth: 7, fillOpacity: 1, lineCap: "butt" });
  const before = JSON.stringify([src.points, src.submobjects.length, src.fillOpacity]);
  const dash = new DashedVMobject(src).submobjects[0] as VMobject;
  assert.equal(dash.strokeColor.toHex(), src.strokeColor.toHex());
  assert.deepEqual([dash.strokeWidth, dash.lineCap, dash.fillOpacity], [7, "butt", 0]);
  assert.equal(JSON.stringify([src.points, src.submobjects.length, src.fillOpacity]), before);
  const styled = new DashedVMobject(src, { color: RED, strokeWidth: 2 }).submobjects[0] as VMobject;
  assert.deepEqual([styled.strokeColor.toHex(), styled.strokeWidth], [new VMobject({ color: RED }).strokeColor.toHex(), 2]);
});

test("DashedVMobject: an arrow's tips come along once", () => {
  for (const [arrow, tips] of [
    [new Arrow([0, 0, 0], [3, 0, 0]), 1], [new DoubleArrow([0, 0, 0], [3, 0, 0]), 2], [new CurvedDoubleArrow([0, 0, 0], [3, 0, 0]), 2],
  ] as Array<[any, number]>) {
    const dashed = new DashedVMobject(arrow, { numDashes: 5 });
    assert.equal(dashed.submobjects.length, 5 + tips);
    assert.equal(arrow.submobjects.length, tips);
    const tip = dashed.submobjects[5] as VMobject;
    assert.ok(!arrow.submobjects.includes(tip));
    assert.ok(arrow.submobjects.some((t: any) => JSON.stringify(t.points) === JSON.stringify(tip.points)));
  }
});

// --- CurvesAsSubmobjects, Polyline, SmallDot --------------------------------------------

test("CurvesAsSubmobjects: one submobject per curve, measured by length", () => {
  const m = new CurvesAsSubmobjects(new Polygon([[0, 0, 0], [3, 0, 0], [0, 1, 0]], { color: RED, strokeWidth: 3 }));
  assert.equal(m.submobjects.length, 3);
  assert.equal((m.submobjects[1] as VMobject).strokeWidth, 3);
  // By length, the middle is on the long side; by curve it would be halfway along it.
  const half = (4 + Math.sqrt(10)) / 2 - 3;
  near(m.pointFromProportion(0.5), [3 - (3 * half) / Math.sqrt(10), half / Math.sqrt(10), 0], 1e-9);
  near(m.pointFromProportion(0), [0, 0, 0]);
  near(m.pointFromProportion(1), [0, 0, 0]);
  assert.throws(() => m.pointFromProportion(1.1), /between 0 and 1/);
  assert.throws(() => new CurvesAsSubmobjects(new VMobject()).pointFromProportion(0.5), /no curves/);
  m.setSubmobjectColorsByGradient(BLUE, RED);
  assert.equal(new Set((m.submobjects as VMobject[]).map((s) => s.strokeColor.toHex())).size, 3);
});

test("CurvesAsSubmobjects takes an outline of more curves than a call takes arguments", () => {
  const long = new VMobject();
  long.setPointsAsCorners(Array.from({ length: 130_001 }, (_, i) => [i / 1000, i % 2, 0]));
  assert.equal(new CurvesAsSubmobjects(long).submobjects.length, 130_000);
});

test("Polyline is open and unfilled; SmallDot is a Dot of radius 0.04", () => {
  const line = new Polyline([[0, 0, 0], [1, 1, 0], [2, 0, 0]], { color: BLUE });
  assert.equal(line.getNumCurves(), 2);
  near(line.points[line.points.length - 1], [2, 0, 0]);
  assert.equal(line.fillOpacity, 0);
  assert.equal(new Polyline().points.length, 0);
  const dot = new SmallDot({ point: [1, 2, 0], color: RED });
  assert.ok(dot instanceof Dot && Math.abs(dot.getWidth() - 0.08) < 1e-3);
  near(dot.getCenter(), [1, 2, 0]);
  assert.ok(Math.abs(new SmallDot({ radius: 0.1 }).getWidth() - 0.2) < 1e-3);
});

// --- arcs -------------------------------------------------------------------------------

test("TangentialArc: all four corners start and end where CE's do, and touch both lines", () => {
  const deg = Math.PI / 180, about = { aboutPoint: [0, 0, 0] };
  const line1 = new Line([-3, 0, 0], [3, 0, 0]).rotate(31 * deg, about);
  const line2 = new Line([0, 3, 0], [0, -3, 0]).rotate(12 * deg, about);
  const ce: Array<[[number, number], P, P, P]> = [
    [[1, 1], [1.3756758606, 0.8265894492], [0.3336794275, -1.5698382817], [0.4711263618, -0.2048515723]],
    [[1, -1], [-0.6558332408, 3.0854528113], [2.7038345294, 1.6246276891], [0.6478134558, 1.4898689483]],
    [[-1, 1], [0.6558332408, -3.0854528113], [-2.7038345294, -1.6246276891], [-0.6478134558, -1.4898689483]],
    [[-1, -1], [-1.3756758606, -0.8265894492], [-0.3336794275, 1.5698382817], [-0.4711263618, 0.2048515723]],
  ];
  for (const [corner, start, end, middle] of ce) {
    const arc = new TangentialArc(line1, line2, { radius: 2.25, corner, color: RED });
    near(arc.getStart(), start, 1e-6, String(corner));
    near(arc.getEnd(), end, 1e-6, String(corner));
    near(arc.pointFromProportion(0.5), middle, 1e-6, String(corner));
    assert.equal(arc.radius, 2.25);
  }
  // corner [1, 1] is the default.
  near(new TangentialArc(line1, line2, { radius: 2.25 }).getStart(), ce[0][1]);
  assert.throws(() => new TangentialArc(line1, line1, { radius: 1 }), /parallel/);
  assert.throws(() => new TangentialArc(line1, line2, { radius: 0 }), /radius/);
});

test("ArcBetweenPoints: a negative radius bends the other way, as in CE", () => {
  const [a, b] = [[0, 0, 0], [2, 0, 0]];
  const out = new ArcBetweenPoints(a, b, undefined, 2), back = new ArcBetweenPoints(a, b, undefined, -2);
  const sagitta = 2 - Math.sqrt(3);
  near(out.pointFromProportion(0.5), [1, -sagitta, 0], 1e-6);
  near(back.pointFromProportion(0.5), [1, sagitta, 0], 1e-6);
  assert.equal(back.radius, 2);
});

test("ArcPolygon: arcs between the vertices, as one closed outline and as submobjects", () => {
  const [a, b, c] = [[0, 0, 0], [2, 0, 0], [0, 2, 0]];
  const p = new ArcPolygon([a, b, c], { radius: 2, color: RED });
  assert.equal(p.arcs.length, 3);
  assert.deepEqual(p.submobjects, p.arcs);
  assert.equal(p.getSubpaths().length, 1);
  near(p.points[0], a);
  near(p.points[p.points.length - 1], a);
  assert.equal(p.arcs[0].radius, 2);
  // As in CE the arcs have their own style: white and unfilled unless arcConfig says so.
  assert.equal(p.arcs[0].strokeColor.toHex(), new VMobject().strokeColor.toHex());
  near(new ArcPolygon([a, b, c]).arcs[1].points[0], b);
  const each = new ArcPolygon([a, b, c], { arcConfig: [{ radius: 1.7, color: RED }, { angle: 0.3 }, { radius: 1 }] });
  assert.deepEqual([each.arcs[0].radius, each.arcs[2].radius], [1.7, 1]);
  assert.equal(new ArcPolygon([a, b, c], { arcConfig: { radius: 3, strokeWidth: 0 } }).arcs[2].strokeWidth, 0);
  assert.throws(() => new ArcPolygon([a, b, c], { arcConfig: [{}] }), /1 entries for 3 sides/);
  p.shift([1, 0, 0]);
  near(p.arcs[0].points[0], [1, 0, 0]);
});

test("ArcPolygonFromArcs: gaps are closed with straight lines", () => {
  const [a, b, c] = [[-1, 0, 0], [1, 0, 0], [0, Math.sqrt(3), 0]];
  const side = (p: P, q: P) => new ArcBetweenPoints(p, q, undefined, 2, { strokeWidth: 0 });
  const reuleaux = new ArcPolygonFromArcs([side(a, b), side(b, c), side(c, a)], { fillOpacity: 1 });
  assert.equal(reuleaux.getSubpaths().length, 1);
  assert.equal(reuleaux.getNumCurves(), 3 * reuleaux.arcs[0].getNumCurves(), "no lines where the arcs meet");
  const half = new ArcPolygonFromArcs([new Arc({ angle: Math.PI })]);
  assert.equal(half.getSubpaths().length, 1);
  near(half.points[half.points.length - 1], [1, 0, 0]);
  assert.ok(half.getNumCurves() > half.arcs[0].getNumCurves());
  assert.throws(() => new ArcPolygonFromArcs([new Line() as any]), /takes Arc/);
});

// --- labels -----------------------------------------------------------------------------

// The polygon of CE's LabeledPolygram example: an outline and two holes.
const RINGS = [
  [[-3.8, -2.4, 0], [-2.4, -2.5, 0], [-1.3, -1.6, 0], [-0.2, -1.7, 0], [1.7, -2.5, 0], [2.9, -2.6, 0], [3.5, -1.5, 0],
    [4.9, -1.4, 0], [4.5, 0.2, 0], [4.7, 1.6, 0], [3.5, 2.4, 0], [1.1, 2.5, 0], [-0.1, 0.9, 0], [-1.2, 0.5, 0],
    [-1.6, 0.7, 0], [-1.4, 1.9, 0], [-2.6, 2.6, 0], [-4.4, 1.2, 0], [-4.9, -0.8, 0], [-3.8, -2.4, 0]],
  [[0.2, -1.2, 0], [0.9, -1.2, 0], [1.4, -2.0, 0], [2.1, -1.6, 0], [2.2, -0.5, 0], [1.4, 0.0, 0], [0.4, -0.2, 0], [0.2, -1.2, 0]],
  [[-2.7, 1.4, 0], [-2.3, 1.7, 0], [-2.8, 1.9, 0], [-2.7, 1.4, 0]],
];

test("polylabel: CE's example, an open ring, and the precision asked for", () => {
  const found = polylabel(RINGS, 0.01);
  near(found.point, [-2.88398437, -0.56367188, 0], 0.02);
  assert.ok(Math.abs(found.distance - 1.795168) < 0.01);
  const fine = polylabel(RINGS, 1e-5);
  assert.ok(fine.distance >= found.distance);
  const open = polylabel([[[0, 0, 0], [4, 0, 0], [4, 2, 0], [0, 2, 0]]], 1e-4);
  assert.ok(Math.abs(open.distance - 1) < 1e-4);
});

test("polylabel ends for flat, long and unreachable input", () => {
  assert.equal(polylabel([[[0, 0, 0], [1, 0, 0]]]).distance, 0);
  const strip = polylabel([[[0, 0, 0], [1e9, 0, 0], [1e9, 1, 0], [0, 1, 0]]], 0.01);
  assert.equal(strip.point.length, 3);
  assert.ok(polylabel(RINGS, 1e-300).distance > 1.79);
  assert.throws(() => polylabel(RINGS, 0), /precision/);
  assert.throws(() => polylabel([]), /finite/);
  assert.throws(() => polylabel([[[0, 0, 0], [NaN, 1, 0], [Infinity, 0, 0]]]), /finite/);
});

test("Label: a box, the text and an outline; a mobject is used as it is", () => {
  const label = new Label("0.5", { boxConfig: { color: BLUE }, labelConfig: { fontSize: 0.6 } });
  assert.ok(label.renderedLabel instanceof Text);
  assert.deepEqual(label.submobjects, [label.backgroundRect, label.renderedLabel, label.frame]);
  assert.deepEqual([label.backgroundRect.fillOpacity, label.backgroundRect.strokeWidth, label.frame.strokeWidth], [1, 0.5, 0.5]);
  assert.ok(Math.abs(label.frame.getWidth() - label.renderedLabel.getWidth() - 0.1) < 1e-9);
  const circle = new Circle();
  assert.equal(new Label(circle).renderedLabel, circle);
  // LabeledLine still has no outline unless asked.
  assert.equal(new LabeledLine([0, 0, 0], [1, 0, 0], { label: "a" }).labelFrame, undefined);
});

test("LabeledPolygram: the label sits at the pole, with the largest circle that fits", () => {
  const p = new LabeledPolygram(RINGS, { label: "Pole", color: RED });
  near(p.pole, [-2.88398437, -0.56367188, 0], 0.02);
  near(p.label.getCenter(), p.pole, 1e-9);
  assert.ok(Math.abs(p.radius - 1.795168) < 0.01);
  assert.equal(p.getSubpaths().length, 3);
  assert.equal(p.strokeColor.toHex(), new VMobject({ color: RED }).strokeColor.toHex());
});
