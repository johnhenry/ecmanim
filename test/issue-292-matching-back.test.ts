// After a matching transform the target is in the scene and the source looks
// as before, as in Manim CE's TransformMatchingAbstractBase.clean_up_from_scene.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { TransformMatchingShapes, TransformMatchingStrings, TransformMatchingTex } from "../src/animation/transform_matching.ts";
import { TransformMatchingAuto } from "../src/animation/auto_matching.ts";
import { FadeIn, FadeOut } from "../src/animation/Animation.ts";
import { Repeat } from "../src/animation/repeat.ts";
import { ChangeSpeed } from "../src/animation/specialized.ts";
import { AnimationGroup, LaggedStart, Succession } from "../src/animation/composition.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { Text } from "../src/mobject/text/Text.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { Scene } from "../src/scene/Scene.ts";

before(async () => { await loadVectorFont(); await initMathTex(); });

const look = (m: any) => m.getFamily().map((p: any) => [p.points.map((q: number[]) => [...q]), p.fillColor.toHex(), p.fillOpacity, p.strokeOpacity, p.opacity]);
/** The same mobjects in the same order. (A failing deepEqual would print them whole.) */
const same = (found: any[], wanted: any[], message = ""): void =>
  assert.ok(found.length === wanted.length && found.every((m, i) => m === wanted[i]), `${message}: other mobjects than expected (${found.length} of ${wanted.length})`);
const quick = { runTime: 0.1 };
const makers = { Text: (s: string) => new Text(s), MathTex: (s: string) => new MathTex(s) };

for (const Kind of [TransformMatchingTex, TransformMatchingShapes, TransformMatchingAuto, TransformMatchingStrings] as any[]) {
  for (const [name, make] of Object.entries(makers)) {
    test(`${Kind.name}, ${name}: there and back, and on to a third`, async () => {
      const a = make("a+b"), b = make("b+c+a"), c = make("c"), scene = new Scene();
      const looks = [a, b, c].map(look);
      const parts = [...a.submobjects];
      scene.add(new Square(), a);
      for (const [from, to] of [[a, b], [b, a], [a, b], [b, c]]) {
        await scene.play(new Kind(from, to, quick));
        same(scene.mobjects.slice(1), [to]);
        [a, b, c].forEach((m, i) => assert.deepEqual(look(m), looks[i]));
      }
      same(a.submobjects, parts, "the same parts, not copies");
    });
  }
}

test("during the animation it is the source that moves", async () => {
  const a = new Text("ab"), b = new Text("ba").shift([0, 2, 0]), scene = new Scene();
  scene.add(a);
  const seen: number[] = [];
  scene.frameHandler = Object.assign(async () => { seen.push(a.getCenter()[1]); }, {}) as any;
  await scene.play(new TransformMatchingShapes(a, b, { runTime: 0.5 }));
  assert.ok(seen.length > 5 && seen[seen.length - 1] > 1.5, String(seen));
  assert.ok(Math.abs(a.getCenter()[1]) < 1e-9);
});

test("in a group of animations, and in a Succession with its way back", async () => {
  const a = new Text("a+b"), b = new Text("b+c+a"), other = new Square(), was = look(a), scene = new Scene();
  scene.add(a);
  await scene.play(new AnimationGroup([new TransformMatchingShapes(a, b, quick)]));
  same(scene.mobjects, [b]);
  await scene.play(new Succession([new TransformMatchingShapes(b, a, quick), new TransformMatchingShapes(other, new Square(), quick)]));
  assert.ok(scene.mobjects.includes(a) && !scene.mobjects.includes(b));
  assert.deepEqual(look(a), was);
});

test("a source that is part of a mobject in the scene: the target takes its place there", async () => {
  for (const Kind of [TransformMatchingShapes, TransformMatchingStrings] as any[]) {
    const a = new Text("a+b"), b = new Text("b+c+a").shift([0, 2, 0]), other = new Square(), slide = new VGroup(a, other), scene = new Scene();
    const looks = [a, b].map(look);
    scene.add(new VGroup(slide));
    const [top] = scene.mobjects;
    for (const [from, to] of [[a, b], [b, a], [a, b]]) {
      await scene.play(new Kind(from, to, quick));
      same(scene.mobjects, [top], "drawn once");
      assert.deepEqual(slide.submobjects, [to, other]);
      [a, b].forEach((m, i) => assert.deepEqual(look(m), looks[i]));
    }
  }
});

