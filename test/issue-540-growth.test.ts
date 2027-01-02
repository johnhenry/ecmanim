// What a scene looks at when many mobjects come in grows in a straight line (#540). Counted, not timed: see laws.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnimationGroup, Create, FadeIn, FadeOut, Scene, Square, VGroup } from "../src/index.ts";
import { shown } from "../src/animation/hand_over.ts";
import { countWork } from "../src/core/work.ts";

const many = (n: number): Square[] => Array.from({ length: n }, () => new Square({ sideLength: 0.1 }));
const scene = (...there: any[]): Scene => { const s = new Scene({ fps: 2 }); (s as any).frameHandler = () => {}; s.add(...there); return s; };
const shape = (...parts: Square[]): Square => { const s = new Square(); s.add(...parts); return s; };

const ways: Record<string, (m: Square[]) => [Scene, (s: Scene) => unknown]> = {
  "add(...new ones)": (m) => [scene(), (s) => s.add(...m)],
  "add(...parts of a group)": (m) => [scene(new VGroup(...m)), (s) => s.add(...m)],
  "add(...parts of a shape)": (m) => [scene(shape(...m)), (s) => s.add(...m)],
  "a FadeIn for each new one": (m) => [scene(), (s) => s.play(...m.map((x) => new FadeIn(x)))],
  "a FadeIn for each part of a group": (m) => [scene(new VGroup(...m)), (s) => s.play(...m.map((x) => new FadeIn(x)))],
  "a FadeIn for each part of a group that is not there": (m) => { new VGroup(...m); return [scene(), (s) => s.play(...m.map((x) => new FadeIn(x)))]; },
  "one FadeIn of many parts": (m) => [scene(new VGroup(...m)), (s) => s.play(new FadeIn(...m))],
  "a Create for each": (m) => [scene(), (s) => s.play(...m.map((x) => new Create(x)))],
};
for (const [name, make] of Object.entries(ways)) test(`twice as many take at most 2.2 times the work: ${name}`, async () => {
  const work: number[] = [];
  for (const n of [50, 100, 200, 400]) {
    const m = many(n), [s, run] = make(m);
    work.push((await countWork(async () => { await run(s); })).mobjectsSearched);
    assert.ok(m.every((x) => s.mobjects.includes(x) || s.mobjects.some((top) => top.submobjects.includes(x))));
  }
  for (let i = 1; i < work.length; i++) assert.ok(work[i] > 0 && work[i] <= 2.2 * work[i - 1], work.join(", "));
});

/** Each mobject that the scene draws, as often as it does. */
const drawn = (s: Scene): any[] => s.mobjects.flatMap((m) => m.getFamily());

test("an animation that changes `submobjects` by hand when it begins: what comes in after it is still drawn once", async () => {
  class Takes extends FadeIn {
    private readonly change: () => void;
    constructor(m: Square, change: () => void) { super(m); this.change = change; }
    override begin(): void { super.begin(); this.change(); }
  }
  for (const where of ["first", "again"]) {
    const [a, b, c] = many(3), group = new VGroup(a), s = scene(group);
    // `b` gets into the group while the scene has just looked what it draws.
    await s.play(new FadeIn(c), new Takes(where === "first" ? many(1)[0] : c, () => { if (!group.submobjects.includes(b)) group.submobjects.push(b); }), new FadeIn(b));
    assert.equal(drawn(s).filter((m) => m === b).length, 1, where);
    assert.ok(group.submobjects.includes(b) && s.mobjects.includes(group), "in its place in the group");

    // And `a` gets out of it.
    await s.play(new FadeIn(c), new Takes(many(1)[0], () => { group.submobjects = [b]; }), new FadeIn(a));
    assert.equal(drawn(s).filter((m) => m === a).length, 1, `${where}: a`);
  }
});

test("what comes in and has the same mobject in two of its members: a shape in it that is there stays as it is", async () => {
  const [a, b, note] = many(3), s = scene(a);
  a.add(note);
  s.remove(note);
  await s.play(new FadeIn(new VGroup(a, new VGroup(a, b))));
  assert.ok(shown(s).has(a) && !shown(s).has(note));
});

test("what goes in the same play() in which it came in stays away", async () => {
  const [a] = many(1), s = scene();
  await s.play(new FadeIn(a), new FadeOut(a));
  assert.deepEqual(drawn(s), []);
  await s.play(new AnimationGroup([new FadeIn(a), new FadeOut(a)]));
  assert.deepEqual(drawn(s), []);
});

test("submobjects and scene.mobjects changed by hand between two calls are seen", async () => {
  const [a, b, c] = many(3), group = new VGroup(a), s = scene(group);
  group.submobjects.push(b);
  s.add(b);
  assert.deepEqual(s.mobjects, [a, b], "b was in the group and is on top now");
  s.mobjects.push(c);
  s.add(c);
  await s.play(new FadeIn(c), new FadeIn(a));
  assert.deepEqual(s.mobjects, [a, b, c]);
  s.mobjects = [b];
  await s.play(new FadeIn(b), new FadeIn(a));
  assert.deepEqual(s.mobjects, [b, a]);
});

test("replace() by a member of the same group: it is there once", () => {
  const [a, b, c] = many(3), group = new VGroup(a, b, c), s = scene(group);
  s.replace(a, c);
  assert.deepEqual(group.submobjects, [c, b]);
  assert.deepEqual(drawn(s).filter((m) => m !== group), [c, b]);
});

test("replace() by another part of the same shape: it is there once, and moves once", () => {
  const [a, b, c] = many(3), box = shape(a, b, c), s = scene(box);
  s.replace(a, b);
  assert.deepEqual(box.submobjects, [b, c]);
  assert.deepEqual(drawn(s), [box, b, c]);
  const x = b.getCenter()[0];
  box.shift([1, 0, 0]);
  assert.ok(Math.abs(b.getCenter()[0] - x - 1) < 1e-9);
});
