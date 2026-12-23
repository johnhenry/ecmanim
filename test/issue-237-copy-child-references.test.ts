// #237: a property that names a child (axes.xAxis, arrow.tip,
// matrix.mob_matrix, ...) names the COPY's child on a copy. Mobject.copy()
// used to copy such properties by reference, so they kept naming the
// original's child.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import * as A from "../src/index.ts";
import { initMathTex } from "../src/mobject/mathtex.ts";

const { Mobject } = A;

before(async () => {
  await initMathTex();
});

/**
 * Every place where a member of `copy`'s family still references a member of
 * `orig`'s family, directly or inside an array, plain object, Map, Set or a
 * group that is not itself in the family. Empty when the copy is self-contained.
 */
function staleReferences(orig: any, copy: any): string[] {
  const originals = new Set(orig.getFamily());
  const out: string[] = [];
  const visit = (v: any, path: string, depth: number) => {
    if (!v || typeof v !== "object" || depth > 3) return;
    if (v instanceof Mobject) {
      if (originals.has(v)) out.push(path);
      else if (depth < 3 && v.getFamily().some((m: any) => originals.has(m))) out.push(`${path} (group of members)`);
      return;
    }
    if (Array.isArray(v)) {
      if (typeof v[0] === "number") return;
      v.forEach((x, i) => visit(x, `${path}[${i}]`, depth + 1));
      return;
    }
    if (v instanceof Map) {
      for (const [k, x] of v) { visit(k, `${path}<key>`, depth + 1); visit(x, `${path}<value>`, depth + 1); }
      return;
    }
    if (v instanceof Set) { for (const x of v) visit(x, `${path}<item>`, depth + 1); return; }
    const proto = Object.getPrototypeOf(v);
    if (proto === Object.prototype || proto === null) for (const k of Object.keys(v)) visit(v[k], `${path}.${k}`, depth + 1);
  };
  for (const m of copy.getFamily()) {
    for (const k of Object.keys(m)) {
      if (k === "submobjects" || k === "points" || k === "savedState" || k === "target") continue;
      visit(m[k], `${m.constructor.name}.${k}`, 0);
    }
  }
  return out;
}

const line = () => new A.Line([0, 0, 0], [1, 0, 0]);
const cases: Record<string, () => any> = {
  NumberLine: () => new A.NumberLine({ xRange: [0, 4, 1], includeNumbers: true }),
  Axes: () => new A.Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] }),
  "Axes with coordinates": () => { const a = new A.Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] }) as any; a.addCoordinates(); return a; },
  NumberPlane: () => new A.NumberPlane(),
  ComplexPlane: () => new A.ComplexPlane(),
  PolarPlane: () => new A.PolarPlane(),
  ThreeDAxes: () => new A.ThreeDAxes(),
  Matrix: () => new A.Matrix([[1, 2], [3, 4]]),
  IntegerMatrix: () => new A.IntegerMatrix([[1, 2], [3, 4]]),
  Table: () => new A.Table([["a", "b"], ["c", "d"]], { rowLabels: [new A.Text("r1"), new A.Text("r2")], colLabels: [new A.Text("c1"), new A.Text("c2")] }),
  MobjectTable: () => new A.MobjectTable([[new A.Circle(), new A.Square()]]),
  DecimalTable: () => new A.DecimalTable([[1, 2], [3, 4]]),
  Arrow: () => new A.Arrow([0, 0, 0], [2, 0, 0]),
  DoubleArrow: () => new A.DoubleArrow([0, 0, 0], [2, 0, 0]),
  Vector: () => new A.Vector([1, 1, 0]),
  CurvedDoubleArrow: () => new A.CurvedDoubleArrow([0, 0, 0], [1, 1, 0]),
  Arrow3D: () => new A.Arrow3D([0, 0, 0], [1, 1, 1]),
  LabeledDot: () => new A.LabeledDot("a"),
  BraceLabel: () => new A.BraceLabel(new A.Square(), "x"),
  BarChart: () => new A.BarChart([1, 2, 3], { yRange: [0, 4, 1] }),
  PieChart: () => new (A as any).PieChart([1, 2, 3]),
  Graph: () => new A.Graph([1, 2, 3], [[1, 2], [2, 3]]),
  DiGraph: () => new A.DiGraph([1, 2, 3], [[1, 2], [2, 3]]),
  Code: () => new A.Code({ code: "let x = 1;\nlet y = 2;", language: "javascript" }),
  Paragraph: () => new A.Paragraph("a", "b"),
  Variable: () => new A.Variable(1, "x"),
  "a group holding an Arrow and an Axes": () => new A.VGroup(new A.Arrow([0, 0, 0], [1, 0, 0]), new A.Axes({ xRange: [0, 2, 1], yRange: [0, 2, 1] })),
};

for (const [name, make] of Object.entries(cases)) {
  test(`${name}: nothing on a copy references the original's family`, () => {
    const orig = make();
    const copy = orig.copy();
    assert.deepEqual(staleReferences(orig, copy), []);
    // And the original is not rewired by being copied.
    assert.deepEqual(staleReferences(copy, orig), []);
  });
}

test("the check above sees a stale reference when there is one", () => {
  const a = new A.Arrow([0, 0, 0], [2, 0, 0]) as any;
  const c = a.copy();
  c.tip = a.tip;
  assert.deepEqual(staleReferences(a, c), ["Arrow.tip"]);
});

