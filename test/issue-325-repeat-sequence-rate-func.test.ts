// Repeat and Sequence use a rate function that is set on them: by
// setRateFunc(), scene.play() or a Timeline's defaults (#325).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Repeat, Scene, Sequence, Square, Timeline, Transform } from "../src/index.ts";
import { linear, smooth, thereAndBack } from "../src/animation/rate_functions.ts";

const square = (t: number) => t * t;
const TIMES = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
const shift = (m: any, config = {}) => new Transform(m, m.copy().shift([10, 0, 0]), { rateFunc: linear, ...config });

/** Where the square is after each of the eight frames of a play of one second. */
async function play(make: (m: any) => any, options: object = {}): Promise<number[]> {
  const m = new Square(), scene = new Scene({ fps: 8 }), xs: number[] = [];
  scene.add(m);
  scene.frameHandler = Object.assign(async () => { xs.push(m.getCenter()[0]); }, {}) as any;
  await scene.play(make(m), options);
  return xs;
}
const near = (got: number[], want: number[]) => {
  assert.equal(got.length, want.length);
  got.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 1e-6, `[${got}] is not [${want}]`));
};
// What is drawn without a rate function, at time t.
const twice = (t: number) => 10 * (t <= 0.5 ? 2 * t : 2 * t - 1);
const bounce = (t: number) => 10 * (t <= 0.5 ? 2 * t : 2 - 2 * t);
const late = (t: number) => 10 * Math.max(0, Math.min(1, 2 * t - 1));
const repeat = (config = {}) => (m: any) => new Repeat(shift(m, { runTime: 0.5 }), { count: 2, ...config });
const sequence = (m: any) => Sequence(shift(m, { runTime: 0.5 }), { from: 15 });

test("nothing changes without one", async () => {
  near(await play(repeat()), TIMES.map(twice));
  near(await play(repeat({ yoyo: true })), TIMES.map(bounce));
  near(await play(sequence), TIMES.map(late));
  // One given to the constructor of a Repeat is still not used: its cycles have their own.
  near(await play(repeat({ rateFunc: square })), TIMES.map(twice));
  assert.equal(Object.hasOwn(repeat()(new Square()), "easesWhole"), false, "no new field, so no new cache key");
});

test("scene.play() eases all cycles as a whole", async () => {
  near(await play(repeat(), { rateFunc: square }), TIMES.map((t) => twice(square(t))));
  near(await play(repeat({ yoyo: true }), { rateFunc: "smooth" }), TIMES.map((t) => bounce(smooth(t))));
  near(await play(sequence, { rateFunc: square }), TIMES.map((t) => late(square(t))));
});

test("the wrapped animation keeps its own inside it", async () => {
  const make = (m: any) => new Repeat(shift(m, { runTime: 0.5, rateFunc: smooth }), { count: 2 });
  near(await play(make, { rateFunc: square }), TIMES.map((t) => 10 * smooth(twice(square(t)) / 10)));
});

test("setRateFunc(), also on a copy, and backwards", async () => {
  near(await play((m) => repeat()(m).setRateFunc(square)), TIMES.map((t) => twice(square(t))));
  near(await play((m) => sequence(m).setRateFunc(square)), TIMES.map((t) => late(square(t))));
  near(await play(repeat({ reverseRateFunc: true }), { rateFunc: linear }), TIMES.map((t) => twice(1 - t)));
  const copy: any = repeat()(new Square()).setRateFunc(square).copy();
  copy.begin();
  copy.interpolate(0.5);
  assert.ok(Math.abs(copy.mobject.getCenter()[0] - twice(0.25)) < 1e-6);
});

test("the defaults of a Timeline", async () => {
  for (const [make, at] of [[repeat(), twice], [sequence, late]] as const) {
    near(await play((m) => new Timeline({ defaults: { rateFunc: square } }).add(make(m)).build()), TIMES.map((t) => at(square(t))));
  }
});

test("the end is that of the wrapped animation, as in a group", async () => {
  const m = new Square(), scene = new Scene({ fps: 8 });
  scene.add(m);
  scene.frameHandler = Object.assign(async () => {}, {}) as any;
  await scene.play(repeat()(m), { rateFunc: thereAndBack });
  assert.ok(Math.abs(m.getCenter()[0] - 10) < 1e-6);
});

test("a change of the rate function changes the cache key", async () => {
  const key = async (options: object, make: (m: any) => any) => {
    const m = new Square(), scene = new Scene({ fps: 8 });
    scene.add(m);
    scene.frameHandler = Object.assign(async () => {}, {}) as any;
    await scene.play(make(m), options);
    return scene.playRecords[0].hash;
  };
  for (const make of [repeat(), sequence]) {
    const keys = [await key({}, make), await key({ rateFunc: square }, make), await key({ rateFunc: thereAndBack }, make), await key({ rateFunc: smooth }, make)];
    assert.equal(new Set(keys).size, 4, `${keys}`);
  }
});

test("setRateFunc(linear) after adding keeps the old motion under a Timeline's default", async () => {
  for (const [make, at] of [[repeat(), twice], [sequence, late]] as const) {
    near(await play((m) => {
      const anim = make(m), timeline = new Timeline({ defaults: { rateFunc: square } }).add(anim);
      anim.setRateFunc(linear);
      return timeline.build();
    }), TIMES.map(at));
  }
});
