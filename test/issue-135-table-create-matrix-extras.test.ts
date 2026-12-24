// #135 (slices 2-5): Table.create(), getHighlightedCell, addBackgroundToEntries
// and scale({ scaleStroke }); Matrix.addBackgroundToEntries, matrixToTexString,
// TexMatrix, camelCase config keys and the ManimGL ellipsis helpers.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { initMathTex, MathTex } from "../src/mobject/mathtex.ts";
import { Matrix, DecimalMatrix, TexMatrix, matrixToTexString } from "../src/mobject/matrix.ts";
import { Table, MathTable, TableCreation } from "../src/mobject/table.ts";
import { RasterDecimalNumber } from "../src/mobject/value_tracker.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { BackgroundRectangle } from "../src/mobject/shape_matchers.ts";
import { Create, Write, FadeIn, Animation, Transform } from "../src/animation/Animation.ts";
import { Restore } from "../src/animation/transform_extra.ts";
import { AnimationGroup } from "../src/animation/composition.ts";
import { Scene } from "../src/scene/Scene.ts";
import { Color } from "../src/core/color.ts";
import * as root from "../src/index.ts";

before(async () => {
  await initMathTex();
  const { loadVectorFont } = await import("../src/renderer/fonts-node.ts");
  await loadVectorFont();
});

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const hex = (c: any): string => Color.parse(c).toHex().toUpperCase();
const snapshot = (m: any): string => JSON.stringify(m.getFamily().map((f: any) => [f.constructor.name, f.points, f.text ?? null, f.getCenter(), f.strokeWidth ?? null, f.fillOpacity ?? null]));
const mkTable = () => new Table([["a", "b"], ["c", "d"]], { row_labels: ["r1", "r2"], col_labels: ["c1", "c2"], top_left_entry: "tl" });

// --- Table.create ------------------------------------------------------------

test("Table.create() is a group of Create(lines), Create(entries), Write(labels)", () => {
  const t = mkTable();
  const before = snapshot(t);
  const anim = t.create();
  assert.equal(snapshot(t), before, "building the animation changes nothing");
  assert.ok(anim instanceof TableCreation && anim instanceof AnimationGroup);
  assert.equal(anim.lagRatio, 1);
  assert.deepEqual(anim.animations.map((a: any) => a.constructor.name), ["Create", "Create", "Write"]);
  const [lines, entries, labels] = anim.animations;
  assert.deepEqual(lines.mobject.submobjects, [t.getVerticalLines(), t.getHorizontalLines()]);
  assert.deepEqual(entries.mobject.submobjects, t.getEntriesWithoutLabels().submobjects);
  assert.deepEqual(labels.mobject.submobjects, t.getLabels().submobjects);
  assert.deepEqual(anim.getMobjectsToIntroduce(), [t], "the table itself is introduced");
  assert.deepEqual(anim.getMobjectsToRemove(), []);
  assert.equal(t.getEntriesWithoutLabels().submobjects[0].zIndex, 0, "no z-index side effect by default");
});

test("Table.create() without labels has no label step; extras fade in", () => {
  const t = new Table([["a", "b"], ["c", "d"]]);
  assert.deepEqual(t.create().animations.map((a: any) => a.constructor.name), ["Create", "Create"]);
  const cell = t.addHighlightedCell([1, 2]);
  const anim = t.create();
  assert.deepEqual(anim.animations.map((a: any) => a.constructor.name), ["Create", "Create", "FadeIn"]);
  assert.equal(anim.animations[2].mobject, cell);
});

test("Table.create() options: animation factories, config passthrough, elementZIndex", () => {
  const t = mkTable();
  const seen: any[] = [];
  const anim = t.create({
    lagRatio: 0.5,
    runTime: 2,
    lineAnimation: Write,
    elementAnimation: (m: any, cfg: any) => { seen.push(cfg); return new FadeIn(m, cfg); },
    labelAnimation: FadeIn,
    elementZIndex: 2,
  });
  assert.equal(anim.lagRatio, 0.5);
  assert.deepEqual(anim.animations.map((a: any) => a.constructor.name), ["Write", "FadeIn", "FadeIn"]);
  assert.ok(anim.animations.every((a: any) => a.runTime === 2), "runTime goes to every step");
  assert.deepEqual(seen, [{ runTime: 2 }], "only animation config reaches the factories");
  for (const e of t.getEntriesWithoutLabels().submobjects) assert.equal(e.zIndex, 2);
  assert.equal(t.getLabels().submobjects[0].zIndex, 0);
});

