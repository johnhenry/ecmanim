// An anchored play() (at / offset) holds before it starts. Animations built
// before the call -- `.animate` builders inside AnimationGroup / LaggedStart /
// Succession / Repeat, a builder already built, and ApplyFunction-style
// self-transforms -- used to keep the target they computed when they were
// built, undoing what updaters did during the hold. They now re-derive it
// when the play starts: the anchored play equals "wait, build, play".
import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { Dot, Square } from "../src/mobject/geometry.ts";
import { AnimationGroup, LaggedStart, Succession } from "../src/animation/composition.ts";
import { Repeat } from "../src/animation/repeat.ts";
import {
  ApplyFunction, ApplyMatrix, ApplyPointwiseFunctionToCenter, CyclicReplace, ScaleInPlace, Swap, TransformAnimations, TransformFromCopy,
} from "../src/animation/transform_extra.ts";
import { FocusOn, GrowFromCenter, GrowFromEdge, ShrinkToCenter, SpinInFromNothing } from "../src/animation/extra.ts";
import { ShowCreationThenDestructionAround, ShowCreationThenFadeAround, ShowPassingFlashAround } from "../src/animation/indication_extra.ts";
import { ChangeSpeed } from "../src/animation/specialized.ts";

const FPS = 30;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

// Run `play` twice: anchored at t=1 (animations built before the hold), and as
// wait(1) followed by building the animations and playing them. Compare every
// frame of every mobject's center and width.
async function compare(build: (mobs: any[]) => any, nMobs = 2) {
  const run = async (anchored: boolean) => {
    const s = new Scene({ fps: FPS, markers: { cues: [{ name: "go", t: 1 }] } });
    const mobs = Array.from({ length: nMobs }, (_, i) => {
      const d = new Square({ sideLength: 0.5 }).shift([i - 1, 0, 0]);
      d.addUpdater((m: any, dt: number) => m.shift([dt, dt / 2, 0]));
      return d;
    });
    s.add(...mobs);
    const frames: number[][] = [];
    s.frameHandler = async (ms: any[]) => {
      frames.push(ms.flatMap((m: any) => [...m.getCenter().map(r6), r6(m.getWidth())]));
    };
    if (anchored) {
      const anim = build(mobs);
      await s.play(anim, { at: "cue:go", runTime: 0.5 });
    } else {
      await s.wait(1);
      await s.play(build(mobs), { runTime: 0.5 });
    }
    await s.wait(0.2);
    return frames;
  };
  const anchored = await run(true);
  const reference = await run(false);
  assert.equal(anchored.length, reference.length);
  assert.deepEqual(anchored, reference);
}

test("anchored play: .animate builders inside AnimationGroup use their target at play time", async () => {
  await compare(([a, b]) => new AnimationGroup([a.animate.shift([0, 1, 0]), b.animate.scale(1.5)]));
});

test("anchored play: .animate builders inside LaggedStart and Succession use their target at play time", async () => {
  await compare(([a, b]) => new LaggedStart([a.animate.shift([0, 1, 0]), b.animate.rotate(0.5)], { lagRatio: 0.3 }));
  await compare(([a, b]) => new Succession([a.animate.shift([0, -1, 0]), b.animate.shift([1, 0, 0])]));
});

test("anchored play: nested groups and Repeat are walked", async () => {
  await compare(([a, b]) => new AnimationGroup([new LaggedStart([a.animate.shift([0, 1, 0])]), b.animate.scale(0.5)]));
  await compare(([a]) => new Repeat(a.animate.shift([0, 1, 0]).build(), { count: 2 }), 1);
});

test("anchored play: a builder already built (Transform) uses its target at play time", async () => {
  await compare(([a]) => a.animate.shift([0, 1, 0]).build(), 1);
});

