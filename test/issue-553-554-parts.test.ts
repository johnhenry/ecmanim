// Parts that are out of their shape: what has faded out with a target can come in again (#554), and become() (#553).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addAnimated, enterScene, leaveScene } from "../src/animation/hand_over.ts";
import {
  AnimationGroup, Arrow, FadeIn, FadeOut, MoveToTarget, Restore, Scene, Square, Succession, Transform, TransformMatchingShapes, VGroup,
} from "../src/index.ts";
import { thereAndBack } from "../src/animation/rate_functions.ts";

const box = (x = 0, sideLength = 1): any => new Square({ sideLength, fillOpacity: 0.8, strokeOpacity: 0.5 }).moveTo([x, 0, 0]);
const drawn = (scene: any): any[] => scene.getMobjectFamilyMembers().filter((m: any) => m.points.length);
const look = (m: any): number[] => [m.fillOpacity, m.strokeOpacity];
const FULL = [0.8, 0.5];

/** Ways for a label to fade out because the target of its box is without it. */
const ways: Array<[string, (scene: any, shape: any, label: any) => Promise<any>]> = [
  ["Restore", async (scene, shape, label) => { scene.remove(label); shape.saveState(); scene.add(label); return new Restore(shape); }],
  [".animate.restore()", async (scene, shape, label) => { scene.remove(label); shape.saveState(); scene.add(label); return shape.animate.restore(); }],
  ["Transform into a box whose label is out", async (scene, shape) => { const other = box(3), t = box(3, 2).add(other); scene.add(t); scene.remove(other); return new Transform(shape, t); }],
  ["MoveToTarget", async (scene, shape) => { const other = box(3), t = box(3, 2).add(other); scene.add(t); scene.remove(other); shape.target = t; return new MoveToTarget(shape); }],
];
const wraps: Array<[string, (a: any) => any]> = [
  ["alone", (a) => a], ["in an AnimationGroup", (a) => new AnimationGroup([a, new FadeIn(box(5))])], ["first in a Succession", (a) => new Succession([a, new FadeIn(box(5))])], ["last in a Succession", (a) => new Succession([new FadeIn(box(5)), a])],
];
for (const [name, way] of ways) for (const [where, wrap] of wraps) {
  test(`a label that has faded out with its target is out and has its look: ${name}, ${where} (#554)`, async () => {
    const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label), seen: number[] = [];
    scene.add(shape);
    const anim = wrap(await way(scene, shape, label));
    scene.frameHandler = async () => { seen.push(drawn(scene).includes(label) ? label.fillOpacity : 0); };
    await scene.play(anim, { runTime: 1 });
    assert.ok(seen.every((x, i) => !i || x <= seen[i - 1] + 1e-9) && seen.some((x) => x > 0 && x < 0.8), seen.join(" "));
    assert.ok(!drawn(scene).includes(label) && shape.submobjects.includes(label));
    assert.deepEqual(look(label), FULL);
    // It goes with its box, and comes in again.
    await scene.play(shape.animate.shift([1, 0, 0]));
    assert.ok(!drawn(scene).includes(label));
    assert.ok(Math.abs(label.getCenter()[0] - shape.getCenter()[0]) < 1e-9);
    await scene.play(new FadeIn(label));
    assert.ok(drawn(scene).includes(label));
    assert.deepEqual(look(label), FULL);
  });
}

test("time that goes back shows the label again, and forward takes it out again (#554)", async () => {
  const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label), dot = box(5);
  scene.add(shape);
  scene.remove(label);
  shape.saveState();
  scene.add(label);
  const all: any = new Succession([new FadeIn(dot), new Restore(shape), new FadeIn(label)]);
  addAnimated(scene, [all]); all._enterScene(scene); all.begin(); enterScene(scene, all);
  const see = (t: number): unknown[] => { all.interpolate(t); return [drawn(scene).includes(label), Math.round(label.fillOpacity * 100)]; };
  const first = [0.2, 0.5, 0.6, 0.8].map(see);
  assert.deepEqual(first[0], [true, 80]);
  for (const order of [[3, 0, 2, 1], [2, 3, 1, 0]]) for (const i of order) assert.deepEqual(see([0.2, 0.5, 0.6, 0.8][i]), first[i], `${i}`);
  all.interpolate(1); all.finish(); leaveScene(scene, all);
  assert.deepEqual([drawn(scene).includes(label), ...look(label)], [true, ...FULL]);
});

test("a nested part, a part that is in front, a group and the tip of an arrow (#554)", async () => {
  // The label has a part of its own: both go, and both come in again.
  const one: any = new Scene({ fps: 4 }), inner = box(0, 0.3), label = box().add(inner), shape = box(0, 2).add(label);
  one.add(shape); one.remove(label); shape.saveState(); one.add(label);
  await one.play(new Restore(shape));
  assert.equal(drawn(one).length, 1);
  await one.play(new FadeIn(label));
  assert.deepEqual([drawn(one).length, ...look(inner)], [3, ...FULL]);
  // The inner one is drawn in front, so it is not faded, and stays.
  one.bringToFront(inner);
  await one.play(new Restore(shape));
  assert.deepEqual([drawn(one).includes(inner), drawn(one).includes(label), ...look(inner)], [true, false, ...FULL]);

  // A member of a group: the group is split, as after FadeOut.
  const two: any = new Scene({ fps: 4 }), a = box(-1), b = box(1), group = new VGroup(a, b), c = box(3), d = box(5), target = new VGroup(c, d);
  two.add(group, box(8).add(target));
  two.remove(d);
  await two.play(new Transform(group, target));
  assert.ok(drawn(two).includes(a) && !drawn(two).includes(b));
  await two.play(new FadeIn(b));
  assert.ok(drawn(two).includes(b));
  assert.deepEqual(look(b), FULL);

  const three: any = new Scene({ fps: 4 }), arrow: any = new Arrow([0, 0, 0], [2, 0, 0]), tip = arrow.tip, was = look(tip);
  three.add(arrow); three.remove(tip); arrow.saveState(); three.add(tip);
  await three.play(new Restore(arrow));
  assert.ok(!drawn(three).includes(tip));
  assert.deepEqual(look(tip), was);
});