test("playing Table.create() leaves exactly the table in the scene, fully drawn", async () => {
  for (const addFirst of [false, true]) {
    const t = mkTable();
    const reference = snapshot(mkTable());
    const scene = new Scene();
    if (addFirst) scene.add(t);
    await scene.play(t.create({ runTime: 0.1 }));
    assert.deepEqual(scene.mobjects, [t], `addFirst=${addFirst}: the table once, no helper groups`);
    assert.equal(snapshot(t), reference, "ends as a freshly built table");
    for (const m of t.getFamily() as any[]) {
      if (m.strokeEnd != null) assert.equal(m.strokeEnd, 1);
      if (m._isText) assert.equal(m.revealFraction ?? 1, 1);
    }
  }
});

test("Table.create() draws the lines first: mid-way the entries are still hidden", () => {
  const t = new MathTable([["1", "2"], ["3", "4"]]);
  const anim = t.create();
  anim.begin();
  anim.interpolate(0.25); // half-way through the first of two steps
  const line = t.getVerticalLines().submobjects[0] as any; // the vertical lines are drawn first
  assert.ok(line.strokeEnd > 0, "lines are being drawn");
  const glyphs = (t.getEntriesWithoutLabels().getFamily() as any[]).filter((m) => m.points.length > 0);
  assert.ok(glyphs.length > 0);
  assert.ok(glyphs.every((g) => g.strokeEnd === 0), "entries have not started");
  anim.finish();
  assert.ok(glyphs.every((g) => g.strokeEnd === 1));
});

test("copying a Table.create() animation animates a copy of the table", () => {
  const t = mkTable();
  const anim = t.create({ runTime: 3 });
  const dup = anim.copy();
  assert.ok(dup instanceof TableCreation);
  assert.notEqual(dup.table, t);
  assert.ok(dup.table instanceof Table);
  assert.deepEqual(dup.getMobjectsToIntroduce(), [dup.table]);
  assert.ok(dup.animations.every((a: any) => a.runTime === 3));
});

// --- Table: highlighted cell, backgrounds, scale -------------------------------

test("getHighlightedCell is addHighlightedCell without the add", () => {
  const a = mkTable(), b = mkTable();
  const before = snapshot(a);
  const cell = a.getHighlightedCell([2, 2], "#FF0000", 0.3) as any;
  assert.equal(snapshot(a), before, "the table is unchanged");
  assert.ok(!a.getFamily().includes(cell));
  const added = b.addHighlightedCell([2, 2], "#FF0000", 0.3) as any;
  assert.deepEqual(cell.points, added.points);
  assert.equal(cell.fillOpacity, 0.3);
  assert.equal(hex(cell.fillColor), "#FF0000");
  assert.equal(cell.strokeWidth, 0);
  assert.equal(b.submobjects[0], added, "addHighlightedCell still adds it to the back");
  // Defaults are the existing ones.
  const d = a.getHighlightedCell([1, 1]) as any;
  assert.equal(hex(d.fillColor), "#FFFF00");
  assert.equal(d.fillOpacity, 0.5);
});

test("Table.addBackgroundToEntries gives every entry a background rectangle", () => {
  const t = new MathTable([["1", "2"], ["3", "4"]], { col_labels: ["x", "y"] });
  const centres = t.getEntries().submobjects.map((e) => e.getCenter());
  assert.equal(t.addBackgroundToEntries(), t);
  const entries = t.getEntries().submobjects as any[];
  assert.equal(entries.length, 6);
  entries.forEach((e, i) => {
    const rect = e.backgroundRectangle;
    assert.ok(rect instanceof BackgroundRectangle);
    assert.equal(e.submobjects[0], rect, "vector entry: the rectangle is its first submobject (CE)");
    assert.equal(rect.fillOpacity, 0.75);
    assert.equal(hex(rect.fillColor), "#000000");
    close(rect.getCenter()[0], centres[i][0]);
    close(rect.getCenter()[1], centres[i][1]);
  });
  const red = new MathTable([["1"]]).addBackgroundToEntries("#FF0000", 0.5);
  const r = (red.getEntries().submobjects[0] as any).backgroundRectangle;
  assert.equal(hex(r.fillColor), "#FF0000");
  assert.equal(r.fillOpacity, 0.5);
});

