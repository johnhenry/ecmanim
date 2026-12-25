// After #315: the other places that give an animation a rate function from outside go through setRateFunc() too.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import {
  AnimationGroup, Camera, MovingCameraScene, RemoveTextLetterByLetter, Scene, Square, Text, Timeline, Uncreate, UntypeWithCursor, Unwrite,
  crossFade, fadeTransition, zoomInTransition, loadVectorFont,
} from "../src/node.ts";
import { linear } from "../src/animation/rate_functions.ts";

before(async () => { await loadVectorFont(); });

const square = (t: number) => t * t;
const TIMES = [0.25, 0.5, 0.75, 1];
/** `read()` after each of the four frames of a play of one second. */
async function frames(anim: any, read: () => number, scene: any = new Scene({ fps: 4 })): Promise<number[]> {
  const seen: number[] = [];
  scene.frameHandler = Object.assign(async () => { seen.push(read()); }, {});
  await scene.play(anim);
  return seen;
}

test("Timeline defaults: an animation that plays backwards still does", async () => {
  for (const Class of [Uncreate, Unwrite] as any[]) {
    for (const rateFunc of [linear, square]) {
      const m = new Square();
      const seen = await frames(new Timeline({ defaults: { rateFunc, runTime: 1 } }).add(new Class(m)).build(), () => m.strokeEnd);
      assert.deepEqual(seen, TIMES.map((t) => rateFunc(1 - t)), Class.name);
    }
  }
  for (const Class of [RemoveTextLetterByLetter, UntypeWithCursor] as any[]) {
    const text: any = new Text("abcdefgh");
    const left = () => text.submobjects.filter((g: any) => g.opacity * g.fillOpacity > 0).length;
    assert.deepEqual(await frames(new Timeline({ defaults: { rateFunc: linear, runTime: 1 } }).add(new Class(text)).build(), left), [6, 4, 2, 0], Class.name);
  }
  // Forwards, by name, on an .animate builder, and on an object without setRateFunc().
  const m = new Square();
  assert.deepEqual(await frames(new Timeline({ defaults: { rateFunc: "linear" as any, runTime: 1 } }).add(m.animate.shift([4, 0, 0])).build(), () => m.getCenter()[0]), [1, 2, 3, 4]);
  const plain: any = { runTime: 1 };
  new Timeline({ defaults: { rateFunc: square } }).add(plain);
  assert.equal(plain.rateFunc, square);
});

test("the camera moves and the scene transitions take a function or a name", async () => {
  for (const [rateFunc, f] of [[square, square], ["linear", linear]] as any[]) {
    const x = (frame: any) => frame.getCenter()[0], width = (frame: any) => frame.getWidth();
    const roll = (frame: any) => { const [a, b] = frame.points.filter((_: any, i: number) => i % 3 === 0); return (Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI) % Math.PI; };
    const camera = () => new MovingCameraScene({ fps: 4, camera: new Camera({ pixelWidth: 160, pixelHeight: 90 }) } as any) as any;
    const w = width(camera().getFrame()), config = { runTime: 1, rateFunc };
    for (const [move, read, want] of [
      [(s: any) => s.centerOn([4, 0, 0], config), x, (t: number) => 4 * f(t)],
      [(s: any) => { s.defineCameraStop("a", { center: [4, 0, 0] }); return s.goToCameraStop("a", config); }, x, (t: number) => 4 * f(t)],
      [(s: any) => { s.getFrame().scale(0.5); return s.resetCamera(config); }, width, (t: number) => w * (1 + f(t)) / 2],
      [(s: any) => s.rotateCamera(0.8, config), roll, (t: number) => 0.8 * f(t)],
    ] as any[]) {
      const scene = camera(), seen: number[] = [];
      scene.frameHandler = Object.assign(async () => { seen.push(read(scene.getFrame())); }, {});
      await move(scene);
      seen.forEach((v, i) => assert.ok(Math.abs(v - want(TIMES[i])) < 1e-6, `${move}: ${seen}`));
      assert.equal(seen.length, 4);
    }
    for (const run of [
      (s: any, m: any) => fadeTransition(s, m, { runTime: 1, rateFunc }),
      (s: any, m: any) => zoomInTransition(s, { center: [0, 0, 0], width: 1, height: 1 }, m, { runTime: 1, rateFunc }),
    ]) {
      const scene: any = new Scene({ fps: 4 }), old = new Square({ strokeOpacity: 1 }), seen: number[] = [];
      scene.add(old);
      scene.frameHandler = Object.assign(async () => { seen.push(scene.mobjects.flatMap((m: any) => m.getFamily()).find((m: any) => m === old)?.strokeOpacity ?? 0); }, {});
      await run(scene, new Square());
      seen.forEach((x, i) => assert.ok(Math.abs(x - (1 - f(TIMES[i]))) < 1e-9, `${seen}`));
      assert.equal(seen.length, 4);
    }
  }
  assert.ok(crossFade(new Square(), new Square(), { rateFunc: "linear" as any }) instanceof AnimationGroup);
});

test("a group built with reverseRateFunc is played backwards", async () => {
  const m = new Square();
  assert.deepEqual(await frames(new AnimationGroup([m.animate({ rateFunc: linear }).shift([4, 0, 0]).build()], { reverseRateFunc: true } as any), () => m.getCenter()[0]), [3, 2, 1, 0]);
});
