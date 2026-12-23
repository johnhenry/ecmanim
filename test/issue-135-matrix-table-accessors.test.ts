// #135 (first slice): Matrix.getRow / getColumn / setRowColors and
// Table.setRowColors / setColumnColors / getLabels / getEntriesWithoutLabels.

import { test, before } from "node:test";
import assert from "node:assert/strict";
import { initMathTex } from "../src/mobject/mathtex.ts";
import { Matrix } from "../src/mobject/matrix.ts";
import { Table } from "../src/mobject/table.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Color } from "../src/core/color.ts";

before(async () => {
  await initMathTex();
  const { loadVectorFont } = await import("../src/renderer/fonts-node.ts");
  await loadVectorFont();
});

const hex = (m: any): string => Color.parse(m.color).toHex().toUpperCase();

test("Matrix.getRow / getColumn return the entries of one row or column", () => {
  const m = new Matrix([[1, 2, 3], [4, 5, 6]]) as any;
  const mob = m.getMobMatrix();
  const row = m.getRow(1);
  assert.ok(row instanceof VGroup);
  assert.deepEqual(row.submobjects, mob[1]);
  assert.deepEqual(m.getColumn(2).submobjects, [mob[0][2], mob[1][2]]);
  assert.deepEqual(m.getRow(0).submobjects, m.getRows().submobjects[0].submobjects);
  assert.deepEqual(m.getColumn(0).submobjects, m.getColumns().submobjects[0].submobjects);
  assert.throws(() => m.getRow(2), RangeError);
  assert.throws(() => m.getColumn(3), RangeError);
  assert.throws(() => m.getColumn(-1), RangeError);
});

test("Matrix.setRowColors colours each row and ignores extra colours", () => {
  const m = new Matrix([[1, 2], [3, 4]]) as any;
  assert.equal(m.setRowColors("#FF0000", "#00FF00", "#0000FF"), m);
  const mob = m.getMobMatrix();
  assert.deepEqual(mob.map((r: any[]) => r.map(hex)), [["#FF0000", "#FF0000"], ["#00FF00", "#00FF00"]]);
  // Fewer colours than rows: the remaining rows keep their colour.
  const m2 = new Matrix([[1], [2]]) as any;
  const keep = hex(m2.getMobMatrix()[1][0]);
  m2.setRowColors("#FF0000");
  assert.equal(hex(m2.getMobMatrix()[0][0]), "#FF0000");
  assert.equal(hex(m2.getMobMatrix()[1][0]), keep);
});

test("Table.getLabels / getEntriesWithoutLabels split labels from the body", () => {
  const t = new Table([["a", "b"], ["c", "d"]], { row_labels: ["r1", "r2"], col_labels: ["c1", "c2"], top_left_entry: "tl" }) as any;
  const labels = t.getLabels();
  assert.deepEqual(labels.submobjects, [t.top_left_entry, ...t.col_labels, ...t.row_labels], "CE order: top-left, column labels, row labels");
  const body = t.getEntriesWithoutLabels();
  assert.equal(body.submobjects.length, 4);
  assert.deepEqual(body.submobjects, [t.mob_table[1][1], t.mob_table[1][2], t.mob_table[2][1], t.mob_table[2][2]]);
  assert.equal(t.getEntriesWithoutLabels([2, 1]), t.mob_table[2][1], "1-based within the body");
  assert.throws(() => t.getEntriesWithoutLabels([3, 1]), RangeError);
  for (const l of labels.submobjects) assert.ok(!body.submobjects.includes(l));

  const plain = new Table([["a", "b"], ["c", "d"]]) as any;
  assert.equal(plain.getLabels().submobjects.length, 0);
  assert.deepEqual(plain.getEntriesWithoutLabels().submobjects, plain.getEntries().submobjects);
});

test("Table.setRowColors / setColumnColors colour whole rows and columns", () => {
  const t = new Table([["a", "b"], ["c", "d"]]) as any;
  assert.equal(t.setRowColors("#FF0000", "#00FF00"), t);
  assert.deepEqual(t.mob_table.map((r: any[]) => r.map(hex)), [["#FF0000", "#FF0000"], ["#00FF00", "#00FF00"]]);
  assert.equal(t.setColumnColors("#0000FF"), t);
  assert.deepEqual(t.mob_table.map((r: any[]) => r.map(hex)), [["#0000FF", "#FF0000"], ["#0000FF", "#00FF00"]]);
});