test("an entry that draws itself gets its rectangle behind it in the table", () => {
  const t = new Table([["a", "b"]], { element_to_mobject_config: { vector: false } });
  const entries = t.getEntries().submobjects as any[];
  if (!entries.every((e) => e._isText)) return; // vector text only in this build: covered above
  const before = t.submobjects.length;
  t.addBackgroundToEntries();
  assert.equal(t.submobjects.length, before + 2);
  entries.forEach((e) => {
    assert.ok(e.backgroundRectangle instanceof BackgroundRectangle);
    assert.ok(!e.submobjects.includes(e.backgroundRectangle), "not drawn over the text");
    assert.ok(t.submobjects.indexOf(e.backgroundRectangle) < t.submobjects.findIndex((s) => s.getFamily().includes(e)));
  });
  // create() fades those in.
  assert.equal(t.create().animations.filter((a: any) => a instanceof FadeIn).length, 2);
});

test("Table.scale: stroke widths follow only with scaleStroke", () => {
  const a = mkTable(), b = mkTable();
  const width = (a.getHorizontalLines().submobjects[0] as any).strokeWidth;
  const w0 = a.getWidth();
  assert.equal(a.scale(0.5), a);
  close(a.getWidth(), w0 / 2);
  for (const l of [...a.getHorizontalLines().submobjects, ...a.getVerticalLines().submobjects] as any[]) assert.equal(l.strokeWidth, width, "unchanged by default");
  b.scale(0.5, { scaleStroke: true });
  close(b.getWidth(), w0 / 2);
  for (const l of [...b.getHorizontalLines().submobjects, ...b.getVerticalLines().submobjects] as any[]) close(l.strokeWidth, width / 2);
  const c = mkTable().scale(2, { aboutPoint: [1, 1, 0], scaleStroke: true });
  close((c.getVerticalLines().submobjects[0] as any).strokeWidth, width * 2);
  close(c.getCenter()[0], -1);
});

test("Table.getCell and highlights fit the grid after scale() (#245)", async () => {
  const mk = () => new Table([["a", "b"], ["c", "d"]], { include_outer_lines: true, h_buff: 1.3, v_buff: 0.8 });
  const size = (t: Table) => { const c = t.getCell([1, 1]); return [c.getWidth(), c.getHeight()]; };
  const fits = (t: Table, kx: number, ky = kx, label = "") => {
    const [w, h] = size(t), [w0, h0] = size(mk());
    assert.ok(Math.abs(w - w0 * kx) < 1e-6 && Math.abs(h - h0 * ky) < 1e-6, `${label}: ${w} x ${h}, want ${w0 * kx} x ${h0 * ky}`);
  };
  const play = async (t: Table, make: () => any) => { const s = new Scene(); s.add(t); await s.play(make()); };

  fits(mk(), 1, 1, "unscaled");
  const t = mk().scale(2);
  fits(t, 2, 2, "scale(2)");
  assert.deepEqual([t.h_buff, t.v_buff], [2.6, 1.6]);
  const hl = t.addHighlightedCell([1, 1]);
  close(hl.getWidth(), size(mk())[0] * 2);
  fits(t.copy(), 2, 2, "copy");
  fits(mk().scale(2).scale(0.5), 1, 1, "there and back");
  fits(mk().scale(-2), 2, 2, "negative factor");
  const fit = mk();
  fits(fit.scaleToFitWidth(fit.getWidth() * 3), 3, 3, "scaleToFitWidth");
  fits((mk() as any).scale([2, 3, 1]), 2, 3, "one factor per axis");

  // Animated scaling, and the ways back.
  const a = mk();
  await play(a, () => (a as any).animate.scale(2));
  fits(a, 2, 2, "animate.scale");
  await play(a, () => (a as any).animate.scale(0.5));
  fits(a, 1, 1, "animate back");
  const r = mk();
  r.saveState();
  r.scale(2);
  r.restore();
  fits(r, 1, 1, "restore()");
  r.saveState();
  r.scale(2);
  await play(r, () => new Restore(r));
  fits(r, 1, 1, "Restore");
  const x = mk();
  await play(x, () => new Transform(x, mk().scale(2)));
  fits(x, 2, 2, "Transform");
});

