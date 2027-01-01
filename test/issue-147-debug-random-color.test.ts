// #147: indexLabels, familyTree / printFamily and RandomColorGenerator.
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  indexLabels, familyTree, printFamily, RandomColorGenerator,
  VGroup, Circle, Square, Dot, Text, RasterInteger, Color, RED, GREEN, BLUE,
} from "../src/index.ts";
import { loadVectorFont } from "../src/node.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const mkGroup = () => new VGroup(
  new Circle().shift([-3, 1, 0]),
  new Square().shift([0, -1, 0]),
  new VGroup(new Dot(), new Dot().shift([1, 0, 0])).shift([3, 2, 0]),
);

test("indexLabels: one vector Text label per submobject, centred, outlined", async () => {
  await loadVectorFont();
  const group = mkGroup();
  const labels = indexLabels(group);
  assert.ok(labels instanceof VGroup);
  assert.equal(labels.submobjects.length, 3, "direct submobjects only");
  labels.submobjects.forEach((label, i) => {
    assert.ok(label instanceof Text);
    assert.equal((label as Text).text, String(i));
    assert.ok((label as any)._isText !== true, "vector glyphs, not canvas text");
    assert.ok(label.submobjects.length > 0);
    assert.ok(near(label.getCenter(), group.submobjects[i].getCenter()), `label ${i} is centred on its submobject`);
    assert.ok(Math.abs(label.getHeight() - 0.15) < 1e-9, "default label height 0.15");
    for (const glyph of label.getFamily() as any[]) {
      if (!glyph.points?.length) continue;
      assert.equal(glyph.backgroundStrokeWidth, 5);
      assert.equal(Color.parse(glyph.backgroundStrokeColor).toHex().toLowerCase(), "#000000");
    }
  });
});

test("indexLabels: labelHeight, background stroke options and text options", async () => {
  await loadVectorFont();
  const labels = indexLabels(mkGroup(), {
    labelHeight: 0.4, backgroundStrokeWidth: 2, backgroundStrokeColor: "#112233", color: "#ffff00",
  });
  for (const label of labels.submobjects as any[]) {
    assert.ok(Math.abs(label.getHeight() - 0.4) < 1e-9);
    assert.equal(label.backgroundStrokeWidth, 2);
    assert.equal(Color.parse(label.backgroundStrokeColor).toHex().toLowerCase(), "#112233");
    assert.equal(Color.parse(label.fillColor).toHex().toLowerCase(), "#ffff00");
  }
});

test("indexLabels: the glyphs of a Text are labelled one by one", async () => {
  await loadVectorFont();
  const word = new Text("glyphs");
  const labels = indexLabels(word);
  assert.equal(labels.submobjects.length, word.submobjects.length);
  assert.ok(labels.submobjects.length > 0);
  assert.ok(near(labels.submobjects[3].getCenter(), word.submobjects[3].getCenter()));
  // Two-digit labels keep the same height.
  const many = new VGroup(...Array.from({ length: 12 }, (_, i) => new Dot().shift([i, 0, 0])));
  const two = indexLabels(many).submobjects[11] as Text;
  assert.equal(two.text, "11");
  assert.ok(Math.abs(two.getHeight() - 0.15) < 1e-9);
});

test("indexLabels: raster: true builds RasterInteger labels with the same count, size and centres", () => {
  const group = mkGroup();
  const labels = indexLabels(group, { raster: true });
  assert.equal(labels.submobjects.length, 3);
  labels.submobjects.forEach((label, i) => {
    assert.ok(label instanceof RasterInteger);
    assert.equal((label as unknown as RasterInteger).value, i);
    assert.ok(near(label.getCenter(), group.submobjects[i].getCenter()));
    assert.ok(Math.abs(label.getHeight() - 0.15) < 1e-9);
  });
});

test("indexLabels: a mobject without submobjects gives an empty group and is left alone", () => {
  const circle = new Circle();
  const before = JSON.stringify(circle.points);
  assert.equal(indexLabels(circle).submobjects.length, 0);
  assert.equal(JSON.stringify(circle.points), before);
  const group = mkGroup();
  const centres = group.submobjects.map((m) => m.getCenter());
  indexLabels(group);
  assert.equal(group.submobjects.length, 3, "labels are not added to the mobject");
  group.submobjects.forEach((m, i) => assert.ok(near(m.getCenter(), centres[i])));
});