// Whole chains in one play. After each: only the last target, and everything looks as made.
const wraps: Record<string, (anims: any[]) => any> = {
  Succession: (l) => new Succession(l),
  "AnimationGroup, one after the other": (l) => new AnimationGroup(l, { lagRatio: 1 }),
  "AnimationGroup at once": (l) => new AnimationGroup(l),
  LaggedStart: (l) => new LaggedStart(l, { lagRatio: 0.5 }),
  "LaggedStart with a pause": (l) => new LaggedStart(l, { lagRatio: 1.5 }),
  "groups in a Succession": (l) => new Succession(l.map((a) => new AnimationGroup([a]))),
  "wrapped animations": (l) => new Succession(l.map((a) => new ChangeSpeed(a, { 0: 1, 1: 2 }))),
};
for (const Kind of [TransformMatchingTex, TransformMatchingShapes, TransformMatchingAuto, TransformMatchingStrings] as any[]) {
  for (const [name, wrap] of Object.entries(wraps)) {
    test(`${Kind.name} chains in ${name}`, async () => {
      for (const chain of ["ab", "aba", "abab", "abc", "abca"]) {
        for (const inGroup of [false, true]) {
          const m: Record<string, any> = { a: new Text("a+b"), b: new Text("b+c+a").shift([0, 2, 0]), c: new Text("c-a") };
          const looks = Object.values(m).map(look), other = new Square(), group = new VGroup(m.a, other), scene = new Scene();
          scene.add(inGroup ? group : m.a);
          const steps = [...chain].slice(1).map((to, i) => new Kind(m[chain[i]], m[to], quick));
          await scene.play(wrap(steps));
          const last = m[chain.at(-1)!];
          same(scene.mobjects, [inGroup ? group : last], `${chain} ${inGroup}`);
          if (inGroup) same(group.submobjects, [last, other], chain);
          Object.values(m).forEach((x, i) => assert.deepEqual(look(x), looks[i], `${chain} ${"abc"[i]}`));
        }
      }
    });
  }
}

test("in a chain, each step shows its own source moving, whole", async () => {
  const a = new Text("a+b"), b = new Text("b+c+a").shift([0, 2, 0]), scene = new Scene({ fps: 10 }), seen: any[] = [];
  scene.add(a);
  scene.frameHandler = (async () => { seen.push([scene.mobjects.includes(a), scene.mobjects.includes(b), a.getCenter()[1], b.getCenter()[1], a.submobjects.length]); }) as any;
  await scene.play(new Succession([new TransformMatchingShapes(a, b, { runTime: 1 }), new TransformMatchingShapes(b, a, { runTime: 1 })]));
  assert.deepEqual(seen.slice(0, 9).map((s) => s.slice(0, 2)), Array(9).fill([true, false]));
  assert.deepEqual(seen.slice(10, 19).map((s) => s.slice(0, 2)), Array(9).fill([false, true]));
  assert.ok(seen[5][2] > 0.3 && seen[15][3] < 1.7);
});

test("a chain that goes there and back, and a yoyo, end with the first", async () => {
  for (const make of [
    (a: any, b: any, c: any) => new Succession([new TransformMatchingShapes(a, b, quick), new TransformMatchingShapes(b, c, quick)], { rateFunc: (t: number) => 1 - Math.abs(1 - 2 * t) }),
    (a: any, b: any) => new Repeat(new TransformMatchingShapes(a, b, quick), { count: 2, yoyo: true }),
  ]) {
    const a = new Text("a+b"), b = new Text("b+c+a"), c = new Text("c"), was = look(a), scene = new Scene();
    scene.add(a);
    const animation = make(a, b, c);
    let last: any[] = [], lastLook: any;
    scene.frameHandler = (async () => { last = [...scene.mobjects]; lastLook = look(a); }) as any;
    await scene.play(animation);
    assert.ok(last.includes(a) && !last.includes(b) && !last.includes(c));
    assert.deepEqual(lastLook.map((l: any) => l[1]), was.map((l: any) => l[1]));
    if (animation instanceof Repeat) {
      same(scene.mobjects, [a]);
      assert.deepEqual(look(a).map((l) => l[2]), was.map((l) => l[2]));
    }
  }
});

test("between other animations of the same mobjects", async () => {
  const a = new Text("a+b"), b = new Text("b+c+a"), scene = new Scene();
  await scene.play(new Succession([new FadeIn(a, quick), new TransformMatchingShapes(a, b, quick)]));
  same(scene.mobjects, [b]);
  await scene.play(new Succession([new TransformMatchingShapes(b, a, quick), new FadeOut(a, quick)]));
  same(scene.mobjects, []);
});

test("a source in several places, or taken out while playing", async () => {
  const a = new Text("ab"), b = new Text("ba"), one = new VGroup(a), two = new VGroup(new Square(), a), scene = new Scene();
  scene.add(one, two, a);
  await scene.play(new TransformMatchingShapes(a, b, quick));
  same([one.submobjects[0], two.submobjects[1]], [b, b]);
  same(scene.mobjects, [one, two, b]);
  const c = new Text("c"), group = new VGroup(c, new Square()), other = new Scene();
  other.add(group);
  other.frameHandler = (async () => { group.remove(c); }) as any;
  await other.play(new TransformMatchingShapes(c, a, quick));
  assert.equal(group.submobjects.length, 1);
  assert.ok(!("-1" in group.submobjects) && other.mobjects.includes(a));
});
