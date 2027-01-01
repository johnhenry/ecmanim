// Every exported animation class draws the same as the last one of a Succession as in a play() of its own (#381).
// An animation class without an entry here makes the test fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import * as E from "../src/node.ts";

const e: any = E, q = { runTime: 0.6 };
const at = (x: number, y: number, m: any) => m.shift([x, y, 0]);
const sq = () => at(-1, 0.5, new e.Square({ sideLength: 1 })), circle = () => at(1.5, 1, new e.Circle({ radius: 0.4 }));
const pair = () => new e.VGroup(sq(), circle()), text = () => at(-1, 0, new e.Text("ab cd"));
const line = (p: number[]) => [p[0] + p[1], p[1], 0], half = (p: number[]) => [p[0] / 2, p[1] + 1, 0];

/** `make` builds the animation of the mobjects, which are moved before it. */
type Case = [mobjects: () => any[], make: (...m: any[]) => any, into?: boolean];
const one = (make: (m: any) => any, mobject: () => any = sq): Case => [() => [mobject()], make];
const two = (make: (a: any, b: any) => any, a: () => any = sq, b: () => any = circle): Case => [() => [a(), b()], make];
/** The second mobject is what the first one becomes: nothing moves it in the first round. */
const into = (make: (a: any, b: any) => any, a: () => any = sq, b: () => any = circle): Case => [() => [a(), b()], make, true];

