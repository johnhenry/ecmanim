// Animations that put one mobject in the place of another, one after the other
// in one group (#318): each begins from what the one before it left, as with
// separate plays.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  AnimationGroup, ChangeSpeed, Circle, Code, FadeIn, FadeOut, GrowFromCenter, Homotopy, Indicate, MathTex, ReplacementTransform, Rotate, Scene, Square, Succession, Text, ThreeDScene, Transform,
  TransformMatchingShapes, TransformMatchingTex, Triangle, VGroup, Wait, diffDiagrams, initMathTex, matchTex, Wiggle,
} from "../src/node.ts";
import { loadMermaid } from "../src/loaders/mermaid_loader.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";

let mermaid = true;
try { import.meta.resolve("mermaid"); import.meta.resolve("jsdom"); } catch { mermaid = false; }

before(async () => { await loadVectorFont(); await initMathTex(); });

const quick = { runTime: 0.2 };
const options = { language: "js", lineNumbers: false };
const round = (x: number) => Math.round(x * 1e6) / 1e6 + 0;
/** What is to see of a mobject. */
const look = (m: any) => m.getFamily()
  .filter((p: any) => p.points.length && p.opacity !== 0 && (p.fillOpacity > 0 || (p.strokeOpacity > 0 && p.strokeWidth > 0)))
  .map((p: any) => [p.points.flat().map(round), p.fillColor?.toHex?.(), round(p.fillOpacity ?? 0), round(p.strokeOpacity ?? 0)]);

type Setup = { a: any; b: any; c?: any; steps: () => any[]; last: "a" | "b" | "c" };
/** `own`: the mobjects look as made at the end. A ReplacementTransform leaves its source in the shape of its target, as in CE. */
const ROWS: Record<string, { make: () => Setup | Promise<Setup>; own: boolean; skip?: boolean }> = {
  "ReplacementTransform there and back": { own: false, make: () => { const a = new Square(), b = new Circle({ radius: 2 }); return { a, b, last: "a", steps: () => [new ReplacementTransform(a, b, quick), new ReplacementTransform(b, a, quick)] }; } },
  "ReplacementTransform to a third": { own: false, make: () => { const a = new Square(), b = new Circle({ radius: 2 }), c = new Triangle(); return { a, b, c, last: "c", steps: () => [new ReplacementTransform(a, b, quick), new ReplacementTransform(b, c, quick)] }; } },
  "diffTo there and back": { own: true, make: () => { const a = new Code("let x = 1", options), b = new Code("let y = 1 + 2", options); return { a, b, last: "a", steps: () => [a.diffTo(b), b.diffTo(a)] }; } },
  "diffTo to a third": { own: true, make: () => { const a = new Code("let x = 1", options), b = new Code("let y = 1 + 2", options), c = new Code("const z = 3", options); return { a, b, c, last: "c", steps: () => [a.diffTo(b), b.diffTo(c)] }; } },
  "Code.edit twice": { own: true, make: () => {
    const a = new Code("let x = 1", options), one = a.edit(0.2)`let x = 1${{ __codeEdit: "insert", text: " + 2" } as any}`, two = one.target.edit(0.2)`let x = 1 + 2${{ __codeEdit: "insert", text: " + 3" } as any}`;
    return { a, b: one.target, c: two.target, last: "c", steps: () => [one.animation, two.animation] };
  } },
  "diffDiagrams there and back": { own: true, skip: !mermaid, make: async () => { const a = await loadMermaid("graph LR; A-->B"), b = await loadMermaid("graph LR; A-->B; B-->C"); return { a, b, last: "a", steps: () => [diffDiagrams(a, b, quick), diffDiagrams(b, a, quick)] }; } },
  "matchTex twice": { own: true, make: () => {
    const a = new MathTex("a+b", { substringsToIsolate: ["a", "b"] }), one = matchTex(a, "{{a}}-{{b}}", quick), two = matchTex(one.target, "{{b}}={{a}}", quick);
    return { a, b: one.target, c: two.target, last: "c", steps: () => [one.animation, two.animation] };
  } },
  "matchTex and back": { own: true, make: () => {
    const a = new MathTex("a+b", { substringsToIsolate: ["a", "b"] }), one = matchTex(a, "{{a}}-{{b}}", quick);
    return { a, b: one.target, last: "a", steps: () => [one.animation, new TransformMatchingTex(one.target, a, quick)] };
  } },
};
const WRAPS: Record<string, (steps: any[]) => any> = {
  Succession: (l) => new Succession(l),
  "AnimationGroup with lagRatio 1": (l) => new AnimationGroup(l, { lagRatio: 1 }),
  "groups in a Succession": (l) => new Succession(l.map((a) => new AnimationGroup([a]))),
  "wrapped animations": (l) => new Succession(l.map((a) => new ChangeSpeed(a, { 0: 1, 1: 2 }))),
  "with something after it": (l) => new Succession([...l, new Wait(0.2)]),
};

