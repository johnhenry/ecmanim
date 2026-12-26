// An animation ends where its rate function does (#319). CE's Animation.finish()
// is interpolate(1); several classes here set the complete shape by themselves,
// so one with `thereAndBack` jumped to it after its last frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/node.ts";
import {
  AddTextLetterByLetter, AddTextWordByWord, Animation, Circle, Circumscribe, Create, DrawBorderThenFill, FadeIn, FadeOut, Flash, FocusOn, GeometryFigure,
  GrowFromCenter, GrowFromPoint, Homotopy, RemoveTextLetterByLetter, Scene, ShowIncreasingSubsets, ShowSubmobjectsOneByOne, ShrinkToCenter, SpinInFromNothing,
  SpiralIn, Square, Text, TypeWithCursor, Uncreate, UntypeWithCursor, Unwrite, VGroup, Write,
} from "../src/node.ts";
import { linear, smooth, thereAndBack } from "../src/animation/rate_functions.ts";

const shapes = () => new VGroup(new Square({ fillOpacity: 0.5 }), new Circle({ fillOpacity: 1, strokeWidth: 0 }), new Square({ sideLength: 1 }).shift([2, 0, 0]));
const solid = () => new VGroup(new Square({ fillOpacity: 1 }), new Circle({ fillOpacity: 1 }), new Square({ fillOpacity: 1 }));
/** Something with glyphs of its own, as a vector text has. */
const words = () => Object.assign(solid(), { _plainText: "a b" });

type Make = (config: any) => Animation;
const CASES: Record<string, Make> = {
  Create: (c) => new Create(shapes(), c),
  "Create, all at once": (c) => new Create(shapes(), { lagRatio: 0, ...c }),
  "Create of a Text": (c) => new Create(new Text("ab"), c),
  Write: (c) => new Write(shapes(), c),
  "Write, reversed": (c) => new Write(shapes(), { reverse: true, ...c }),
  Uncreate: (c) => new Uncreate(shapes(), c),
  Unwrite: (c) => new Unwrite(shapes(), c),
  FadeIn: (c) => new FadeIn(shapes(), { shift: [1, 0, 0], ...c }),
  "FadeIn, staggered": (c) => new FadeIn(shapes(), { lagRatio: 0.5, scale: 2, ...c }),
  DrawBorderThenFill: (c) => new DrawBorderThenFill(shapes(), c),
  ShowIncreasingSubsets: (c) => new ShowIncreasingSubsets(solid(), c),
  ShowSubmobjectsOneByOne: (c) => new ShowSubmobjectsOneByOne(solid(), c),
  AddTextLetterByLetter: (c) => new AddTextLetterByLetter(words(), c),
  "AddTextLetterByLetter of a Text": (c) => new AddTextLetterByLetter(new Text("ab"), c),
  RemoveTextLetterByLetter: (c) => new RemoveTextLetterByLetter(words(), c),
  "RemoveTextLetterByLetter of a Text": (c) => new RemoveTextLetterByLetter(new Text("ab"), c),
  AddTextWordByWord: (c) => new AddTextWordByWord(words(), c),
  TypeWithCursor: (c) => new TypeWithCursor(words(), undefined, c),
  UntypeWithCursor: (c) => new UntypeWithCursor(words(), undefined, c),
  SpiralIn: (c) => new SpiralIn(shapes(), c),
  GrowFromPoint: (c) => new GrowFromPoint(shapes(), [3, 0, 0], c),
  GrowFromCenter: (c) => new GrowFromCenter(shapes(), c),
  SpinInFromNothing: (c) => new SpinInFromNothing(shapes(), c),
  ShrinkToCenter: (c) => new ShrinkToCenter(shapes(), c),
  Flash: (c) => new Flash([0, 0, 0], c),
  Circumscribe: (c) => new Circumscribe(shapes(), c),
  "Circumscribe, fading in": (c) => new Circumscribe(shapes(), { fadeIn: true, ...c }),
  FocusOn: (c) => new FocusOn([0, 0, 0], c),
  Homotopy: (c) => new Homotopy((x: number, y: number, z: number, t: number) => [x + t, y * (1 + t), z], shapes(), c),
};

/** Classes with a finish() of their own that is right as it is, and why. */
const OTHERS: Record<string, string> = {
  FadeOut: "restores what has left the scene",
  VFadeOut: "restores what has left the scene",
  VFadeInThenOut: "restores what has left the scene",
  ShowPassingFlash: "restores what has left the scene",
  ShowPassingFlashWithThinningStrokeWidth: "restores what has left the scene",
  Indicate: "puts the mobject back as it was",
  Wiggle: "puts the mobject back as it was",
  ApplyWave: "puts the mobject back as it was",
  HighlightPart: "puts the mobject back as it was",
  Blink: "puts the mobject back as it was",
  AnimationGroup: "ends with its parts, as in CE",
  Repeat: "ends with the animation it repeats",
  ChangeSpeed: "ends with the animation it runs",
  Wait: "draws nothing",
  Add: "ends at interpolate(1)",
  ReplacementTransform: "ends at interpolate(1)",
  FadeTransform: "ends at interpolate(1)",
  TransformAnimations: "ends at interpolate(1)",
};