test("Axes: the copy's axes are its own, and coordsToPoint follows the copy", () => {
  const ax = new A.Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] }) as any;
  const origin = ax.coordsToPoint(0, 0);
  const c = ax.copy();
  assert.notEqual(c.xAxis, ax.xAxis);
  assert.ok(c.getFamily().includes(c.xAxis), "xAxis is in the copy's family");
  assert.ok(c.getFamily().includes(c.yAxis), "yAxis is in the copy's family");
  assert.ok(c.xAxis.getFamily().includes(c.xAxis.axisLine), "the copied NumberLine names its own axisLine");
  c.shift([3, 0, 0]);
  const moved = c.coordsToPoint(0, 0);
  assert.ok(Math.abs(moved[0] - (origin[0] + 3)) < 1e-9 && Math.abs(moved[1] - origin[1]) < 1e-9, `copy's origin moved with it: ${moved}`);
  assert.deepEqual(ax.coordsToPoint(0, 0), origin, "the original is where it was");
});

test("NumberLine: numberToPoint on a shifted copy", () => {
  const nl = new A.NumberLine({ xRange: [0, 4, 1] }) as any;
  const at2 = nl.numberToPoint(2);
  const c = nl.copy().shift([0, 2, 0]);
  assert.ok(c.submobjects.includes(c.axisLine));
  const moved = c.numberToPoint(2);
  assert.ok(Math.abs(moved[1] - (at2[1] + 2)) < 1e-9, `moved: ${moved}`);
});

test("Arrow: the copy's tip is its own submobject", () => {
  const a = new A.Arrow([0, 0, 0], [2, 0, 0]) as any;
  const c = a.copy();
  assert.notEqual(c.tip, a.tip);
  assert.ok(c.submobjects.includes(c.tip));
  assert.ok(a.submobjects.includes(a.tip), "the original keeps its tip");
});

test("Matrix: getMobMatrix, getEntries and getBrackets on a copy are the copy's", () => {
  const m = new A.IntegerMatrix([[1, 2], [3, 4]]) as any;
  const c = m.copy();
  const family = new Set(c.getFamily());
  const grid = c.getMobMatrix();
  assert.equal(grid.length, 2);
  for (const row of grid) for (const entry of row) assert.ok(family.has(entry), "entry is in the copy's family");
  assert.notEqual(grid, m.getMobMatrix(), "the copy has its own grid");
  assert.equal(m.getMobMatrix()[0][0], m.getEntries().submobjects[0], "the original's grid is untouched");
  for (const b of c.getBrackets().submobjects) assert.ok(family.has(b), "bracket is in the copy's family");
});

test("a group that is not in the family is rebuilt from the copy's members", () => {
  const code = new A.Code({ code: "let x = 1;", language: "javascript" }) as any;
  const c = code.copy();
  const family = new Set(c.getFamily());
  assert.notEqual(c.codeTokens, code.codeTokens);
  assert.equal(c.codeTokens.submobjects.length, code.codeTokens.submobjects.length);
  for (const t of c.codeTokens.submobjects) assert.ok(family.has(t));
  // Rebuilding it does not take a mobject id.
  assert.equal(c.codeTokens.id, code.codeTokens.id);
});

test("references to mobjects outside the family, and plain data, are shared as before", () => {
  const outside = new A.Dot();
  const data = { n: 1 };
  const grid = [[1, 2], [3, 4]];
  const g = new A.VGroup(new A.Dot(), new A.Dot()) as any;
  g.partner = outside;
  g.data = data;
  g.grid = grid;
  g.first = g.submobjects[0];
  g.pairs = [{ dot: g.submobjects[1], tag: "b" }];
  g.submobjects[0].sibling = g.submobjects[1];
  g.submobjects[1].owner = g;
  const c = g.copy();
  assert.equal(c.partner, outside, "an outside mobject is still shared");
  assert.equal(c.data, data, "a plain object with no mobjects in it is still shared");
  assert.equal(c.grid, grid, "numeric data is still shared");
  assert.equal(c.first, c.submobjects[0]);
  assert.equal(c.pairs[0].dot, c.submobjects[1]);
  assert.equal(c.pairs[0].tag, "b");
  assert.notEqual(c.pairs, g.pairs, "the rewritten list is the copy's own");
  assert.equal(g.pairs[0].dot, g.submobjects[1], "the original's list is untouched");
  assert.equal(c.submobjects[0].sibling, c.submobjects[1], "a member naming a sibling");
  assert.equal(c.submobjects[1].owner, c, "a member naming the root");
});

test("copying a child on its own leaves its references to the rest of the tree alone", () => {
  const g = new A.VGroup(new A.Dot(), new A.Dot()) as any;
  g.submobjects[0].sibling = g.submobjects[1];
  const c = g.submobjects[0].copy();
  assert.equal(c.sibling, g.submobjects[1]);
});

test("copy() keeps own-property order, ids advance by one per family member, and symbol keys are copied", () => {
  const tag = Symbol("tag");
  const ax = new A.Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] }) as any;
  ax[tag] = 7;
  const c = ax.copy();
  assert.deepEqual(Object.keys(c), Object.keys(ax));
  assert.equal(c[tag], 7);
  const next = new A.Dot();
  assert.equal(next.id - c.id, ax.getFamily().length, "one id per family member, none for anything else");
});

test("generateTarget and .animate edit the target's children, not the original's", () => {
  const ax = new A.Axes({ xRange: [0, 4, 1], yRange: [0, 4, 1] }) as any;
  const before = ax.xAxis.axisLine.points.map((p: number[]) => [...p]);
  const target = ax.generateTarget();
  target.xAxis.shift([0, 1, 0]);
  assert.deepEqual(ax.xAxis.axisLine.points, before, "the original x axis did not move");
  assert.notDeepEqual(target.xAxis.axisLine.points, before, "the target's x axis moved");
});