const CASES: Record<string, Case> = {
  Add: one((a) => new e.Add(a, q)),
  AddTextLetterByLetter: one((a) => new e.AddTextLetterByLetter(a, q), text),
  AddTextWordByWord: one((a) => new e.AddTextWordByWord(a, q), text),
  AnimationGroup: two((a, b) => new e.AnimationGroup([new e.ScaleInPlace(a, 2, q), new e.Indicate(b, q)])),
  ApplyComplexFunction: one((a) => new e.ApplyComplexFunction((z: any) => ({ re: z.re * 2, im: z.im }), a, q)),
  ApplyFunction: one((a) => new e.ApplyFunction(half, a, q)),
  ApplyMatrix: one((a) => new e.ApplyMatrix([[1, 1], [0, 1]], a, q)),
  ApplyMethod: one((a) => new e.ApplyMethod(a, "scale", 2)),
  ApplyPointwiseFunction: one((a) => new e.ApplyPointwiseFunction(line, a, q)),
  ApplyPointwiseFunctionToCenter: one((a) => new e.ApplyPointwiseFunctionToCenter(half, a, q)),
  ApplyWave: one((a) => new e.ApplyWave(a, q)),
  Blink: one((a) => new e.Blink(a, q)),
  Broadcast: one((a) => new e.Broadcast(a, q)),
  CameraFrameTween: one((a) => new e.CameraFrameTween(a, { width: 3 }, q)),
  ChangeDecimalToValue: one((a) => new e.ChangeDecimalToValue(a, 7, q), () => at(-1, 0, new e.DecimalNumber(3))),
  ChangeSpeed: one((a) => new e.ChangeSpeed(new e.ScaleInPlace(a, 2, q), { 0: 1, 1: 1 })),
  ChangingDecimal: one((a) => new e.ChangingDecimal(a, (t: number) => t * 5, q), () => at(-1, 0, new e.DecimalNumber(3))),
  CircleIndicate: one((a) => new e.CircleIndicate(a, q)),
  Circumscribe: one((a) => new e.Circumscribe(a, q)),
  ClockPassesTime: one((a) => new e.ClockPassesTime(a, q), () => new e.Clock()),
  ClockwiseTransform: into((a, b) => new e.ClockwiseTransform(a, b, q)),
  ComplexHomotopy: one((a) => new e.ComplexHomotopy((z: any, t: number) => ({ re: z.re * (1 + t), im: z.im }), a, q)),
  CountInFrom: one((a) => new e.CountInFrom(a, 1, q), () => at(-1, 0, new e.DecimalNumber(3))),
  CounterclockwiseTransform: into((a, b) => new e.CounterclockwiseTransform(a, b, q)),
  Create: one((a) => new e.Create(a, q)),
  CyclicReplace: two((a, b) => new e.CyclicReplace(a, b, q)),
  DiagramDiff: into((a, b) => new e.DiagramDiff(a, b, [new e.Transform(a.submobjects[0], b.submobjects[0], q), new e.FadeOut(a.submobjects[1], q), new e.FadeIn(b.submobjects[1], q)], { matched: [], added: [], removed: [] }), pair, pair),
  DiagramReveal: one((a) => new e.DiagramReveal(a, [new e.FadeIn(a.submobjects[0]), new e.Create(a.submobjects[1])], { runTime: 1 }), pair),
  DrawBorderThenFill: one((a) => new e.DrawBorderThenFill(a, q)),
  FadeIn: one((a) => new e.FadeIn(a, { shift: [1, 0, 0], scale: 0.5, ...q })),
  FadeInFromPoint: one((a) => new e.FadeInFromPoint(a, [2, 0, 0], q)),
  FadeOut: one((a) => new e.FadeOut(a, { shift: [1, 0, 0], scale: 0.5, ...q })),
  FadeOutToPoint: one((a) => new e.FadeOutToPoint(a, [2, 0, 0], q)),
  FadeToColor: one((a) => new e.FadeToColor(a, "#ff0000")),
  FadeTransform: into((a, b) => new e.FadeTransform(a, b, q)),
  FadeTransformPieces: into((a, b) => new e.FadeTransformPieces(a, b, q), pair, pair),
  Flash: one((a) => new e.Flash(a, q)),
  FlashAround: one((a) => new e.FlashAround(a, q)),
  FlashUnder: one((a) => new e.FlashUnder(a, q)),
  FlashyFadeIn: one((a) => new e.FlashyFadeIn(a, q)),
  FocusOn: one((a) => new e.FocusOn(a, q)),
  GeometryReveal: one((a) => a.reveal({ runTime: 1 }), () => new e.GeometryFigure({ type: "cube" })),
  GrowArrow: one((a) => new e.GrowArrow(a, q), () => new e.Arrow([-1, 0, 0], [1, 0, 0])),
  GrowFromCenter: one((a) => new e.GrowFromCenter(a, q)),
  GrowFromEdge: one((a) => new e.GrowFromEdge(a, [1, 0, 0], q)),
  GrowFromPoint: one((a) => new e.GrowFromPoint(a, [2, 0, 0], q)),
  HighlightPart: one((a) => a.highlight(a.partNames()[0], q), () => new e.GeometryFigure({ type: "cube" })),
  Homotopy: one((a) => new e.Homotopy((x: number, y: number, z: number, t: number) => [x + t * y, y, z], a, q)),
  Indicate: one((a) => new e.Indicate(a, q)),
  LaggedStart: two((a, b) => new e.LaggedStart([new e.ScaleInPlace(a, 2, q), new e.ScaleInPlace(b, 2, q)], q)),
  LaggedStartMap: two((a, b) => new e.LaggedStartMap((m: any) => new e.ScaleInPlace(m, 2, q), [a, b], q)),
  MaintainPositionRelativeTo: two((a, b) => new e.AnimationGroup([new e.ScaleInPlace(b, 2, q), new e.MaintainPositionRelativeTo(a, b, q)]), sq, () => at(2, 0, new e.Line([0, 0, 0], [1, 0, 0]))),
  MoveAlongPath: into((a, b) => new e.MoveAlongPath(a, b, q)),
  MoveToTarget: one((a) => new e.MoveToTarget(a, q), () => { const m = sq(); m.generateTarget(); m.target.shift([0, 2, 0]); return m; }),
  PhaseFlow: one((a) => new e.PhaseFlow((p: number[]) => [p[1], -p[0], 0], a, q)),
  PlayKeyframeTrack: one((a) => new e.PlayKeyframeTrack(a, new e.KeyframeTrack([{ t: 0, value: 1 }, { t: 0.6, value: 3 }]), (m: any, v: number) => m.setWidth(v))),
  RemoveTextLetterByLetter: one((a) => new e.RemoveTextLetterByLetter(a, q), text),
  Repeat: one((a) => new e.Repeat(new e.ScaleInPlace(a, 2, q), { count: 2 })),
  ReplacementTransform: into((a, b) => new e.ReplacementTransform(a, b, q)),
  Restore: one((a) => new e.Restore(a, q), () => sq().saveState()),
  Rotate: one((a) => new e.Rotate(a, 1, q)),
  Rotating: one((a) => new e.Rotating(a, { angle: 1, ...q })),
  ScaleInPlace: one((a) => new e.ScaleInPlace(a, 2, q)),
  SequenceAnimation: one((a) => new e.SequenceAnimation(new e.ScaleInPlace(a, 2, q), { from: 6, durationInFrames: 12, fps: 30 })),
  ShowCreationThenDestruction: one((a) => new e.ShowCreationThenDestruction(a, q)),
  ShowCreationThenDestructionAround: one((a) => new e.ShowCreationThenDestructionAround(a, q)),
  ShowCreationThenFadeAround: one((a) => new e.ShowCreationThenFadeAround(a, q)),
  ShowCreationThenFadeOut: one((a) => new e.ShowCreationThenFadeOut(a, q)),
  ShowIncreasingSubsets: one((a) => new e.ShowIncreasingSubsets(a, q), pair),
  ShowPassingFlash: one((a) => new e.ShowPassingFlash(a, q)),
  ShowPassingFlashAround: one((a) => new e.ShowPassingFlashAround(a, q)),
  ShowPassingFlashWithThinningStrokeWidth: one((a) => new e.ShowPassingFlashWithThinningStrokeWidth(a, q)),
  ShowSubmobjectsOneByOne: one((a) => new e.ShowSubmobjectsOneByOne(a, q), pair),
  ShrinkToCenter: one((a) => new e.ShrinkToCenter(a, q)),
  Slide: into((a, b) => new e.Slide(a, b, q)),
  SmoothedVectorizedHomotopy: one((a) => new e.SmoothedVectorizedHomotopy((x: number, y: number, z: number, t: number) => [x + t * y, y, z], a, q)),
  SpinInFromNothing: one((a) => new e.SpinInFromNothing(a, q)),
  SpiralIn: one((a) => new e.SpiralIn(a, q), pair),
  Succession: two((a, b) => new e.Succession([new e.ScaleInPlace(a, 2, q), new e.Swap(a, b, q)])),
  Swap: two((a, b) => new e.Swap(a, b, q)),
  TableCreation: one((a) => a.create(), () => new e.Table([["a", "b"]])),
  Transform: into((a, b) => new e.Transform(a, b, q)),
  TransformAnimations: into((a, b) => new e.TransformAnimations(new e.ScaleInPlace(a, 2, q), new e.Rotate(b, 1, q))),
  TransformFromCopy: into((a, b) => new e.TransformFromCopy(a, b, q)),
  TransformMatchingAuto: into((a, b) => new e.TransformMatchingAuto(a, b, q), pair, pair),
  TransformMatchingShapes: into((a, b) => new e.TransformMatchingShapes(a, b, q), pair, pair),
  TransformMatchingStrings: into((a, b) => new e.TransformMatchingStrings(a, b, q), text, () => at(1, 1, new e.Text("cd xy"))),
  TransformMatchingTex: into((a, b) => new e.TransformMatchingTex(a, b, q), () => new e.MathTex("x", "+", "y"), () => at(1, 1, new e.MathTex("y", "+", "z"))),
  TurnInsideOut: one((a) => new e.TurnInsideOut(a, q)),
  TweenChain: one((a) => e.tweenTo(a, { x: 2, width: 3 }, 0.3).back(0.3)),
  TypeWithCursor: into((a, b) => new e.TypeWithCursor(a, b, q), text, sq),
  Uncreate: one((a) => new e.Uncreate(a, q)),
  Untype: one((a) => new e.Untype(a, q), text),
  UntypeWithCursor: into((a, b) => new e.UntypeWithCursor(a, b, q), text, sq),
  Unwrite: one((a) => new e.Unwrite(a, q)),
  UpdateFromAlphaFunc: one((a) => new e.UpdateFromAlphaFunc(a, (m: any, t: number) => m.setX(t), q)),
  UpdateFromFunc: one((a) => new e.UpdateFromFunc(a, (m: any) => m.setX(m.getY()), q)),
  VFadeIn: one((a) => new e.VFadeIn(a, q)),
  VFadeInThenOut: one((a) => new e.VFadeInThenOut(a, q)),
  VFadeOut: one((a) => new e.VFadeOut(a, q)),
  Wait: one(() => new e.Wait(0.6)),
  Wiggle: one((a) => new e.Wiggle(a, q)),
  WiggleOutThenIn: one((a) => new e.WiggleOutThenIn(a, q)),
  Wipe: into((a, b) => new e.Wipe(a, b, q)),
  Write: one((a) => new e.Write(a, q)),
};

