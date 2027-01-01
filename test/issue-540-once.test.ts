// #540: a part of a group that is in the scene already is drawn once when it comes in again. The rule is in src/core/drawn_parts.ts, 7.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnimationGroup, Create, FadeIn, FadeOut, LaggedStart, ReplacementTransform, Scene, Square, Succession, VGroup } from "../src/index.ts";
import { enterScene, leaveScene } from "../src/animation/hand_over.ts";

const box = (sideLength = 1): any => new Square({ sideLength, fillOpacity: 1 });
/** `a` and `b` in a group, or in a square of their own, and `over` above them. */
function setting(shape: boolean) {
  const scene: any = new Scene({ fps: 8 }), a = box(), b = box(), over = box();
  const group: any = shape ? box(4).add(a, b) : new VGroup(a, b), names = new Map([[a, "a"], [b, "b"], [over, "over"], [group, "square"]]);
  scene.add(group, over);
  const order = (): string => scene.getMobjectFamilyMembers().filter((m: any) => m.points.length).map((m: any) => names.get(m)).join(" ");
  const seen = new Set<string>();
  scene.frameHandler = async () => { seen.add(order()); };
  return { scene, a, b, over, group, order, seen, start: order() };
}
type Setting = ReturnType<typeof setting>;

const inPlace: Array<[string, (s: Setting) => any[]]> = [
  ["FadeIn", ({ a }) => [new FadeIn(a)]],
  ["two FadeIns", ({ a, b }) => [new FadeIn(a), new FadeIn(b)]],
  ["Create", ({ a }) => [new Create(a)]],
  ["AnimationGroup", ({ a, b }) => [new AnimationGroup([new FadeIn(a), new Create(b)])]],
  ["LaggedStart", ({ a, b }) => [new LaggedStart([new FadeIn(a), new FadeIn(b)])]],
  ["Succession", ({ a, b }) => [new Succession([new FadeIn(a), new FadeIn(b)])]],
];
for (const [name, make] of inPlace) for (const shape of [false, true]) test(`in its place, in a ${shape ? "square" : "VGroup"}: ${name}`, async () => {
  const s = setting(shape);
  await s.scene.play(...make(s), { runTime: 1 });
  assert.deepEqual([...s.seen], [s.start]);
  assert.equal(s.order(), s.start);
  assert.ok(s.scene.mobjects.includes(s.group), "the group is whole");
  assert.deepEqual([s.a.fillOpacity, s.b.fillOpacity], [1, 1]);
  await s.scene.play(new FadeOut(s.a));
  assert.equal(s.order(), s.start.replace("a ", ""), "and it can fade out");
  await s.scene.play(new FadeOut(s.group));
  assert.equal(s.order(), "over");
});

const onTop: Array<[string, (s: Setting) => unknown, string]> = [
  ["FadeIn of two", ({ scene, a, b }) => scene.play(new FadeIn(a, b)), "over a b"],
  ["FadeIn of two in a Succession", ({ scene, a, b }) => scene.play(new Succession([new FadeIn(a, b)])), "over a b"],
  ["FadeIn of a new group", ({ scene, a, b }) => scene.play(new FadeIn(new VGroup(a, b))), "over a b"],
  ["add()", ({ scene, a }) => scene.add(a), "b over a"],
  ["add() twice", ({ scene, a }) => scene.add(a).add(a), "b over a"],
  ["add() of two", ({ scene, a, b }) => scene.add(a, b), "over a b"],
  ["add() of a new group", ({ scene, a, b }) => scene.add(new VGroup(b, a)), "over b a"],
];
for (const [name, act, end] of onTop) for (const shape of [false, true]) test(`on top, out of a ${shape ? "square" : "VGroup"}: ${name}`, async () => {
  const s = setting(shape);
  await act(s);
  const wanted = shape ? `square ${end}` : end;
  assert.equal(s.order(), wanted);
  assert.ok([...s.seen].every((order) => order === wanted), [...s.seen].join(", "));
  await s.scene.play(new FadeOut(s.a));
  assert.equal(s.order(), wanted.replace(/ ?\ba\b/, ""));
});