for (const [name, row] of Object.entries(ROWS)) {
  for (const [how, wrap] of Object.entries(WRAPS)) {
    test(`${name}, ${how}`, { skip: row.skip }, async () => {
      for (const grouped of [false, true]) {
        const s = await row.make(), all = [s.a, s.b, s.c].filter(Boolean), other = new Square().shift([5, 0, 0]);
        const animation = wrap(s.steps()), looks = all.map(look), box = new VGroup(s.a, other), scene = new Scene({ fps: 20 });
        const top = grouped ? box : s.a;
        scene.add(top);
        const seen: any[][] = [];
        const drawn = () => (grouped ? box.submobjects[0] : scene.mobjects.find((m) => all.includes(m)));
        scene.frameHandler = (async () => { seen.push(drawn() as any); }) as any;
        await scene.play(animation);
        assert.deepEqual([...new Set(seen)].map((m: any) => all.indexOf(m)).slice(0, 2), [0, 1], "b takes over in between");
        assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === (grouped ? box : s[s.last]), "nothing else is left in the scene");
        if (grouped) assert.ok(box.submobjects.length === 2 && box.submobjects[0] === s[s.last] && box.submobjects[1] === other);
        if (row.own) all.forEach((m, i) => assert.ok(JSON.stringify(look(m)) === JSON.stringify(looks[i]), `${"abc"[i]} looks as made`));
      }
    });
  }
}

test("ReplacementTransforms look the same as with separate plays, also after another animation", async () => {
  const run = async (together: boolean) => {
    const a = new Square(), b = new Circle({ radius: 2 }), c = new Triangle(), scene = new Scene({ fps: 10 }), frames: any[] = [];
    scene.add(a);
    scene.frameHandler = (async () => { frames.push(scene.mobjects.map(look)); }) as any;
    const steps = [() => new Transform(a, a.copy().shift([1, 0, 0])), () => new ReplacementTransform(a, b), () => new ReplacementTransform(b, a), () => new ReplacementTransform(a, c)];
    if (together) await scene.play(new Succession(steps.map((s) => s())));
    else for (const s of steps) await scene.play(s());
    return { frames, end: scene.mobjects.map(look), a: look(a), which: scene.mobjects[0] === c };
  };
  const one = await run(true), many = await run(false);
  assert.equal(one.frames.length, 40);
  assert.ok(one.which);
  assert.ok(JSON.stringify([one.end, one.a]) === JSON.stringify([many.end, many.a]));
  one.frames.forEach((f, i) => { if (i % 10 !== 9) assert.ok(JSON.stringify(f) === JSON.stringify(many.frames[i]), `frame ${i}`); });
});

const BEFORE: Record<string, (a: any) => any> = {
  FadeIn: (a) => new FadeIn(a, quick),
  "FadeIn in a group": (a) => new AnimationGroup([new FadeIn(a, quick)]),
  GrowFromCenter: (a) => new GrowFromCenter(a, quick),
  Rotate: (a) => new Rotate(a, { angle: 1, ...quick }),
  Indicate: (a) => new Indicate(a, quick),
  Wiggle: (a) => new Wiggle(a, quick),
  Homotopy: (a) => new Homotopy((x: number, y: number, z: number, t: number) => [x + t, y, z], a, quick),
  shift: (a) => a.animate(quick).shift([1, 0, 0]),
};
const NESTED: Record<string, (swap: any, label: any) => any> = {
  AnimationGroup: (swap, label) => new AnimationGroup([swap, new FadeIn(label, quick)]),
  "two deep": (swap, label) => new AnimationGroup([new Succession([swap]), new FadeIn(label, quick)]),
  "ChangeSpeed of a group": (swap, label) => new ChangeSpeed(new AnimationGroup([swap, new FadeIn(label, quick)]), { 0: 1, 1: 2 }),
};
for (const [name, first] of Object.entries(BEFORE)) {
  for (const [how, nest] of Object.entries(NESTED)) {
    test(`${name}, then ReplacementTransforms inside a nested group (${how}), as with separate plays`, async () => {
      for (const back of [false, true]) {
        const run = async (together: boolean) => {
          const a = new Square(), b = new Triangle(), one = new Square().shift([0, 3, 0]), two = new Square().shift([0, -3, 0]), scene = new Scene({ fps: 10 });
          const steps = [() => first(a), () => nest(new ReplacementTransform(a, b, quick), one), ...(back ? [() => nest(new ReplacementTransform(b, a, quick), two)] : [])];
          if (together) await scene.play(new Succession(steps.map((s) => s())));
          else for (const s of steps) await scene.play(s());
          assert.ok(scene.mobjects.includes(back ? a : b) && !scene.mobjects.includes(back ? b : a) && scene.mobjects.includes(one));
          return JSON.stringify([a, b, one, two].map(look));
        };
        assert.ok((await run(true)) === (await run(false)), back ? "there and back" : "one way");
      }
    });
  }
}