test("a label that is there at the end of the animation stays (#554)", async () => {
  const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label);
  scene.add(shape); scene.remove(label); shape.saveState(); scene.add(label);
  await scene.play(new Restore(shape, { rateFunc: thereAndBack }));
  assert.ok(drawn(scene).includes(label));
  assert.deepEqual(look(label), FULL);
  // The FadeIn has the last word.
  await scene.play(new Restore(shape), new FadeIn(label));
  assert.ok(drawn(scene).includes(label));
  assert.deepEqual(look(label), FULL);
});

test("a part that is out of one shape and drawn in another stays when the other one moves", async () => {
  for (const move of [(m: any) => m.animate.shift([1, 0, 0]), (m: any) => { m.generateTarget().shift([1, 0, 0]); return new MoveToTarget(m); }, (m: any) => new Transform(m, m.copy().shift([1, 0, 0]))]) {
    const scene: any = new Scene({ fps: 4 }), dot = box(), one = box(0, 2).add(dot), other = box(3, 2).add(dot);
    scene.add(one);
    scene.remove(dot);
    scene.add(other);
    assert.ok(drawn(scene).includes(dot));
    await scene.play(move(other));
    assert.deepEqual([drawn(scene).includes(dot), ...look(dot)], [true, ...FULL]);
  }
});

test("a shape that comes in, and one that is taken up again later in a Succession (#554)", async () => {
  // The group in the crate lost a member. The crate comes in whole, and turns into one without that member.
  const one: any = new Scene({ fps: 4 }), a = box(-1), b = box(1), crate = box(0, 5).add(new VGroup(a, b)), gone = box(1), target = box(0, 5).add(new VGroup(box(-1), gone)), around = box(9).add(target);
  one.add(around, crate.submobjects[0]);
  one.remove(gone, b);
  one.add(b);
  await one.play(new Transform(crate, target));
  assert.deepEqual([drawn(one).includes(a), drawn(one).includes(b), ...look(b)], [true, false, ...FULL]);
  // Moved, it comes in whole too.
  one.remove(crate);
  one.add(crate.submobjects[0]);
  one.remove(b);
  one.add(b);
  await one.play(crate.animate.shift([1, 0, 0]));
  assert.deepEqual([drawn(one).includes(a), drawn(one).includes(b), ...look(b)], [true, true, ...FULL]);

  // The card fades out with the box, comes in again, and its note is transparent then, as the last target has none.
  const two: any = new Scene({ fps: 4 }), note = box(0, 0.3), card = box().add(note), shape = box(0, 2).add(card), plain = () => new Transform(card, box());
  two.add(shape); two.remove(card); shape.saveState(); two.add(card);
  await two.play(new Succession([new Restore(shape), plain()]));
  assert.deepEqual([drawn(two).includes(card), drawn(two).includes(note), note.fillOpacity], [true, true, 0]);
});

test("the parts that become() gives are the shape's own (#553)", async () => {
  for (const make of [(m: any) => m.copy(), (m: any) => { const c = m.copy(); return c.copy(); }, (m: any) => m.generateTarget()]) {
    const scene: any = new Scene({ fps: 4 }), label = box(), shape = box(0, 2).add(label);
    scene.add(shape);
    await scene.play(new FadeOut(label));
    shape.become(make(shape));
    assert.equal(drawn(scene).length, 2);
    await scene.play(new Transform(shape, shape.copy().shift([1, 0, 0])));
    await scene.play(shape.animate.shift([1, 0, 0]));
    assert.deepEqual([drawn(scene).length, ...look(shape.submobjects[0])], [2, ...FULL]);
  }
});

test("a matching transform and a fade in the same play, as they were (#553)", async () => {
  // The parts of the target come in one by one, so the target is whole after it. So it is in Manim CE.
  const scene: any = new Scene({ fps: 4 }), label = box(3), target = box(3, 2).add(label), source = box(-3, 2).add(box(-3, 0.5));
  scene.add(source, target);
  scene.remove(label);
  await scene.play(new TransformMatchingShapes(source, target));
  assert.deepEqual([drawn(scene).includes(label), ...look(label)], [true, ...FULL]);
  // The label of the box fades out, so it is out, whatever the other box has.
  const s: any = new Scene({ fps: 4 }), own = box(), shape = box(0, 2).add(own);
  s.add(shape);
  await s.play(new FadeOut(own), new Transform(shape, box(3, 2).add(box(3))));
  assert.deepEqual([drawn(s).includes(shape), drawn(s).includes(own)], [true, false]);
});
