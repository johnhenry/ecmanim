// The new, opt-in parts of the Manim CE parity batch: #128, #134, #143, #149, #157.
// Expected numbers follow CE at 3e19ee0.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../src/core/math/vector.ts";
import { Rectangle, Circle, Square, Line, Dot, Polygon } from "../src/mobject/geometry.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { RasterText } from "../src/mobject/text/Text.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Polygram, RoundedRectangle } from "../src/mobject/polygram.ts";
import { SurroundingRectangle, BackgroundRectangle, Cross } from "../src/mobject/shape_matchers.ts";
import { LabeledLine, LabeledArrow } from "../src/mobject/labeled.ts";
import { NumberPlane } from "../src/mobject/coordinate_systems.ts";
import { Flash, Wiggle, Circumscribe } from "../src/animation/extra.ts";
import { ApplyWave } from "../src/animation/indication_extra.ts";
import { smooth, linear } from "../src/animation/rate_functions.ts";
import { PURE_YELLOW, YELLOW } from "../src/core/color.ts";

const near = (a: number, b: number, eps = 1e-6, msg = "") => assert.ok(Math.abs(a - b) < eps, `${msg} ${a} vs ${b}`);
const nearPt = (a: number[], b: number[], eps = 1e-6) => assert.ok(V.distance(a, [b[0], b[1], b[2] ?? 0]) < eps, `${a} vs ${b}`);
const rect = (width: number, height: number) => new Rectangle({ width, height });
const hex = (c: any) => c.toHex().toLowerCase();

// --- #134 arrangeInGrid ------------------------------------------------------

const squares = (n: number) => new VGroup(...Array.from({ length: n }, () => new Square({ side: 1 })));
/** The members' cell as [column, row from the top], in member order. */
const cells = (g: any) => {
  const xs = [...new Set(g.submobjects.map((m: any) => m.getCenter()[0].toFixed(3)))].map(Number).sort((a: any, b: any) => a - b);
  const ys = [...new Set(g.submobjects.map((m: any) => m.getCenter()[1].toFixed(3)))].map(Number).sort((a: any, b: any) => b - a);
  const at = (list: any[], v: number) => list.findIndex((x) => Math.abs(x - v) < 1e-2);
  return g.submobjects.map((m: any) => `${at(xs, m.getCenter()[0])}${at(ys, m.getCenter()[1])}`).join(" ");
};

test("arrangeInGrid: all eight flow orders (CE's mapper)", () => {
  const want: Record<string, string> = {
    rd: "00 10 20 01 11 21", dr: "00 01 10 11 20 21",
    ld: "20 10 00 21 11 01", dl: "20 21 10 11 00 01",
    ru: "01 11 21 00 10 20", ur: "01 00 11 10 21 20",
    lu: "21 11 01 20 10 00", ul: "21 20 11 10 01 00",
  };
  for (const [flowOrder, order] of Object.entries(want)) {
    assert.equal(cells(squares(6).arrangeInGrid({ rows: 2, cols: 3, flowOrder })), order, flowOrder);
  }
});

test("arrangeInGrid: column, row and cell alignments", () => {
  const g = new VGroup(rect(1, 1), rect(3, 3), rect(1, 1), rect(3, 3)).arrangeInGrid({ colAlignments: "lr", rowAlignments: "ud" });
  const [a, b, c, d] = g.submobjects as any[];
  // Cells are 3 x 3 (the widest and tallest member), so the big members fill theirs.
  near(a.getLeft()[0], g.getLeft()[0]);
  near(a.getTop()[1], b.getTop()[1]);
  near(c.getLeft()[0], a.getLeft()[0]);
  near(c.getBottom()[1], d.getBottom()[1]);

  const corner = new VGroup(rect(1, 1), rect(3, 3)).arrangeInGrid({ rows: 1, cellAlignment: V.UL });
  near(corner.submobjects[0].getTop()[1], corner.submobjects[1].getTop()[1]);
  near(corner.submobjects[0].getLeft()[0], corner.submobjects[1].getLeft()[0] - 3.25);

  // The letters win over cellAlignment, and give the grid's size.
  const both = new VGroup(rect(1, 1), rect(1, 3)).arrangeInGrid({ rowAlignments: "d", cellAlignment: V.UP });
  near(both.submobjects[0].getBottom()[1], both.submobjects[1].getBottom()[1]);
  assert.equal(cells(squares(6).arrangeInGrid({ colAlignments: "lc" })), "00 10 01 11 02 12");
  assert.throws(() => squares(4).arrangeInGrid({ cols: 2, colAlignments: "lcr" }), RangeError);
  assert.throws(() => squares(4).arrangeInGrid({ cols: 2, colAlignments: "lx" }), RangeError);
});

