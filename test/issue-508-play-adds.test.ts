// #508: as in Manim CE, play() adds what it animates when it is not in the scene.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AnimationGroup, Camera, Circle, Code, FadeIn, FadeOut, LaggedStart, MovingCameraScene, ReplacementTransform, Scene, Square, Succession,
  ThreeDScene, Transform, ValueTracker, VGroup,
} from "../src/index.ts";

/** Runs `construct` and returns what was in the scene in the first and the last frame, and after it. */
async function drawn(construct: (s: any) => Promise<unknown>, scene: any = new Scene({ fps: 10 })): Promise<{ first: any[]; last: any[]; after: any[] }> {
  const frames: any[][] = [];
  scene.frameHandler = async (mobjects: any[]) => { frames.push([...mobjects]); };
  await construct(scene);
  return { first: frames[0], last: frames.at(-1)!, after: scene.mobjects };
}

test(".animate and Transform of something never added draw it, and it stays", async () => {
  const a = new Square(), b = new Square();
  const seen = await drawn((s) => s.play((a as any).animate.shift([1, 0, 0]), new Transform(b, new Circle())));
  assert.deepEqual(seen, { first: [a, b], last: [a, b], after: [a, b] });
});

test("FadeOut of something never added fades it out; FadeIn adds nothing twice", async () => {
  const a = new Square(), b = new Square();
  const seen = await drawn((s) => s.play(new FadeOut(a), new FadeIn(b), (b as any).animate.shift([1, 0, 0])));
  assert.deepEqual(seen.first, [a, b]);
  assert.deepEqual(seen.after, [b]);
});

test("the parts of groups of animations come in too", async () => {
  const [a, b, c] = [new Square(), new Square(), new Square()] as any[];
  const seen = await drawn((s) => s.play(new AnimationGroup([a.animate.shift([1, 0, 0]), new LaggedStart([b.animate.shift([1, 0, 0]), c.animate.shift([1, 0, 0])])])));
  assert.deepEqual(seen.first, [a, b, c]);
});

test("what an animation of the same play brings in later is not there before", async () => {
  const [a, b] = [new Square(), new Circle()] as any[];
  const one = await drawn((s) => s.play(new Succession([new ReplacementTransform(a, b), b.animate.shift([1, 0, 0])])));
  assert.deepEqual([one.first, one.after], [[a], [b]]);
});

test("in a Succession it comes in at its turn, as with separate plays, also after a FadeOut", async () => {
  const [a, b] = [new Square(), new Circle()] as any[];
  const seen = await drawn((s) => s.play(new Succession([a.animate.shift([1, 0, 0]), new FadeOut(a), b.animate.shift([1, 0, 0]), a.animate.shift([1, 0, 0])])));
  assert.deepEqual([seen.first, seen.last, seen.after], [[a], [b, a], [b, a]]);
});

test("Code.diffTo() of a code that was never added draws the whole code", async () => {
  const a = new Code("let x = 1", { language: "js" }), b = new Code("let y = 1 + 2", { language: "js" });
  const seen = await drawn((s) => s.play(a.diffTo(b)));
  assert.equal(seen.first[0], a);
});

test("what is in the scene is not added again: a group of its members, a member of a group", async () => {
  const [a, b, c] = [new Square(), new Square(), new Square()] as any[];
  assert.deepEqual((await drawn((s) => { s.add(a, b); return s.play((new VGroup(a, b) as any).animate.shift([1, 0, 0])); })).first, [a, b]);
  const group = new VGroup(a, b);
  assert.deepEqual((await drawn((s) => { s.add(group); return s.play(a.animate.shift([1, 0, 0])); })).first, [group]);
  // Only the member that is missing comes in.
  assert.deepEqual((await drawn((s) => { s.add(a); return s.play((new VGroup(a, c) as any).animate.shift([1, 0, 0])); })).first, [a, c]);
});

test("a ValueTracker and the frame of the camera are not drawn", async () => {
  const x: any = new ValueTracker(0);
  assert.deepEqual((await drawn((s) => s.play(x.animate.setValue(1)))).after, []);
  assert.equal(x.getValue(), 1);
  const scene: any = new MovingCameraScene({ fps: 10 });
  scene.camera = new Camera();
  scene.setupFrame();
  assert.deepEqual((await drawn((s) => s.play(s.camera.frame.animate.shift([1, 0, 0])), scene)).after, []);
});

test("also with moveCamera() and spawn()", async () => {
  const a: any = new Square();
  assert.deepEqual((await drawn((s) => s.moveCamera({ phi: 1 }, { runTime: 0.5, addedAnims: [a.animate.shift([1, 0, 0])] }), new ThreeDScene({ fps: 10 }))).after, [a]);
  const b: any = new Square();
  const seen = await drawn((s) => { s.spawn(function* () { yield b.animate.shift([1, 0, 0]); }); return s.wait(0.5); });
  assert.deepEqual(seen.last, [b]);
});