// Drawn or paired from the mobject as it is when the animation is written. Those of Manim CE and
// ManimGL do it in their constructors, and the others are ecmanim's own version of such a one.
const shape = "draws a shape made about the mobject when it is written";
const AS_WRITTEN: Record<string, string> = {
  Flash: "CE: " + shape,
  Circumscribe: "CE: " + shape,
  FlashAround: "ManimGL: " + shape,
  FlashUnder: "ManimGL: " + shape,
  CircleIndicate: "ManimGL: " + shape,
  FlashyFadeIn: "ManimGL: the flash runs along a copy made when it is written",
  Broadcast: "CE: the copies are made when it is written",
  GrowFromCenter: "CE: the point is that of the mobject when it is written",
  GrowFromEdge: "CE: the point is that of the mobject when it is written",
  GrowArrow: "CE: the point is that of the arrow when it is written",
  SpinInFromNothing: "CE: a GrowFromCenter",
  MaintainPositionRelativeTo: "CE: the distance is that when it is written",
  TransformMatchingShapes: "CE: the parts are paired by their shape when it is written, and a turned part has another one",
  TransformMatchingAuto: "as TransformMatchingShapes",
  TransformMatchingStrings: "ManimGL: what has no partner fades to and from the centers when it is written",
};

/** With only the second one moved. */
const SECOND_AS_WRITTEN: Record<string, string> = {
  ...Object.fromEntries(["MaintainPositionRelativeTo", "TransformMatchingShapes", "TransformMatchingAuto", "TransformMatchingStrings"].map((name) => [name, AS_WRITTEN[name]])),
  Slide: "puts the second mobject beside its place when it is written, and what moves it before turns that too",
  Wipe: "as Slide",
};