test("getGrid passes the alignment options through", () => {
  assert.equal(cells(new Square().getGrid(2, 3, { flowOrder: "ul", cellAlignment: V.UL })), "21 20 11 10 01 00");
});

// --- #134 colours ------------------------------------------------------------

test("setSubmobjectColorsByGradient colours family members in sequence", () => {
  const g = new VGroup(new Square(), new VGroup(new Square(), new Square()), new Square(), new Square());
  assert.equal(g.setSubmobjectColorsByGradient("#ff0000", "#0000ff"), g);
  const leaves = g.familyMembersWithPoints() as any[];
  assert.deepEqual(leaves.map((m) => hex(m.strokeColor)), ["#ff0000", "#bf0040", "#800080", "#4000bf", "#0000ff"]);
  assert.deepEqual(leaves.map((m) => hex(m.fillColor)), leaves.map((m) => hex(m.strokeColor)));
  assert.ok(leaves.every((m) => m.gradientColors === undefined));

  const three = new VGroup(new Dot(), new Dot(), new Dot()).setSubmobjectColorsByGradient("#ff0000", "#00ff00", "#0000ff");
  assert.deepEqual(three.submobjects.map((m: any) => hex(m.fillColor)), ["#ff0000", "#00ff00", "#0000ff"]);
  assert.equal(hex((new VGroup(new Dot()).setSubmobjectColorsByGradient("#123456").submobjects[0] as any).fillColor), "#123456");
  assert.throws(() => g.setSubmobjectColorsByGradient());
});

test("setSubmobjectColorsByGradient: a parent with points and raster text count, a member's old gradient goes", () => {
  const parent = new Square();
  const child = new Square();
  parent.add(child);
  child.setColorByGradient("#ffffff", "#000000");
  const text = new RasterText("a");
  new VGroup(parent, text).setSubmobjectColorsByGradient("#ff0000", "#00ff00", "#0000ff");
  assert.deepEqual([parent.strokeColor, child.strokeColor, (text as any).fillColor].map(hex), ["#ff0000", "#00ff00", "#0000ff"]);
  assert.equal(child.gradientColors, undefined);
});

test("radial gradient: by distance from the centre, clamped at the radius", () => {
  const dots = () => new VGroup(...[0, 1, 2, 3].map((x) => new Dot({ point: [x, 0, 0] })));
  const colours = (g: any) => g.submobjects.map((m: any) => hex(m.fillColor));
  const want = ["#ff0000", "#800080", "#0000ff", "#0000ff"];
  assert.deepEqual(colours(dots().setSubmobjectColorsByRadialGradient([0, 0, 0], 2, "#ff0000", "#0000ff")), want);
  assert.deepEqual(colours(dots().setColorsByRadialGradient([0, 0, 0], 2, "#ff0000", "#0000ff")), want);
  // Defaults: the group's own centre, radius 1, white to black.
  assert.deepEqual(colours(dots().setColorsByRadialGradient()), ["#000000", "#808080", "#808080", "#000000"]);
});