test("one of them in a group on its own", async () => {
  for (const wrap of [(x: any) => new AnimationGroup([x]), (x: any) => new Succession([x, new Wait(0.2)])]) {
    const a = new Square(), b = new Circle(), scene = new Scene({ fps: 10 });
    scene.add(a);
    await scene.play(wrap(new ReplacementTransform(a, b, quick)));
    assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === b);
  }
  // diffTo alone leaves its source in the scene, in the shape of the other, as it always did.
  const a = new Code("let x = 1", options), b = new Code("let x = 2", options), scene = new Scene({ fps: 10 });
  scene.add(a);
  await scene.play(new Succession([a.diffTo(b), new Wait(0.2)]));
  assert.ok(scene.mobjects[0] === a && !scene.mobjects.includes(b));
});

test("a matching transform, then animations of its target", async () => {
  for (const grouped of [false, true]) {
    const a = new Text("a+b"), b = new Text("b+c+a"), c = new Text("xyz"), scene = new Scene({ fps: 10 });
    const parts = b.submobjects.slice(), counts: number[] = [], box = new VGroup(a);
    scene.add(grouped ? box : a);
    scene.frameHandler = (async () => { if (scene.mobjects.some((m) => m.getFamily().includes(a))) counts.push(b.submobjects.length); }) as any;
    await scene.play(new Succession([new TransformMatchingShapes(a, b), new Transform(b, c), new Transform(b, a.copy())]));
    assert.ok(counts.length > 5 && counts.every((n) => n === parts.length), "b is not touched before its turn");
    assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === (grouped ? box : b));
    assert.deepEqual(look(b).map((l: any) => l[0].slice(0, 3)), look(a).map((l: any) => l[0].slice(0, 3)));
  }
  const a = new Text("a+b"), b = new Text("b+c+a"), scene = new Scene({ fps: 10 }), seen: boolean[] = [], was = look(b);
  scene.add(a);
  scene.frameHandler = (async () => { seen.push(scene.mobjects.includes(b)); }) as any;
  await scene.play(new Succession([new TransformMatchingShapes(a, b, quick), new FadeOut(b, quick), new Wait(0.4)]));
  assert.deepEqual(seen.slice(-3), [false, false, false], "gone after its FadeOut, and not back as FadeOut restores it");
  assert.ok(JSON.stringify(look(b)) === JSON.stringify(was));
});

test("played there and back, the group ends as it began", async () => {
  const there = (t: number) => 1 - Math.abs(1 - 2 * t);
  for (const [name, row] of Object.entries(ROWS)) {
    if (row.skip) continue;
    const s = await row.make(), animation = new Succession([...s.steps(), new Wait(0.2)], { rateFunc: there }), was = look(s.a), scene = new Scene({ fps: 40 });
    scene.add(s.a);
    let last: any[] = [], sawLast = false;
    scene.frameHandler = (async () => { last = [scene.mobjects.includes(s.a), scene.mobjects.includes(s.b), look(s.a)]; sawLast ||= scene.mobjects.includes(s[s.last]); }) as any;
    await scene.play(animation);
    assert.ok(sawLast, name);
    assert.deepEqual(last.slice(0, 2), [true, false], name);
    assert.ok(JSON.stringify(last[2]) === JSON.stringify(was), `${name}: a is as it was in the last frame`);
  }
});

test("matchTex of an expression in a group draws its target once", async () => {
  for (const Kind of [Scene, ThreeDScene]) {
    const a = new MathTex("a+b", { substringsToIsolate: ["a", "b"] }), box = new VGroup(a, new Square()), { animation, target } = matchTex(a, "{{b}}", quick), scene: any = new Kind({ fps: 10 });
    scene.add(box);
    if (Kind === ThreeDScene) await scene.moveCamera({}, { runTime: 0.2, addedAnims: [animation] });
    else await scene.play(animation);
    assert.ok(scene.mobjects.length === 1 && scene.mobjects[0] === box && box.submobjects[0] === target);
  }
});

test("the cache key of a group changes only with such an animation in it", () => {
  const key = (g: any) => g._hashExtra();
  const a = new Square(), b = new Circle();
  assert.match(key(new Succession([new ReplacementTransform(a, b)])), /^in turn;/);
  for (const g of [new Succession([new Transform(a, b), new FadeOut(a)]), new AnimationGroup([new TransformMatchingShapes(a, b)]), new Succession([new Code("a", options).diffTo(new Code("b", options))])]) {
    assert.doesNotMatch(key(g), /in turn/);
  }
});