test("of a group and its part that are both named, the later one takes the part", () => {
  for (const [shape, wanted] of [[false, "b a"], [true, "square b a"]] as const) for (const [act, all] of [
    [(s: Setting) => s.scene.bringToFront(s.group, s.a), `over ${wanted}`], [(s: Setting) => s.scene.bringToBack(s.group, s.a), `${wanted} over`],
    [(s: Setting) => s.scene.removeAllExcept(s.group, s.a), wanted], [(s: Setting) => s.scene.add(s.group, s.a), shape ? "square b over a" : "b over a"],
    [(s: Setting) => s.scene.bringToFront(s.a, s.group), `over ${shape ? "square " : ""}a b`],
  ] as const) {
    const s = setting(shape);
    act(s);
    assert.equal(s.order(), all);
  }
});

test("what takes the place of something else leaves its own place", async () => {
  for (const shape of [false, true]) for (const act of [(s: Setting) => s.scene.replace(s.over, s.a), (s: Setting) => s.scene.play(new ReplacementTransform(s.over, s.a))]) {
    const s = setting(shape);
    await act(s);
    assert.equal(s.order(), shape ? "square b a" : "b a");
  }
  const s = setting(false);
  s.scene.replace(s.a, s.b);
  assert.equal(s.order(), "b over");
});

test("what took the place of a part stays in the shape when the shape moves next, also when the part is in another shape", async () => {
  for (const through of [false, true]) {
    const scene: any = new Scene({ fps: 8 }), one = box(4), two = box(3), part = box(), b = box(), c = box();
    one.add(part); two.add(part);
    scene.add(one, two);
    const swaps = through ? [new ReplacementTransform(part, b), new ReplacementTransform(b, c)] : [new ReplacementTransform(part, c)];
    await scene.play(new Succession([...swaps, two.animate.shift([1, 0, 0]).build()]));
    const drawn = scene.getMobjectFamilyMembers();
    assert.deepEqual([part, b, c].map((m) => drawn.includes(m)), [false, false, true]);
    assert.ok(two.submobjects.includes(c) && Math.abs(c.getCenter()[0] - 1) < 1e-9 && c.fillOpacity === 1);
  }
});

test("a part that is out stays out when its shape takes a place and is moved there by a target from before", async () => {
  const scene: any = new Scene({ fps: 8 }), note = box(), card = box(1).add(note), shape = box(3).add(card), tip = box(), line = box(1).add(tip);
  scene.add(shape, line);
  scene.remove(tip);
  await scene.play(new Succession([new ReplacementTransform(card, line), shape.animate.shift([1, 0, 0]).build()]));
  const drawn = scene.getMobjectFamilyMembers();
  assert.deepEqual([shape, card, note, line, tip].map((m) => drawn.includes(m)), [true, false, false, true, false]);
  assert.ok(shape.submobjects.includes(line));
});

test("of two in the foreground, one takes the place of the other and is there once", () => {
  const { scene, a, b, order } = setting(false);
  scene.addForegroundMobject(a, b);
  scene.replace(a, b);
  scene.addForegroundMobject(b);
  assert.equal(order(), "over b");
});

test("time that goes back puts the parts into their group again, and forward on top", () => {
  for (const shape of [false, true]) {
    const s = setting(shape), anim: any = new Succession([new FadeIn(s.a), new FadeIn(s.a, s.b), new FadeOut(s.a)]);
    anim._enterScene(s.scene); anim.begin(); enterScene(s.scene, anim);
    const at = (t: number): string => { anim.interpolate(t); return s.order(); };
    const top = shape ? "square over a b" : "over a b";
    for (const t of [0.2, 0.5, 0.9, 0.2, 0.9, 0.5, 0.1]) assert.equal(at(t), t < 1 / 3 ? s.start : top, `${t}`);
    anim.interpolate(1); anim.finish(); leaveScene(s.scene, anim);
    assert.equal(s.order(), top.replace(" a", ""));
  }
});