test("fadeTo moves each member's own colour; toOriginalColor resets the family", () => {
  const filled = new Square({ fillColor: "#ff0000", strokeColor: "#00ff00", fillOpacity: 1 });
  const outline = new Square({ strokeColor: "#00ff00" });
  const g = new VGroup(filled, outline).fadeTo("#0000ff", 0.5);
  assert.deepEqual([filled.fillColor, filled.strokeColor, outline.strokeColor].map(hex), ["#800080", "#800080", "#008080"]);
  assert.equal(g.submobjects.length, 2);

  const parent = new Square({ color: "#ff0000" });
  const child = new Square({ color: "#00ff00" });
  parent.add(child);
  parent.fadeTo("#0000ff", 1, false);
  assert.deepEqual([parent.strokeColor, child.strokeColor].map(hex), ["#0000ff", "#00ff00"]);
  parent.toOriginalColor();
  assert.equal(hex(child.strokeColor), "#0000ff");
});

// --- #149 corner radii -------------------------------------------------------

/** Largest distance error of the outline from the expected rounded box (corner centres at the inset corners). */
const arcError = (mob: any, centre: number[], r: number, inArc: (p: number[]) => boolean): number => {
  let worst = 0, seen = 0;
  for (let i = 0; i <= 2000; i++) {
    const p = mob.pointFromProportion(i / 2000);
    if (!inArc(p)) continue;
    seen++;
    worst = Math.max(worst, Math.abs(V.distance(p, centre) - r));
  }
  assert.ok(seen > 5, "sampled the arc");
  return worst;
};

test("VMobject.roundCorners draws true arcs tangent to both edges", () => {
  const sq = new Square({ side: 4 }).roundCorners(1) as any;
  near(sq.getWidth(), 4); near(sq.getHeight(), 4);
  assert.equal(sq.getNumCurves(), 8, "four arcs and four edges");
  assert.ok(V.equals(sq.points[0], sq.points[sq.points.length - 1], 1e-12), "closed");
  assert.ok(arcError(sq, [1, 1, 0], 1, (p) => p[0] > 1 && p[1] > 1) < 3e-4);
  // The circle constant: handles 0.5523 r along the edges.
  const [a0, h1, h2, a1] = sq.getAnchorsAndHandles().map((l: number[][]) => l[0]);
  nearPt(a0, [2, 1]); nearPt(h1, [2, 1 + 0.5522847]); nearPt(h2, [1 + 0.5522847, 2]); nearPt(a1, [1, 2]);
  assert.equal(sq._straightPath, false);
});

test("roundCorners: radius list order, zero, negative, repetition and clamping", () => {
  // CE hands radius[0] to the second vertex: UL, DL, DR, UR for a rectangle.
  const r = rect(8, 6).roundCorners([1, 0, 2, 0.5]) as any;
  const anchors: number[][] = r.getAnchors();
  const has = (p: number[]) => anchors.some((a) => V.distance(a, [p[0], p[1], 0]) < 1e-9);
  assert.ok(has([-3, 3]) && has([-4, 2]), "upper left 1");
  assert.ok(has([-4, -3]), "lower left stays sharp");
  assert.ok(has([2, -3]) && has([4, -1]), "lower right 2");
  assert.ok(has([4, 2.5]) && has([3.5, 3]), "upper right 0.5");

  const repeated = rect(8, 6).roundCorners([1, 0]) as any;
  assert.ok(repeated.getAnchors().some((a: number[]) => V.distance(a, [4, 3, 0]) < 1e-9));

  const scoop = new Square({ side: 4 }).roundCorners([-1]) as any;
  assert.ok(arcError(scoop, [2, 2, 0], 1, (p) => p[0] > 1.001 && p[1] > 1.001) < 3e-4, "bends inwards");

  const pill = rect(4, 2).roundCorners(50) as any;
  near(pill.getWidth(), 4); near(pill.getHeight(), 2);
  assert.ok(arcError(pill, [1, 0, 0], 1, (p) => p[0] > 1.001) < 3e-4, "at most half the shorter edge");
  assert.deepEqual((new Square().roundCorners(0) as any).points, new Square().points);
});

test("roundCorners: the turn sets the cut-off, and sharp turns take more than one cubic", () => {
  const tri = new Polygon([[0, 0, 0], [6, 0, 0], [3, 3 * Math.sqrt(3), 0]]).roundCorners(0.5) as any;
  const cut = 0.5 * Math.tan(Math.PI / 3);
  assert.ok(tri.getAnchors().some((a: number[]) => V.distance(a, [cut, 0, 0]) < 1e-9));
  assert.equal(tri.getNumCurves(), 9, "two cubics per 120 degree arc and three edges");
});

