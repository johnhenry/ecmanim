// A Succession that animates one mobject several times draws what separate play() calls draw (#381).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const q = { runTime: 0.4 };
const kinds: Record<string, (a: any) => any> = {
  FadeIn: (a) => new E.FadeIn(a, q),
  FadeOut: (a) => new E.FadeOut(a, q),
  Create: (a) => new E.Create(a, q),
  GrowFromCenter: (a) => new E.GrowFromCenter(a, q),
  Rotate: (a) => new E.Rotate(a, 1, q),
  Indicate: (a) => new E.Indicate(a, q),
  "Transform to a Circle": (a) => new E.Transform(a, new E.Circle(), q),
  "Transform to a VGroup": (a) => new E.Transform(a, new E.VGroup(new E.Star(), new E.Circle()), q),
  "animate.shift": (a) => a.animate(q).shift([1, 0, 0]),
};
const round = (v: number) => +v.toFixed(4) + 0;
const look = (m: any) => m.getFamily()
  .filter((x: any) => x.points.length && round(x.strokeEnd) && (x.fillOpacity > 0 || x.strokeOpacity > 0))
  .map((x: any) => [x.points.map((p: number[]) => p.map(round)), round(x.fillOpacity), round(x.strokeOpacity), round(x.strokeEnd)]);

/** Every frame of the scene, and what is there at the end. */
async function frames(animations: (a: any) => any[], together: boolean, before: boolean): Promise<any[]> {
  const scene: any = new E.Scene({ fps: 10 }), a = new E.Square({ fillOpacity: 0.5 });
  if (before) scene.add(a);
  const out: any[] = [], note = () => out.push(scene.mobjects.map(look).filter((l: any[]) => l.length));
  scene.frameHandler = async () => { note(); };
  const all = animations(a).map((x) => (x._isAnimateBuilder ? x.build() : x));
  if (together) await scene.play(new E.Succession(all));
  else for (const x of all) await scene.play(x);
  note();
  return out;
}

async function sameAsSeparate(animations: (a: any) => any[], what: string): Promise<void> {
  for (const before of [true, false]) {
    const separate = await frames(animations, false, before), together = await frames(animations, true, before);
    assert.equal(together.length, separate.length, what);
    // Where one ends and the next begins there is one frame: the end of the first in
    // separate calls, the beginning of the next in a Succession.
    separate.forEach((frame, i) => { if (i % 4 !== 3 || i >= separate.length - 2) assert.deepEqual(together[i], frame, `${what}, ${before ? "" : "not "}in the scene before, frame ${i}`); });
  }
}

test("two animations of one mobject", async () => {
  for (const [one, first] of Object.entries(kinds)) for (const [two, second] of Object.entries(kinds)) await sameAsSeparate((a) => [first(a), second(a)], `${one}, ${two}`);
});

test("three animations of one mobject", async () => {
  for (const [one, first] of Object.entries(kinds)) for (const to of ["Transform to a Circle", "Transform to a VGroup", "Rotate"]) for (const [three, third] of Object.entries(kinds)) {
    await sameAsSeparate((a) => [first(a), kinds[to](a), third(a)], `${one}, ${to}, ${three}`);
  }
});

test("a part first and the whole after it, groups inside, another mobject between", async () => {
  const other = () => new E.FadeIn(new E.Dot({ point: [3, 0, 0] }), q);
  await sameAsSeparate((a) => [new E.Rotate(a, 1, q), other(), new E.Rotate(a, 1, q)], "another between");
  await sameAsSeparate((a) => [new E.AnimationGroup([new E.Rotate(a, 1, q), other()]), new E.Rotate(a, 1, q)], "in a group");
  const parts = async (together: boolean) => {
    const scene = new E.Scene({ fps: 10 }), g = new E.VGroup(new E.Square(), new E.Triangle());
    scene.add(g);
    const all = [new E.Rotate(g.submobjects[0], 1, q), new E.Rotate(g, 1, q)];
    if (together) await scene.play(new E.Succession(all));
    else for (const x of all) await scene.play(x);
    return look(g);
  };
  assert.deepEqual(await parts(true), await parts(false));
});

test("a Succession inside a Succession", async () => {
  const run = async (nested: boolean) => {
    const scene: any = new E.Scene({ fps: 10 }), a = new E.Square(), out: any[] = [];
    scene.add(a);
    scene.frameHandler = async () => { out.push(look(a)); };
    const [one, two, three] = [0, 1, 2].map(() => new E.Rotate(a, 1, q));
    await scene.play(new E.Succession(nested ? [new E.Succession([one, two]), three] : [one, two, three]));
    return [...out, look(a)];
  };
  assert.deepEqual(await run(true), await run(false));
});

test("back again: with thereAndBack the frames come in reverse order", async () => {
  const scene: any = new E.Scene({ fps: 10 }), a = new E.Square({ fillOpacity: 0.5 }), out: any[] = [];
  scene.add(a);
  scene.frameHandler = async () => { out.push(look(a)); };
  await scene.play(new E.Succession([new E.Rotate(a, 1, q), new E.Transform(a, new E.Star(), q), new E.FadeOut(a, q)], { rateFunc: E.rate_functions.thereAndBack, runTime: 2 }));
  assert.equal(out.length, 20);
  assert.notDeepEqual(out[4], out[0]);
  for (let i = 0; i < 9; i++) assert.deepEqual(out[18 - i], out[i], `frame ${i}`);
});

test("an animation that measures a mobject when it begins finds it where it is by then", async () => {
  const run = async (together: boolean) => {
    const scene: any = new E.Scene({ fps: 10 }), a: any = new E.Square(), out: any[] = [];
    scene.add(a);
    scene.frameHandler = async () => { out.push(scene.mobjects.map(look)); };
    const all = [a.animate(q).shift([2, 0, 0]).build(), new E.Circumscribe(a, q)];
    if (together) await scene.play(new E.Succession(all));
    else for (const x of all) await scene.play(x);
    return out;
  };
  assert.deepEqual((await run(true)).slice(4, 7), (await run(false)).slice(4, 7));
});

test("a Succession of different mobjects draws what it drew before", async () => {
  // An AnimationGroup with lagRatio 1 begins them all together, as a Succession did.
  const run = async (Group: any) => {
    const scene: any = new E.Scene({ fps: 10 }), a: any = new E.Square(), b = new E.Circle(), c = new E.Triangle(), out: any[] = [];
    scene.add(a);
    scene.frameHandler = async () => { out.push(scene.mobjects.map(look).filter((l: any[]) => l.length)); };
    await scene.play(new Group([a.animate(q).shift([2, 0, 0]), new E.Create(b, q), new E.FadeIn(c, q)], { lagRatio: 1 }));
    return out;
  };
  assert.deepEqual(await run(E.Succession), await run(E.AnimationGroup));
});

test("the cache key of a Succession says so, that of an AnimationGroup is as before", () => {
  const key = (Group: any, n: number) => new Group([new E.Rotate(new E.Square(), 1), new E.Create(new E.Circle())].slice(0, n))._hashExtra() as string;
  assert.match(key(E.Succession, 2), /^one by one;/);
  assert.match(key(E.Succession, 1), /^0:/);
  assert.match(key(E.AnimationGroup, 2), /^0:/);
});
