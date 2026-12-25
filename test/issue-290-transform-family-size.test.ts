// Transform between families of different shape: both get the same members
// first, as in Manim CE's align_data. The numbers were read from CE 0.22.1.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { Transform, ReplacementTransform } from "../src/animation/Animation.ts";
import { Arrow, Circle, Line, Square } from "../src/mobject/geometry.ts";
import { VGroup, VMobject } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { Scene } from "../src/scene/Scene.ts";

before(async () => { await loadVectorFont(); });

const linear = (t: number) => t;
const three = () => new VGroup(new Circle().shift([-2, 0, 0]), new Circle(), new Circle().shift([2, 0, 0]));
const drawn = (m: any): any[] => m.getFamily().filter((p: any) => p.points.length);
/** x of the centre, width and stroke opacity of every outline. */
const state = (m: any) => drawn(m).map((p) => [p.getCenter()[0], p.getWidth(), p.strokeOpacity].map((v) => Math.round(v * 100) / 100 + 0));
const play = (a: any, b: any) => {
  const t = new Transform(a, b, { rateFunc: linear }).begin();
  return [0, 0.5, 1].map((alpha) => { t.interpolate(alpha); return state(a); });
};

test("an outline into a group, and back", () => {
  const apart = [[-2, 2, 1], [0, 2, 1], [2, 2, 1]], half = [[-1, 2, 1], [0, 2, 0.5], [1, 2, 0.5]], one = [[0, 2, 1], [0, 2, 0], [0, 2, 0]];
  assert.deepEqual(play(new Square(), three()), [one, half, apart]);
  assert.deepEqual(play(three(), new Square()), [apart, half, one]);
  assert.deepEqual(play(new VGroup(new Square()), three()), [one, half, apart]);
});

test("new members are spread over the old ones, at every depth", () => {
  const row = () => new VGroup(...[0, 1, 2, 3, 4].map((x) => new Square().shift([x, 0, 0])));
  assert.deepEqual(play(new VGroup(new Square(), new Circle()), row())[1], [[0, 2, 1], [0.5, 2, 0.5], [1, 2, 0.5], [1.5, 2, 1], [2, 2, 0.5]]);
  assert.deepEqual(play(new VGroup(new VGroup(new Square())), new VGroup(new Circle(), three())), [
    [[0, 2, 1], [0, 2, 0], [0, 2, 0], [0, 2, 0]], [[0, 2, 1], [-1, 2, 0.5], [0, 2, 0.5], [1, 2, 0.5]], [[0, 2, 1], [-2, 2, 1], [0, 2, 1], [2, 2, 1]],
  ]);
});

test("after the last frame the mobject looks like its target", async () => {
  const visible = (m: any) => drawn(m).filter((p) => p.fillOpacity > 0 || p.strokeOpacity > 0)
    .map((p) => [...p.getCenter(), p.getWidth(), p.getHeight()].map((v: number) => Math.round(v * 1e6)).join()).sort();
  const pairs: Array<() => [any, any]> = [
    () => [new Square(), new Text("hello")], () => [new Text("hi"), new Text("hello world")], () => [new Text("hello"), new Text("hi")],
    () => [new Line([-1, 0, 0], [1, 0, 0]), new Arrow([-1, 1, 0], [1, -1, 0])], () => [new Arrow([-1, 1, 0], [1, -1, 0]), new Square()],
  ];
  for (const pair of pairs) {
    const [a, b] = pair(), wanted = visible(b), scene = new Scene();
    scene.add(a);
    await scene.play(new Transform(a, b, { runTime: 0.1 }));
    assert.deepEqual([...new Set(visible(a))], [...new Set(wanted)]);
    assert.deepEqual(visible(b), wanted, "the target is not touched");
    const back = pair()[0], start = visible(back);
    await scene.play(new Transform(a, back, { runTime: 0.1 }));
    assert.deepEqual([...new Set(visible(a))], [...new Set(start)], "and back again");
  }
});

test("members that are added take the look a morph does not blend", () => {
  const target = three();
  for (const m of target.submobjects as VMobject[]) { m.lineCap = "butt"; m.opacity = 0.5; }
  const a = new VGroup(new Square());
  new Transform(a, target).begin().finish();
  assert.deepEqual((a.submobjects as VMobject[]).slice(1).map((m) => [m.lineCap, m.opacity]), [["butt", 0.5], ["butt", 0.5]]);
});

test("families of one shape keep their members", () => {
  const a = three(), kids = [...a.submobjects];
  const from = kids.map((m) => m.copy());
  const t = new ReplacementTransform(a, new VGroup(new Square(), new Square(), new Square()), { rateFunc: linear }).begin();
  assert.ok(a.submobjects.every((m, i) => m === kids[i]) && a.submobjects.length === 3);
  t.interpolate(0);
  a.submobjects.forEach((m, i) => assert.deepEqual(m.points[0], from[i].points[0]));
});

test("a member's updaters are not copied, and a group keeps the members it had", () => {
  const square = new Square();
  let calls = 0;
  square.addUpdater(() => { calls++; });
  new Transform(square, three()).begin().finish();
  square.update(0.1);
  assert.equal(calls, 1);
  const pair = new VGroup(new Square(), new Circle()), kids = [...pair.submobjects];
  new Transform(pair, three()).begin().finish();
  assert.ok(kids.every((k) => pair.submobjects.includes(k)));
});