test("roundCorners on open, curved and tilted paths", () => {
  const open = new VMobject().setPointsAsCorners([[0, 0, 0], [2, 0, 0], [2, 2, 0]]).roundCorners([0.5]) as any;
  nearPt(open.points[0], [0, 0]); nearPt(open.points[open.points.length - 1], [2, 2]);
  assert.equal(open.getNumCurves(), 3);
  const circle = new Circle();
  assert.deepEqual((circle.copy().roundCorners(0.2) as any).points, circle.points);
  const flat = new Square({ side: 4 }).roundCorners(1).rotate(1, { axis: V.RIGHT }) as any;
  const tilted = new Square({ side: 4 }).rotate(1, { axis: V.RIGHT }).roundCorners(1) as any;
  flat.points.forEach((p: number[], i: number) => nearPt(tilted.points[i], p, 1e-9));
});

test("Polygram, RoundedRectangle and SurroundingRectangle take one radius per corner", () => {
  const poly = new Polygram([[[2, 2, 0], [-2, 2, 0], [-2, -2, 0], [2, -2, 0]]]).roundCorners([1]);
  assert.deepEqual(poly.points, (new Square({ side: 4 }).roundCorners(1) as any).points);
  assert.equal(poly.getVertices().length, 8);
  const rr = new RoundedRectangle({ width: 4, height: 4, cornerRadius: [1, 0, 0, 0] });
  assert.equal(rr.cornerRadius, 1);
  assert.deepEqual(rr.cornerRadii, [1, 0, 0, 0]);
  assert.equal(rr.getNumCurves(), 5);
  const sr = new SurroundingRectangle(new Square({ side: 2 }), { cornerRadius: [0.5, 0], buff: 1 }) as any;
  near(sr.getWidth(), 4);
  assert.equal(sr.getNumCurves(), 6);
  assert.equal(sr._straightPath, false, "the arcs are not flattened to chords");
});

// --- #157 shape matchers -----------------------------------------------------

test("SurroundingRectangle and BackgroundRectangle over several mobjects, buff as [x, y]", () => {
  const a = rect(2, 1).shift([-3, 0, 0]);
  const b = rect(1, 3).shift([2, 1, 0]);
  for (const R of [SurroundingRectangle, BackgroundRectangle]) {
    const r = new R([a, b], { buff: [0.5, 0.25] });
    near(r.getLeft()[0], -4.5); near(r.getRight()[0], 3);
    near(r.getBottom()[1], -0.75); near(r.getTop()[1], 2.75);
    assert.deepEqual([r.buff, r.buffY], [0.5, 0.25]);
  }
  const one = new SurroundingRectangle([a]);
  assert.deepEqual(one.points, new SurroundingRectangle(a).points);
  assert.equal(PURE_YELLOW, "#FFFF00"); // CE manim_colors.py
  assert.equal(hex(one.strokeColor), PURE_YELLOW.toLowerCase());
  assert.equal(PURE_YELLOW, YELLOW);
});

test("Cross strokeColor", () => {
  const c = new Cross(null, { strokeColor: "#00ff00" }) as any;
  assert.ok(c.submobjects.every((l: any) => hex(l.strokeColor) === "#00ff00"));
});