const snap = (m: any): any => m.getFamily().map((x: any) => [
  x.points.map((p: number[]) => p.map((v) => Math.round(v * 1e6) / 1e6 + 0)),
  x.fillColor?.toHex?.(), x.strokeColor?.toHex?.(), ...[x.fillOpacity, x.strokeOpacity, x.strokeWidth, x.strokeStart ?? 0, x.strokeEnd ?? 1].map((v) => Math.round((v ?? 0) * 1e6) / 1e6),
]);

/** The number of frames, those of the last animation after its first one, and what is in the scene at the end. */
async function pictures([mobjects, make, target]: Case, together: boolean, second = false): Promise<any[]> {
  const s: any = new e.Scene({ fps: 10 }), m = mobjects(), frames: any[] = [];
  const moved = second ? [m[1]] : target ? [m[0]] : m;
  s.add(...(target ? [m[0]] : m));
  const draw = () => s.mobjects.map(snap);
  s.frameHandler = async () => { frames.push(draw()); };
  const moves = [
    new e.AnimationGroup(moved.map((x) => new e.ApplyMethod(x, "shift", [0.5, -1, 0]))),
    new e.AnimationGroup(moved.map((x) => new e.Rotate(x, 0.5, { aboutPoint: [4, 0, 0], ...q }))),
  ];
  if (together) await s.play(new e.Succession([...moves, make(...m)]));
  else { for (const a of moves) await s.play(a); await s.play(make(...m)); }
  return [frames.length, frames.slice(17), draw()];
}