test("familyTree: an indented outline with indices, classes, names and counts", () => {
  const group = mkGroup();
  group.submobjects[2].name = "pair";
  assert.equal(familyTree(group), [
    "VGroup (3 submobjects)",
    "  [0] Circle",
    "  [1] Square",
    '  [2] VGroup "pair" (2 submobjects)',
    "    [0] Dot",
    "    [1] Dot",
  ].join("\n"));
  assert.equal(familyTree(new Dot()), "Dot");
  assert.equal(familyTree(new VGroup(new Dot()), { indent: "\t" }), "VGroup (1 submobject)\n\t[0] Dot");
});

test("familyTree: a mobject that appears twice is listed once in full", () => {
  const shared = new Dot();
  const tree = familyTree(new VGroup(new VGroup(shared), new VGroup(shared)));
  assert.equal(tree, [
    "VGroup (2 submobjects)",
    "  [0] VGroup (1 submobject)",
    "    [0] Dot",
    "  [1] VGroup (1 submobject)",
    "    [0] Dot (already listed)",
  ].join("\n"));
});

test("printFamily logs the tree and returns it", () => {
  const group = mkGroup();
  const logged: unknown[][] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { logged.push(args); };
  let returned: string;
  try { returned = printFamily(group); } finally { console.log = original; }
  assert.deepEqual(logged, [[familyTree(group)]]);
  assert.equal(returned, familyTree(group));
});

test("RandomColorGenerator: a seed gives the same sequence every time", () => {
  const a = new RandomColorGenerator({ seed: 42 });
  const b = new RandomColorGenerator({ seed: 42 });
  const seqA = Array.from({ length: 20 }, () => a.next().toHex());
  const seqB = Array.from({ length: 20 }, () => b.next().toHex());
  assert.deepEqual(seqA, seqB);
  assert.ok(new Set(seqA).size > 3, "more than a few distinct colours in 20 picks");
  const c = new RandomColorGenerator({ seed: 43 });
  assert.notDeepEqual(Array.from({ length: 20 }, () => c.next().toHex()), seqA);
  // Pinned so the sequence cannot change unnoticed.
  const d = new RandomColorGenerator({ seed: 1, sampleColors: [RED, GREEN, BLUE] });
  assert.deepEqual(Array.from({ length: 8 }, () => d.next().toHex().toUpperCase()), PINNED);
});
const PINNED = ["#83C167","#FC6255","#83C167","#58C4DD","#58C4DD","#FC6255","#83C167","#58C4DD"];

test("RandomColorGenerator: picks only from sampleColors, as Color objects", () => {
  const gen = new RandomColorGenerator({ seed: 7, sampleColors: [RED, "#00ff00"] });
  const allowed = new Set([Color.parse(RED).toHex(), Color.parse("#00ff00").toHex()]);
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const c = gen.next();
    assert.ok(c instanceof Color);
    assert.ok(allowed.has(c.toHex()));
    seen.add(c.toHex());
  }
  assert.equal(seen.size, 2);
  assert.equal(gen.colors.length, 2);
  // Changing a returned colour does not change the list.
  const picked = gen.next();
  picked.r = 0.123;
  assert.ok(gen.colors.every((c) => c.r !== 0.123));
});

test("RandomColorGenerator: default palette, unseeded use and bad input", () => {
  const gen = new RandomColorGenerator();
  assert.ok(gen.colors.length > 10);
  assert.equal(new Set(gen.colors.map((c) => c.toHex())).size, gen.colors.length, "no duplicates in the default list");
  const hexes = new Set(gen.colors.map((c) => c.toHex()));
  for (let i = 0; i < 20; i++) assert.ok(hexes.has(gen.next().toHex()));
  assert.throws(() => new RandomColorGenerator({ sampleColors: [] }), /must not be empty/);
  assert.throws(() => new RandomColorGenerator({ seed: NaN }), /finite/);
});