test("LabeledLine and LabeledArrow: mobject labels, labelConfig, boxConfig, frameConfig", async () => {
  await initMathTex();
  for (const L of [LabeledLine, LabeledArrow]) {
    const tex = new MathTex("x^2");
    const l = new L([-2, 0, 0], [2, 0, 0], {
      label: tex, frameFill: "#111111",
      boxConfig: { color: "#ff0000", fillOpacity: 1, buff: 0.2 },
      frameConfig: { color: "#00ff00" },
    });
    assert.equal(l.label as any, tex);
    nearPt(tex.getCenter(), [0, 0], 1e-6);
    assert.equal(hex(l.frame.fillColor), "#ff0000");
    assert.equal(l.frame.fillOpacity, 1);
    near(l.frame.getWidth(), tex.getWidth() + 0.4);
    assert.equal(hex(l.labelFrame!.strokeColor), "#00ff00");
    assert.equal(l.labelFrame!.strokeWidth, 0.5); // CE's default
    near(l.labelFrame!.getWidth(), tex.getWidth() + 0.1); // CE buff 0.05
    assert.deepEqual(l.submobjects.slice(-3), [l.frame, l.label, l.labelFrame]);
    assert.equal(l.copy().labelFrame!.constructor, SurroundingRectangle);

    const plain = new L([-2, 0, 0], [2, 0, 0], { label: "ab", fontSize: 0.3, labelConfig: { fontSize: 0.6, color: "#00ff00" } });
    near(plain.label.fontSize as number, 0.6);
    assert.equal(hex((plain.label as any).fillColor), "#00ff00");
    assert.equal(plain.labelFrame, undefined);
  }
});

// --- #128 faded lines --------------------------------------------------------

test("NumberPlane fadedLineRatio and fadedLineStyle", () => {
  const cfg = { xRange: [-2, 2, 1], yRange: [-1, 1, 1] };
  const plain = new NumberPlane(cfg);
  assert.equal(plain.fadedLines.submobjects.length, 0);
  assert.equal(plain.submobjects.length, 3);
  assert.equal(new NumberPlane({ ...cfg, fadedLineRatio: 0 }).fadedLines.submobjects.length, 0); // CE: 0 means none

  const p = new NumberPlane({ ...cfg, fadedLineRatio: 2, backgroundLineStyle: { strokeColor: "#ff0000", strokeWidth: 3, strokeOpacity: 0.8 } });
  assert.equal(p.submobjects[0], p.fadedLines, "behind the grid lines");
  const lines = p.fadedLines.submobjects as any[];
  assert.deepEqual(lines.map((l) => (l.getStart()[1] === l.getEnd()[1] ? `y${+l.getStart()[1].toFixed(6)}` : `x${+l.getStart()[0].toFixed(6)}`)), ["y-0.5", "y0.5", "x-1.5", "x-0.5", "x0.5", "x1.5"]);
  assert.ok(lines.every((l) => l.strokeWidth === 1.5 && l.strokeOpacity === 0.4 && hex(l.strokeColor) === "#ff0000"), "half the grid lines' numbers");

  const styled = new NumberPlane({ ...cfg, fadedLineRatio: 3, fadedLineStyle: { strokeColor: "#00ff00", strokeWidth: 1, strokeOpacity: 1 } });
  assert.equal(styled.fadedLines.submobjects.length, 4 + 8);
  assert.equal(hex((styled.fadedLines.submobjects[0] as any).strokeColor), "#00ff00");
});

// --- #143 indications --------------------------------------------------------

const at = (anim: any, alpha: number) => { anim.interpolate(alpha); return anim.mobject.getFamily().find((m: any) => m.points.length) as any; };

test("Flash lineStrokeWidth and timeWidth", () => {
  const f = new Flash([0, 0, 0], { lineStrokeWidth: 3, timeWidth: 1, rateFunc: linear, numLines: 4 });
  f.begin();
  assert.ok(f.lines.submobjects.every((l: any) => l.strokeWidth === 3));
  // CE ShowPassingFlash._get_bounds with time_width 1.
  for (const [alpha, lo, hi] of [[0, 0, 0], [0.25, 0, 0.5], [0.5, 0, 1], [0.75, 0.5, 1], [1, 1, 1]]) {
    const m = at(f, alpha);
    near(m.strokeStart, lo); near(m.strokeEnd, hi); assert.equal(m.strokeOpacity, 1);
  }
});

