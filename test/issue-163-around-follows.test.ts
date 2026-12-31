// The rectangle of the ...Around animations moves with the mobject, as in ManimGL (#163).
import { test } from "node:test";
import assert from "node:assert/strict";
import { AnimationGroup, FlashAround, Scene, ShowCreationThenDestructionAround, ShowCreationThenFadeAround, ShowPassingFlashAround, Square, Succession, rate_functions } from "../src/index.ts";

const { linear } = rate_functions;

const near = (a: number, b: number, what = "", eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not ${b}`);
const Around = { ShowPassingFlashAround, ShowCreationThenDestructionAround, ShowCreationThenFadeAround } as Record<string, any>;
const move = (m: any, runTime: number) => m.animate({ rateFunc: linear, runTime }).shift([4, 1, 0]);

/** Per frame how far the rectangle's centre is from the mobject's, while it is in the scene. */
function watch(scene: any, mobject: any, path: any): { off: number[]; at: number[] } {
  const seen = { off: [] as number[], at: [] as number[] };
  scene.frameHandler = async (mobs: any[]) => {
    if (!mobs.some((m) => m.getFamily().includes(path))) return;
    const p = path.getCenter(), m = mobject.getCenter();
    seen.off.push(Math.hypot(p[0] - m[0], p[1] - m[1]));
    seen.at.push(m[0]);
  };
  return seen;
}

for (const [name, Cls] of Object.entries(Around)) {
  test(`${name}: with an animation in the same play(), before or after it in the list, and in a group`, async () => {
    for (const order of [(x: any, y: any) => [x, y], (x: any, y: any) => [y, x], (x: any, y: any) => [new AnimationGroup([x, y])]]) {
      const s = new Scene({ fps: 10 }), sq = new Square().shift([1, 1, 0]);
      s.add(sq);
      const anim = new Cls(sq, { runTime: 1 }), size = anim.path.getWidth();
      const seen = watch(s, sq, anim.path);
      await s.play(...order(anim, move(sq, 1)));
      assert.ok(seen.off.length >= 9 && new Set(seen.at).size >= 9, "it moves");
      seen.off.forEach((d, i) => near(d, 0, `frame ${i}`));
      near(anim.path.getWidth(), size, "its size");
      assert.deepEqual(s.mobjects.length, 1);
    }
  });

  test(`${name}: with an updater, with a function track, and with a mobject moved before play()`, async () => {
    for (const how of ["updater", "track", "before"]) {
      const s = new Scene({ fps: 10 }), sq = new Square();
      s.add(sq);
      const anim = new Cls(sq, { runTime: 1 });
      const seen = watch(s, sq, anim.path);
      if (how === "updater") sq.addUpdater((m: any, dt: number) => m.shift([dt, 0, 0]));
      if (how === "track") s.functionTrack(sq, "x", (t) => 3 * t);
      if (how === "before") sq.shift([2, 0, 0]);
      await s.play(anim);
      assert.ok(seen.off.length >= 9);
      seen.off.forEach((d, i) => near(d, 0, `${how}, frame ${i}`));
    }
  });

  test(`${name}: in a Succession it begins where the mobject is by then, and goes on with it`, async () => {
    const s = new Scene({ fps: 10 }), sq = new Square();
    s.add(sq);
    const anim = new Cls(sq, { runTime: 1 });
    const seen = watch(s, sq, anim.path);
    await s.play(new Succession([move(sq, 0.5), anim]), move(new Square(), 1));
    assert.ok(seen.off.length >= 9);
    seen.off.forEach((d, i) => near(d, 0, `frame ${i}`));
  });

  test(`${name}: about a mobject that keeps still its points do not change at all`, async () => {
    const s = new Scene({ fps: 10 }), sq = new Square().shift([0.1, 0.7, 0]);
    s.add(sq);
    const anim = new Cls(sq), before = JSON.stringify(anim.path.points);
    s.frameHandler = async () => { assert.equal(JSON.stringify(anim.path.points), before); };
    await s.play(anim);
  });
}

test("the segment stays in the cache, and its key knows the mobject's movement", async () => {
  const play = async (Cls: any, by: number) => {
    const s = new Scene({ fps: 10 }), sq = new Square();
    s.add(sq);
    await s.play(new Cls(sq, { runTime: 1 }), sq.animate({ runTime: 1 }).shift([by, 0, 0]));
    return s.playRecords[0];
  };
  for (const Cls of Object.values(Around)) {
    const one = await play(Cls, 1);
    assert.equal(one.uncached, undefined);
    assert.equal(one.hash, (await play(Cls, 1)).hash);
    assert.notEqual(one.hash, (await play(Cls, 2)).hash);
  }
});

test("suspendMobjectUpdating: true keeps the rectangle where it began; FlashAround has no updater in ManimGL either", async () => {
  for (const make of [(m: any) => new ShowPassingFlashAround(m, { suspendMobjectUpdating: true }), (m: any) => new FlashAround(m)]) {
    const s = new Scene({ fps: 10 }), sq = new Square();
    s.add(sq);
    const anim = make(sq);
    s.frameHandler = async () => { near(anim.path.getCenter()[0], 0); };
    await s.play(anim, move(sq, 1), { runTime: 1 });
  }
});