// The group itself has no points and draws nothing, so its own numbers do not count.
const look = (a: Animation) => (a as any).mobject.getFamily().filter((m: any) => m._isText || m.points.length).map((m: any) => ({
  points: m.points.map((p: number[]) => p.map((x) => Math.round(x * 1e9) / 1e9 + 0)),
  start: m.strokeStart, end: m.strokeEnd, fill: m.fillOpacity, stroke: m.strokeOpacity, width: m.strokeWidth, opacity: m.opacity, shown: m.revealFraction,
  colour: m.strokeColor?.toHex?.(),
}));

const halfway = (t: number) => t / 2;

for (const [name, make] of Object.entries(CASES)) {
  test(`${name} ends where its rate function does`, () => {
    for (const rateFunc of [thereAndBack, halfway, (t: number) => 1 - t]) {
      const a = make({ rateFunc }).begin();
      a.interpolate(0.4);
      a.interpolate(1);
      const last = look(a);
      a.finish();
      assert.deepEqual(look(a), last);
      assert.equal(a.finished, true);
    }
  });
}

test("one that comes back to 0 looks as it did at the start", () => {
  for (const [name, make] of Object.entries(CASES)) {
    const a = make({ rateFunc: thereAndBack });
    if (a.isRemover()) continue; // gone by then
    a.begin();
    const first = look(a);
    a.interpolate(0.4);
    a.finish();
    assert.deepEqual(look(a), first, name);
  }
});

test("with a rate function that ends at 1 the shape is complete, also when it misses 1 by rounding", () => {
  for (const rateFunc of [undefined, linear, smooth, (t: number) => t * (1 - 1e-13)]) {
    for (const name of ["Create", "Create, all at once", "Write", "FadeIn", "FadeIn, staggered", "DrawBorderThenFill", "ShowIncreasingSubsets", "AddTextLetterByLetter", "AddTextWordByWord", "TypeWithCursor", "SpiralIn", "GrowFromPoint", "SpinInFromNothing"]) {
      const a = CASES[name](rateFunc ? { rateFunc } : {}), whole = look(a);
      a.begin();
      a.interpolate(0.4);
      a.finish();
      const got = look(a);
      for (const [i, m] of got.entries()) {
        const { points, ...rest } = m, { points: wanted, ...wantedRest } = whole[i];
        assert.deepEqual(rest, wantedRest, name);
        points.flat().forEach((x: number, j: number) => assert.ok(Math.abs(x - wanted.flat()[j]) < 1e-9, name));
      }
    }
    const gone = CASES.Uncreate(rateFunc ? { rateFunc } : {}).begin();
    gone.finish();
    assert.ok(look(gone).every((m: any) => m.end === 0));
  }
});

test("reverseRateFunc on an animation that draws ends with nothing drawn", () => {
  for (const make of [CASES.Create, CASES.Write, CASES.FadeIn]) {
    const a = make({ reverseRateFunc: true }).begin();
    a.finish();
    assert.ok(look(a).every((m: any) => m.end === 0 || m.stroke === 0));
  }
});

test("the state after a play", async () => {
  const square = new Square({ fillOpacity: 1 }), scene = new Scene({ fps: 4 });
  await scene.play(new Create(square), { rateFunc: thereAndBack, runTime: 1 });
  assert.equal(square.strokeEnd, 0);
  assert.ok(scene.mobjects.includes(square), "it is in the scene, as in CE");
  await scene.play(new FadeOut(square), { runTime: 1 });
  assert.equal(scene.mobjects.includes(square), false);
});

test("the solids of a GeometryFigure", () => {
  const figure = new GeometryFigure({ type: "cube" } as any) as any;
  const reveal = figure.reveal?.() ?? figure.animateReveal?.();
  const fade = reveal.animations.map((a: any) => a).find((a: any) => a.constructor.name === "SolidFade");
  assert.ok(fade, "a solid fades in as a whole");
  const seen: number[] = [];
  figure.setRevealProgress = (a: number) => { seen.push(a); return figure; };
  fade.finish();
  fade.rateFunc = thereAndBack;
  fade.finish();
  assert.deepEqual(seen, [1, 0]);
});

test("no class with a finish() of its own is forgotten", () => {
  const known = new Set([...Object.values(CASES).map((make) => make({}).constructor), ...Object.keys(OTHERS).map((n) => (api as any)[n])]);
  const missing = Object.entries(api)
    .filter(([, c]: [string, any]) => typeof c === "function" && c.prototype instanceof Animation && Object.hasOwn(c.prototype, "finish") && !known.has(c))
    .map(([n]) => n);
  assert.deepEqual(missing, []);
});