test("Wiggle scaleAboutPoint and rotateAboutPoint", () => {
  const sq = new Square({ side: 2 });
  const w = new Wiggle(sq, { scaleValue: 2, rotationAngle: 0, scaleAboutPoint: [-1, 0, 0] });
  w.begin();
  w.interpolate(0.5);
  near(sq.getLeft()[0], -1); near(sq.getRight()[0], 3);
  w.finish();
  near(sq.getRight()[0], 1);

  const dot = new Square({ side: 2 }).shift([2, 0, 0]);
  const spin = new Wiggle(dot, { scaleValue: 1, rotationAngle: Math.PI / 2, nWiggles: 1, rotateAboutPoint: [0, 0, 0] });
  spin.begin();
  spin.interpolate(0.5); // thereAndBack(0.5) * sin(pi / 2) = 1, so a quarter turn about the origin
  nearPt(dot.getCenter(), [0, 2]);
});

test("ApplyWave waveFunc and ripples use CE's wave", () => {
  const xs = [0, 0.25, 0.5, 0.75, 1];
  const probe = (opts: any, alpha: number) => {
    const line = new VMobject().setPointsAsCorners(xs.map((x) => [x * 2, 0, 0])) as any;
    const w = new ApplyWave(line, { rateFunc: linear, amplitude: 1, ...opts });
    w.begin();
    w.interpolate(alpha);
    return line.getAnchors().map((p: number[]) => p[1]);
  };
  // time_width 1, alpha 0.5: the wave covers the mobject, so x is its phase and wave(t) uses 1 - t.
  const flank = (t: number) => (t <= 0 || t >= 1 ? 0 : t < 0.5 ? smooth(2 * t) : 1 - smooth(2 * t - 1));
  probe({ waveFunc: smooth }, 0.5).forEach((y: number, i: number) => near(y, flank(1 - xs[i])));
  assert.deepEqual(probe({ ripples: 1 }, 0.5), probe({ waveFunc: smooth }, 0.5));
  // Two ripples: up, then down.
  const two = probe({ ripples: 2, waveFunc: linear }, 0.5);
  [0, -1, 0, 1, 0].forEach((y, i) => near(two[i], y));
  const three = probe({ ripples: 3, waveFunc: linear, timeWidth: 1 }, 0.5);
  near(three[2], -1);
  assert.ok(probe({ ripples: 1 }, 0).every((y: number) => y === 0) && probe({ ripples: 1 }, 1).every((y: number) => y === 0));
});

test("Circumscribe shape, strokeWidth, timeWidth and fadeIn", () => {
  const target = rect(4, 3).shift([1, 0, 0]);
  const c = new Circumscribe(target, { shape: Circle, strokeWidth: 2, buff: 0.5 });
  near(c.rect.getWidth(), 6, 2e-3); // CE: the box's diagonal, plus buff on each side
  nearPt(c.rect.getCenter(), [1, 0], 1e-6);
  assert.equal(c.rect.strokeWidth, 2);
  assert.equal(c.fadeOut, true, "still fades out unless told otherwise");
  assert.throws(() => new Circumscribe(target, { shape: Line as any }), TypeError);

  const flash = new Circumscribe(target, { timeWidth: 0.3, rateFunc: linear });
  assert.equal(flash.fadeOut, false);
  flash.begin();
  let m = at(flash, 0.5);
  near(m.strokeStart, 0.35); near(m.strokeEnd, 0.65); assert.equal(m.strokeOpacity, 1);

  const undraw = new Circumscribe(target, { fadeIn: true });
  assert.equal(undraw.runTime, 1);
  undraw.begin();
  m = at(undraw, 0.25 /* linear overall, eased per half */);
  near(m.strokeOpacity, 0.5); near(m.strokeStart, 0); near(m.strokeEnd, 1);
  m = at(undraw, 0.75);
  near(m.strokeOpacity, 1); near(m.strokeStart, 0.5);

  const both = new Circumscribe(target, { fadeIn: true, fadeOut: true, timeWidth: 0.3 });
  assert.equal(both.timeWidth, null, "ignored with a fade, as in CE");
  both.begin();
  near(at(both, 0.75).strokeOpacity, 0.5); near(at(both, 0.75).strokeStart, 0);
  assert.equal(at(both, 1).strokeOpacity, 0);
});