test("anchored play: ApplyFunction-style self-transforms use the mobject at play time", async () => {
  await compare(([a]) => new ApplyFunction((p: number[]) => [p[0] * 1.2, p[1] + 0.5, p[2]], a), 1);
  await compare(([a]) => new ApplyMatrix([[1, 0.3], [0, 1]], a), 1);
  await compare(([a]) => new ApplyPointwiseFunctionToCenter((p: number[]) => [p[0], p[1] + 1, p[2]], a), 1);
  await compare(([a]) => new ScaleInPlace(a, 1.7), 1);
});

test("anchored play: TransformFromCopy copies the source at play time", async () => {
  const run = async (anchored: boolean) => {
    const s = new Scene({ fps: FPS, markers: { cues: [{ name: "go", t: 1 }] } });
    const a = new Dot();
    a.addUpdater((m: any, dt: number) => m.shift([dt, 0, 0]));
    const target = new Square().shift([0, 2, 0]);
    s.add(a);
    const frames: string[] = [];
    s.frameHandler = async (ms: any[]) => {
      frames.push(ms.map((m: any) => m.getCenter().map(r6).join(",")).join(";"));
    };
    if (anchored) await s.play(new TransformFromCopy(a, target), { at: "cue:go", runTime: 0.5 });
    else { await s.wait(1); await s.play(new TransformFromCopy(a, target), { runTime: 0.5 }); }
    return frames;
  };
  assert.deepEqual(await run(true), await run(false));
});

// Byte-identical defaults: without an anchor (or with an anchor that doesn't
// move the clock) an animation built earlier keeps the target it was built
// with, as before.
test("un-anchored play keeps a prebuilt group's target (unchanged behaviour)", async () => {
  const s = new Scene({ fps: FPS });
  const d = new Dot();
  s.add(d);
  const group = new AnimationGroup([d.animate.shift([0, 1, 0])]);
  d.shift([2, 0, 0]);  // moved after the group was built
  await s.play(group, { runTime: 0.5 });
  assert.deepEqual(d.getCenter().map(r6), [0, 1, 0]);   // target built at the origin

  const s2 = new Scene({ fps: FPS, markers: { cues: [{ name: "now", t: 0 }] } });
  const d2 = new Dot();
  s2.add(d2);
  const group2 = new AnimationGroup([d2.animate.shift([0, 1, 0])]);
  d2.shift([2, 0, 0]);
  await s2.play(group2, { at: "cue:now", runTime: 0.5 });   // no hold: nothing re-derived
  assert.deepEqual(d2.getCenter().map(r6), [0, 1, 0]);
});

test("anchored play: GrowFromCenter / GrowFromEdge / ShrinkToCenter / SpinInFromNothing take their point at play time", async () => {
  // These take the point they grow from / shrink to from the mobject when
  // built; after the hold it has moved, so they used to grow towards the old spot.
  await compare(([a, b]) => new AnimationGroup([new GrowFromCenter(a), new GrowFromEdge(b, [0, 1, 0])]));
  await compare(([a, b]) => new AnimationGroup([new ShrinkToCenter(a), new SpinInFromNothing(b)]));
});

test("anchored play: animations of several mobjects, or of a shape about one, look at them at play time", async () => {
  await compare(([a, b]) => new Swap(a, b));
  await compare(([a, b, c]) => new CyclicReplace(a, b, c), 3);
  await compare(([a]) => new FocusOn(a), 1);
  await compare(([a]) => new ShowPassingFlashAround(a), 1);
  await compare(([a]) => new ShowCreationThenDestructionAround(a), 1);
  await compare(([a]) => new ShowCreationThenFadeAround(a), 1);
});

test("anchored play: ChangeSpeed and TransformAnimations are walked", async () => {
  await compare(([a]) => new ChangeSpeed(new ScaleInPlace(a, 2), { 0.5: 2 }), 1);
  await compare(([a, b]) => new ChangeSpeed([a.animate.shift([0, 1, 0]), new ScaleInPlace(b, 2)], { 0.5: 2 }));
  await compare(([a, b]) => new TransformAnimations(new ScaleInPlace(a, 2), new ScaleInPlace(b, 0.5)));
});