test("Table takes camelCase config keys; snake_case still works and wins", () => {
  const data = [["a", "b"], ["c", "d"]];
  const snake = new Table(data, { row_labels: ["r1", "r2"], col_labels: ["c1", "c2"], top_left_entry: "tl", v_buff: 1, h_buff: 2, include_outer_lines: true, line_config: { strokeWidth: 2 } });
  const camel = new Table(data, { rowLabels: ["r1", "r2"], colLabels: ["c1", "c2"], topLeftEntry: "tl", vBuff: 1, hBuff: 2, includeOuterLines: true, lineConfig: { strokeWidth: 2 } });
  assert.equal(snapshot(camel), snapshot(snake));
  assert.equal(camel.v_buff, 1);
  assert.equal(camel.getLabels().submobjects.length, 5);
  const both = new Table(data, { v_buff: 1, vBuff: 9 });
  assert.equal(both.v_buff, 1);
  const custom = new Table(data, { elementToMobject: (e: any) => new MathTex(String(e)), elementToMobjectConfig: {} });
  assert.ok(custom.getEntries().submobjects.every((e) => e instanceof MathTex));
});

// --- Matrix ---------------------------------------------------------------------

test("matrixToTexString matches CE matrix_to_tex_string", () => {
  assert.equal(matrixToTexString([[1, 2], [3, 4]]), "\\left[ \\begin{array}{cc}1 & 2 \\\\ 3 & 4\\end{array} \\right]");
  assert.equal(matrixToTexString([1, 2, 3]), "\\left[ \\begin{array}{c}1 \\\\ 2 \\\\ 3\\end{array} \\right]");
  assert.equal(matrixToTexString([["a", "b", "c"]]), "\\left[ \\begin{array}{ccc}a & b & c\\end{array} \\right]");
  assert.equal((root as any).matrixToTexString, matrixToTexString);
});

test("TexMatrix is Matrix", () => {
  assert.equal(TexMatrix, Matrix);
  assert.equal((root as any).TexMatrix, Matrix);
  assert.ok(new TexMatrix([["a", "b"]]).getEntries().submobjects.every((e) => e instanceof MathTex));
});

test("Matrix takes camelCase config keys; snake_case still works and wins", () => {
  const rows = [[1, 2], [3, 4]];
  const snake = new Matrix(rows, { v_buff: 1.2, h_buff: 2, bracket_h_buff: 0.5, bracket_v_buff: 0.4 });
  const camel = new Matrix(rows, { vBuff: 1.2, hBuff: 2, bracketHBuff: 0.5, bracketVBuff: 0.4 });
  assert.equal(snapshot(camel), snapshot(snake));
  assert.equal(camel.h_buff, 2);
  assert.notEqual(snapshot(camel), snapshot(new Matrix(rows)));
  assert.equal(new Matrix(rows, { h_buff: 2, hBuff: 9 }).h_buff, 2);
  assert.deepEqual(new Matrix(rows, { elementAlignmentCorner: [0, 0, 0] }).element_alignment_corner, [0, 0, 0]);
});

