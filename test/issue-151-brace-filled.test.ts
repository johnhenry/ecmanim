// #151: CE's filled brace glyph (the default), ArcBrace, LineBrace and the
// BraceLabel methods. Numbers come from Manim CE itself, see
// test/fixtures/ce-3e19ee0/generate.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  Arc, ArcBrace, Brace, BraceBetweenPoints, BraceLabel, Line, LineBrace,
  Rectangle, Square, Text, FadeIn, GrowFromCenter, AnimationGroup, Scene,
  DOWN, LEFT, UP, RIGHT, PI, TAU,
} from "../src/node.ts";

const ce = JSON.parse(readFileSync(new URL("./fixtures/ce-3e19ee0/brace-surface.json", import.meta.url), "utf8"));
const near = (a: number[], b: number[], eps: number, msg = "") => {
  assert.equal(a.length, b.length, msg);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${msg}: ${a} vs ${b}`));
};
// Every curve of the outline as CE stores it (4 points a curve), minus zero-length ones.
const curvesOf = (m: any): number[][][] => m.getSubpaths().flatMap((sp: number[][]) => {
  const out: number[][][] = [];
  for (let i = 0; i + 3 < sp.length; i += 3) out.push(sp.slice(i, i + 4));
  return out;
});
const real = (cs: number[][][]) => cs.filter(([a, , , b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6);
const same = (mine: any, theirs: any, name: string, eps = 1e-6) => {
  const a = real(curvesOf(mine));
  const b = real(Array.from({ length: theirs.points.length / 4 }, (_, i) => theirs.points.slice(4 * i, 4 * i + 4)));
  assert.equal(a.length, b.length, `${name}: curves`);
  a.forEach((c, i) => c.forEach((p, k) => near(p, b[i][k], eps, `${name} curve ${i} point ${k}`)));
  near(mine.getTip(), theirs.tip, eps, `${name} tip`);
};
// The wrapped outlines agree to 5 digits, which is what CE's path data has.
const ARC = 1e-5;
const filled = { glyph: "filled" } as const;

test("the filled glyph is CE's outline, at every span, side and sharpness", () => {
  same(new Brace(new Square(), filled), ce.braces.square, "square");
  same(new Brace(new Rectangle({ width: 0.3, height: 1 }), filled), ce.braces.short, "short");
  same(new Brace(new Rectangle({ width: 10, height: 1 }), filled), ce.braces.wide, "wide");
  same(new Brace(new Rectangle({ width: 4, height: 1 }), { ...filled, sharpness: 1 }), ce.braces.sharpness1, "sharpness 1");
  same(new Brace(new Square(), { ...filled, direction: LEFT }), ce.braces.left, "left");
  same(new BraceBetweenPoints([0, 0, 0], [1, 2, 0], filled), ce.braces.between, "between");
});

test("getBraceDirection() is CE's get_direction() for a level brace, and square to a slanted one", () => {
  near(new Brace(new Square(), filled).getBraceDirection(), ce.braces.square.direction, 1e-6);
  near(new Brace(new Square(), { ...filled, direction: LEFT }).getBraceDirection(), ce.braces.left.direction, 1e-6);
  near(new BraceBetweenPoints([0, 0, 0], [1, 2, 0], filled).getBraceDirection(), [2 / Math.sqrt(5), -1 / Math.sqrt(5), 0], 1e-6);
  near(new ArcBrace().getBraceDirection(), RIGHT, 1e-4);
});

test("the filled glyph is filled, without a stroke, unless told otherwise", () => {
  const b = new Brace(new Square(), { ...filled, color: "#FF0000" });
  assert.equal(b.fillOpacity, 1);
  assert.equal(b.strokeWidth, 0);
  assert.equal((b.fillColor as any).toHex().toLowerCase(), "#ff0000");
  const c = new Brace(new Square(), { ...filled, fillOpacity: 0.5, strokeWidth: 2 });
  assert.equal(c.fillOpacity, 0.5);
  assert.equal(c.strokeWidth, 2);
  assert.throws(() => new Brace(new Square(), { glyph: "solid" as any }), /glyph must be/);
});

test("the default brace is CE's filled outline", () => {
  assert.equal(new Brace(new Square()).glyph, "filled");
  same(new Brace(new Square()), ce.braces.square, "default");
  same(new BraceBetweenPoints([0, 0, 0], [1, 2, 0]), ce.braces.between, "default between");
});

test('glyph: "stroke" is the brace of 0.20, point for point', () => {
  const b = new Brace(new Square(), { glyph: "stroke" });
  assert.equal(b.fillOpacity, 0);
  assert.equal(b.strokeWidth, 4);
  assert.deepEqual(b.points, new Brace(new Square(), { glyph: "stroke", sharpness: 9 }).points);
  assert.equal(b.points.length, 20);
  // Digests of the points as they were in 0.20.0, where there was no other.
  const digest = (m: any) => createHash("sha256").update(JSON.stringify(m.points.map((q: number[]) =>
    q.map((v) => v.toFixed(9).replace(/^-0\.0+$/, "0.000000000"))))).digest("hex").slice(0, 16);
  assert.equal(digest(b), "986105cb014c65d0");
  assert.equal(digest(new BraceBetweenPoints([0, 0, 0], [1, 2, 0], { glyph: "stroke" })), "214d62c15a47d1cd");
  near(b.getTip(), [0, -1.52, 0], 1e-12);
  near(b.getBraceDirection(), DOWN, 1e-12);
});

test("tip and direction of a filled brace follow it when it moves and turns", () => {
  const b = new Brace(new Square(), filled);
  const tip = b.getTip();
  b.shift([1, 2, 0]);
  near(b.getTip(), [tip[0] + 1, tip[1] + 2, 0], 1e-9);
  b.rotate(PI / 2);
  near(b.getBraceDirection(), RIGHT, 1e-9);
});

test("ArcBrace is CE's, for arcs of every size and place", () => {
  same(new ArcBrace(new Arc({ radius: 1.5, startAngle: 0, angle: TAU / 3 }), { direction: LEFT }), ce.arcBraces.inside, "inside", ARC);
  same(new ArcBrace(new Arc({ radius: 3, startAngle: 0, angle: (5 * PI) / 6 })), ce.arcBraces.outside, "outside", ARC);
  same(new ArcBrace(new Arc({ radius: 0.5, startAngle: 0, angle: PI })), ce.arcBraces.small, "small", ARC);
  same(new ArcBrace(new Arc({ radius: 0.2, startAngle: 0, angle: (3 * PI) / 2 })), ce.arcBraces.tiny, "tiny", ARC);
  same(new ArcBrace(), ce.arcBraces.default, "default", ARC);
  same(new ArcBrace(new Arc({ radius: 2, startAngle: 0.5, angle: 1, arcCenter: [1, -1, 0] })), ce.arcBraces.offCentre, "off centre", ARC);
});

test("ArcBrace braces a moved, scaled arc where it is now", () => {
  const arc = new Arc({ radius: 1, startAngle: 0.5, angle: 1 });
  arc.scale(2, { aboutPoint: [0, 0, 0] });
  arc.shift([1, -1, 0]);
  same(new ArcBrace(arc), ce.arcBraces.offCentre, "moved", ARC);
});

test("LineBrace sits on the left of the line, or on the side asked for", () => {
  const flat = new LineBrace(new Line([-1, 0, 0], [1, 0, 0]));
  assert.equal(flat.glyph, "filled");
  near(flat.getBraceDirection(), UP, 1e-6);
  near(flat.getTip(), [0, 0.472985, 0], 1e-5);
  const up = new LineBrace(new Line([0, 0, 0], [0, 2, 0]));
  near(up.getTip(), [-0.472985, 1, 0], 1e-5);
  const below = new LineBrace(new Line([0, 0, 0], [2, 2, 0]), { direction: DOWN });
  const d = 0.472985 / Math.SQRT2;
  near(below.getTip(), [1 + d, 1 - d, 0], 1e-5);
  const stroked = new LineBrace(new Line([0, 0, 0], [0, 2, 0]), { glyph: "stroke" });
  near(stroked.getTip(), [-0.52, 1, 0], 1e-9);
});

test("a stroked ArcBrace reports its tip on the curve", () => {
  const b = new ArcBrace(new Arc({ radius: 2, startAngle: -0.5, angle: 1 }), { glyph: "stroke" });
  const tip = b.getTip();
  assert.ok(Math.abs(tip[1]) < 1e-9 && tip[0] > 2.2, String(tip));
});

const textLabel = { labelConstructor: (t: string) => new Text(t) };

test("BraceLabel.shiftBrace moves the brace and the label and keeps the options", () => {
  const l = new BraceLabel(new Square(), "a", { ...textLabel, braceConfig: filled, buff: 0.5 });
  const label = l.label;
  const other = new Square().shift([3, 1, 0]);
  assert.equal(l.shiftBrace(other), l);
  assert.equal(l.label, label);
  assert.deepEqual(l.submobjects, [l.brace, l.label]);
  assert.equal(l.brace.glyph, "filled");
  near(l.brace.getTip(), [3, 0 - 0.5 - 0.272985, 0], 1e-5);
  assert.ok(l.label.getTop()[1] < l.brace.getTip()[1]);
  assert.ok(Math.abs(l.label.getCenter()[0] - 3) < 1e-6);
  l.shiftBrace([new Square(), other], { direction: UP });
  near(l.brace.getBraceDirection(), UP, 1e-6);
  near([l.brace.getTip()[0]], [1.5], 1e-6);
});

test("BraceLabel.changeLabel and changeBraceLabel replace the label in place", () => {
  const l = new BraceLabel(new Square(), "a", textLabel);
  const brace = l.brace;
  l.changeLabel("b");
  assert.equal((l.label as any).text, "b");
  assert.equal(l.brace, brace);
  assert.deepEqual(l.submobjects, [l.brace, l.label]);
  l.changeBraceLabel(new Square().shift([2, 0, 0]), "c");
  assert.equal((l.label as any).text, "c");
  assert.ok(Math.abs(l.label.getCenter()[0] - 2) < 1e-6);
  assert.deepEqual(l.submobjects, [l.brace, l.label]);
});

test("BraceLabel.creationAnim grows the brace and fades the label in", async () => {
  const l = new BraceLabel(new Square(), "a", textLabel);
  const anim = l.creationAnim();
  assert.ok(anim instanceof AnimationGroup);
  assert.ok((anim as any).animations[0] instanceof GrowFromCenter);
  assert.ok((anim as any).animations[1] instanceof FadeIn);
  const scene = new Scene({ fps: 10 });
  await scene.play(anim);
  near(l.brace.getTip(), ce.braces.square.tip, 1e-6);
});