test("every animation class has an entry", () => {
  const classes = Object.keys(e).filter((name) => typeof e[name] === "function" && e[name].prototype instanceof e.Animation);
  assert.deepEqual(classes.filter((name) => !(name in CASES)), [], "add the class to CASES");
  assert.deepEqual(Object.keys(CASES).filter((name) => !classes.includes(name)), []);
  assert.deepEqual(Object.keys(AS_WRITTEN).filter((name) => !(name in CASES)), []);
});

async function round(cases: Array<[string, Case]>, asWritten: Record<string, string>, second: boolean): Promise<void> {
  await e.initMathTex();
  const wrong: string[] = [];
  for (const [name, c] of cases) {
    const together = await pictures(c, true, second), alone = await pictures(c, false, second);
    const other = ["length", "frames", "end"].filter((_, i) => !isDeepStrictEqual(together[i], alone[i]));
    if (other.length && !asWritten[name]) wrong.push(`${name}: ${other.join(", ")}`);
    if (!other.length && asWritten[name]) wrong.push(`${name}: the same now, so it is no exception`);
  }
  assert.deepEqual(wrong, []);
}

test("after a shift and a rotation it draws what a play() of its own draws", async () => {
  await round(Object.entries(CASES), AS_WRITTEN, false);
});

test("the same when only the second mobject, such as the target, has moved", async () => {
  await round(Object.entries(CASES).filter(([, [mobjects]]) => mobjects().length > 1), SECOND_AS_WRITTEN, true);
});

test("Swap and CyclicReplace: the numbers of Manim CE 0.22.1", async () => {
  const run = async (make: (a: any, b: any, c: any) => any[]) => {
    const s: any = new e.Scene({ fps: 10 }), all = [-2, 0, 2].map((x) => new e.Square().shift([x, 0, 0]));
    s.frameHandler = async () => {};
    s.add(...all);
    await s.play(new e.Succession(make(...(all as [any, any, any]))));
    return all;
  };
  const xs = (all: any[]) => all.map((m) => Math.round(m.getCenter()[0] * 1e6) / 1e6 + 0);
  assert.deepEqual(xs(await run((a, b, c) => [new e.Swap(a, b, q), new e.Swap(b, c, q)])), [0, 2, -2]);
  assert.deepEqual(xs(await run((a, b) => [new e.Swap(a, b, q), new e.Swap(a, b, q)])), [-2, 0, 2]);
  assert.deepEqual(xs(await run((a, b, c) => [new e.CyclicReplace(a, b, c, q), new e.CyclicReplace(a, b, c, q)])), [2, -2, 0]);
  const [a] = await run((a, b) => [new e.Rotate(a, 0.5, q), new e.Swap(a, b, q)]);
  assert.ok(Math.abs(a.getWidth() - 2 * (Math.cos(0.5) + Math.sin(0.5))) < 1e-6, String(a.getWidth()));
});

test("the cache key sees a mobject that only matters at its turn", async () => {
  // The dot has moved since FocusOn was written, and is not in the scene.
  const key = async (x: number) => {
    const s: any = new e.Scene({ fps: 10 }), dot = new e.Dot(), focus = new e.FocusOn(dot, q);
    s.frameHandler = async () => {};
    dot.shift([x, 0, 0]);
    await s.play(new e.Succession([new e.Rotate(sq(), 1, q), focus]));
    return s.playRecords.at(-1).hash;
  };
  assert.equal(await key(1), await key(1));
  assert.notEqual(await key(1), await key(2));
});