test("Matrix.addBackgroundToEntries: vector entries hold the rectangle, raster ones get it behind", () => {
  const m = new Matrix([[1, 2], [3, 4]]);
  const n = m.submobjects.length;
  assert.equal(m.addBackgroundToEntries(), m);
  assert.equal(m.submobjects.length, n);
  for (const e of m.getEntries().submobjects as any[]) {
    assert.ok(e.backgroundRectangle instanceof BackgroundRectangle);
    assert.equal(e.submobjects[0], e.backgroundRectangle);
    assert.equal(e.backgroundRectangle.fillOpacity, 0.75);
  }
  const v = new DecimalMatrix([[1.5, 2.5]]).addBackgroundToEntries();
  for (const e of v.getEntries().submobjects as any[]) assert.equal(e.submobjects[0], e.backgroundRectangle, "DecimalNumber entries are outlines");
  const d = new Matrix([[1.5, 2.5]], { elementToMobject: (x: any) => new RasterDecimalNumber(Number(x)) });
  const dn = d.submobjects.length;
  d.addBackgroundToEntries("#112233", 1);
  assert.equal(d.submobjects.length, dn + 2, "raster numbers: rectangles go to the back of the matrix");
  for (const e of d.getEntries().submobjects as any[]) {
    assert.ok(!e.submobjects.includes(e.backgroundRectangle));
    assert.equal(hex(e.backgroundRectangle.fillColor), "#112233");
    assert.ok(d.submobjects.indexOf(e.backgroundRectangle) < 2);
  }
});

test("swapEntriesForEllipses replaces a row and a column with dots (ManimGL)", () => {
  const m = new Matrix([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
  const grid = m.getMobMatrix().map((row) => [...row]);
  const centres = grid.map((row) => row.map((e) => e.getCenter()));
  assert.equal(m.getEllipses().submobjects.length, 0);
  assert.equal(m.swapEntriesForEllipses(1, -1), m);
  // Row 1 (three entries) and the last column (three entries), sharing one.
  const dots = m.getEllipses().submobjects;
  assert.equal(dots.length, 5);
  assert.equal(m.getEntries().submobjects.length, 4);
  assert.deepEqual(m.getEntries().submobjects, [grid[0][0], grid[0][1], grid[2][0], grid[2][1]]);
  assert.deepEqual(m.getMobMatrix(), grid, "the same mobjects keep their slots");
  grid.forEach((row, i) => row.forEach((e, j) => {
    close(e.getCenter()[0], centres[i][j][0], 1e-3);
    close(e.getCenter()[1], centres[i][j][1], 1e-3);
  }));
  const avgRow = m.getRows().getHeight() / 3;
  assert.ok(grid[1][0].getHeight() > grid[1][0].getWidth(), "vertical dots in the row");
  assert.ok(grid[1][0].getHeight() <= avgRow, "no taller than a row");
  assert.ok(grid[0][2].getWidth() > grid[0][2].getHeight(), "horizontal dots in the column");
  const diag = grid[1][2];
  close(diag.getWidth(), diag.getHeight(), 0.05); // rotated 45 degrees
});

test("swapEntriesForEllipses ignores null and out-of-range indices; swapEntryForDots works alone", () => {
  const m = new Matrix([[1, 2], [3, 4]]);
  const before = snapshot(m);
  m.swapEntriesForEllipses(null, 7);
  m.swapEntriesForEllipses();
  assert.equal(snapshot(m), before);
  m.swapEntriesForEllipses(null, 0);
  assert.equal(m.getEllipses().submobjects.length, 2);
  const entry = m.getMobMatrix()[0][1];
  const at = entry.getCenter();
  m.swapEntryForDots(entry, new MathTex("\\ddots"));
  assert.equal(m.getEllipses().submobjects.length, 3);
  assert.ok(!m.getEntries().submobjects.includes(entry));
  close(entry.getCenter()[0], at[0], 1e-3);
  m.swapEntryForDots(entry, new MathTex("\\ddots"));
  assert.equal(m.getEllipses().submobjects.length, 3, "listed once");
  assert.equal(Object.keys(new Matrix([[1]])).includes("ellipses"), false, "no new own property on a matrix that has none");
});

test("a default Table and Matrix are built as before", () => {
  // Spelled-out defaults build the same mobjects; nothing new is in the family.
  const t = mkTable();
  assert.deepEqual(t.submobjects.map((s) => s.constructor.name), ["VGroup", "VGroup", "VGroup"]);
  assert.equal(snapshot(new Table([["a"]], {})), snapshot(new Table([["a"]], { v_buff: 0.8, h_buff: 1.3, include_outer_lines: false })));
  const m = new Matrix([[1, 2]]);
  assert.deepEqual(m.submobjects.map((s) => s.constructor.name), ["VGroup", "VGroup"]);
  assert.ok(m.getFamily().every((f: any) => !(f instanceof BackgroundRectangle)));
  assert.ok(Animation && Create && Write);
});
