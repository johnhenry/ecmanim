// #159: scene.undo() / redo(), and scene.checkpoint(name).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Camera, Circle, Create, Dot, Scene, Square, ThreeDScene, ValueTracker, Transform, AnimationGroup } from "../src/index.ts";

const near = (a: number[], b: number[]) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-9, `${a} vs ${b}`));
const quiet = (undoDepth = 0): Scene => {
  const s = new Scene({ fps: 10, camera: new Camera({ pixelWidth: 160, pixelHeight: 90 }) });
  s.frameHandler = async () => {};
  s.undoDepth = undoDepth;
  return s;
};
const right = (m: any) => m.animate.shift([1, 0, 0]);
const quick = { runTime: 0.2 };

test("off by default: nothing is remembered, nothing to undo", async () => {
  const s = quiet();
  const c = new Circle();
  await s.play(new Create(c), quick);
  assert.equal(s.undoDepth, 0);
  assert.equal((s as any)._undoStack.length, 0);
  assert.equal(s.undo(), false);
  assert.equal(s.redo(), false);
  assert.deepEqual(s.mobjects, [c]);
});

test("undo and redo step through plays and waits; the same mobject objects", async () => {
  const s = quiet(10);
  const c = new Circle(), q = new Square();
  await s.play(new Create(c), quick);
  await s.play(right(c), quick);
  s.add(q);
  await s.wait(0.3);
  const end = [s.time, s.frameCount, s.playCount];

  assert.equal(s.undo(), true); // the wait
  assert.deepEqual(s.mobjects, [c, q]);
  near([s.time], [0.4]);
  assert.equal(s.undo(), true); // the move
  assert.deepEqual(s.mobjects, [c]);
  near(c.getCenter(), [0, 0, 0]);
  assert.deepEqual([s.playCount, s.playRecords.length], [1, 1]);
  assert.equal(s.undo(), true); // the creation
  assert.deepEqual([s.mobjects.length, s.time, s.playCount], [0, 0, 0]);
  assert.equal(s.undo(), false);

  while (s.redo());
  assert.deepEqual(s.mobjects, [c, q]);
  near(c.getCenter(), [1, 0, 0]);
  near([s.time, s.frameCount, s.playCount], end);
  assert.equal(s.undo(), true, "and back again");
});

test("a new play forgets what could be redone; undoDepth limits the steps", async () => {
  const s = quiet(2);
  const c = new Circle();
  s.add(c);
  for (let i = 0; i < 4; i++) await s.play(right(c), quick);
  assert.deepEqual([s.undo(), s.undo(), s.undo()], [true, true, false]);
  near(c.getCenter(), [2, 0, 0]);
  await s.play(c.animate.shift([0, 1, 0]), quick);
  assert.equal(s.redo(), false);
  near(c.getCenter(), [2, 1, 0]);
});

test("while frames are being written it throws, and the history stays", async () => {
  const s = quiet(5);
  await s.wait(0.2);
  s.writingFrames = true;
  assert.throws(() => s.undo(), /being written/);
  s.writingFrames = false;
  assert.equal(s.undo(), true);
  assert.equal(s.redo(), true);
});

test("checkpoints: by name, any order, replaced by the same name", async () => {
  const s = quiet(10);
  const c = new Circle();
  s.add(c);
  const plain = s.saveState();
  assert.equal(s.checkpoint("start").time, 0);
  await s.play(right(c), quick);
  s.checkpoint("moved");
  await s.play(right(c), quick);
  s.restoreState("start");
  near(c.getCenter(), [0, 0, 0]);
  assert.equal(s.undo(), false, "nothing lies before the start");
  s.restoreState("moved");
  near([...c.getCenter(), s.time], [1, 0, 0, 0.2]);
  await s.play(right(c), quick);
  s.restoreState("moved");
  near(c.getCenter(), [1, 0, 0]);
  await s.play(right(c), quick);
  s.checkpoint("moved");
  s.restoreState();
  near([...c.getCenter(), s.time], [0, 0, 0, plain.time]);
  s.restoreState("moved");
  near(c.getCenter(), [2, 0, 0]);
  assert.throws(() => s.restoreState("other"), /no checkpoint "other"; there are "start", "moved"/);
  assert.throws(() => quiet().restoreState("x"), /call scene.checkpoint/);
  assert.throws(() => s.checkpoint(""), TypeError);
});

test("undo keeps the steps before a restored state", async () => {
  const s = quiet(10);
  const c = new Circle();
  s.add(c);
  await s.play(right(c), quick);
  s.checkpoint("one");
  await s.play(right(c), quick);
  await s.play(right(c), quick);
  s.restoreState("one");
  assert.equal(s.undo(), true);
  near(c.getCenter(), [0, 0, 0]);
  assert.equal(s.undo(), false);
});

test("remembering does not change the hashes of the segments", async () => {
  const run = async (depth: number) => {
    const s = quiet(depth);
    const c = new Circle();
    await s.play(new Create(c), quick);
    await s.play(right(c), quick);
    await s.wait(0.2);
    return s.playRecords.map((r) => r.hash);
  };
  assert.deepEqual(await run(5), await run(0));
});

test("a tracker that is not in the scene goes back with the play that moved it", async () => {
  for (const play of [
    (s: Scene, t: ValueTracker) => s.play(t.animate.setValue(2), quick),
    (s: Scene, t: ValueTracker) => s.play(new AnimationGroup([t.animate.setValue(2)]), quick),
  ]) {
    const s = quiet(5), t = new ValueTracker(0);
    const dot = new Dot();
    dot.addUpdater((m: any) => m.moveTo([t.getValue(), 0, 0]));
    s.add(dot);
    await play(s, t);
    near(dot.getCenter(), [2, 0, 0]);
    s.undo();
    assert.equal(t.getValue(), 0);
    await s.wait(0.2);
    near(dot.getCenter(), [0, 0, 0]);
    s.undo();
    await play(s, t);
    s.undo(); s.redo();
    assert.equal(t.getValue(), 2);
    s.undo();
    assert.equal(t.getValue(), 0);
    assert.ok(!s.mobjects.includes(t as any));
  }
});

test("the target of a Transform, and members of a group outside the scene", async () => {
  const s = quiet(5), a = new Square(), b = new Circle();
  s.add(a);
  await s.play(new Transform(a, b), quick);
  b.shift([3, 0, 0]);
  s.undo();
  near(b.getCenter(), [0, 0, 0]);
  near([a.getWidth()], [2]);
  assert.deepEqual(s.mobjects, [a]);
});

test("moveCamera is a step of its own, and the ambient rotation goes back", async () => {
  const s = new ThreeDScene({ fps: 10 }) as any, t = new ValueTracker(0), c = new Circle();
  s.undoDepth = 5;
  await s.play(right(c), quick);
  const phi = s.camera.phi;
  await s.moveCamera({ phi: phi + 1 }, { runTime: 0.3, addedAnims: [t.animate.setValue(1)] });
  s.undo();
  near([s.camera.phi, s.time, t.getValue()], [phi, 0.2, 0]);
  near(c.getCenter(), [1, 0, 0]);
  s.redo();
  near([s.camera.phi, s.time, t.getValue()], [phi + 1, 0.5, 1]);
  s.undo();
  await s.moveCamera({ phi: phi + 2 }, { runTime: 0.3 });
  assert.equal(s.redo(), false, "a new step");
  s.checkpoint("here");
  await s.moveCamera({ phi }, { runTime: 0.3 });
  s.restoreState("here");
  s.undo();
  near([s.camera.phi], [phi]);
  s.beginAmbientCameraRotation({ rate: 1 });
  await s.wait(0.2);
  s.stopAmbientCameraRotation();
  s.undo();
  near([s.camera.theta], [new ThreeDScene().camera.theta]);
  await s.wait(0.2);
  near([s.camera.theta], [new ThreeDScene().camera.theta + 0.2]);
});

test("during a step nothing can be rewound; afterwards it can, also when the step failed", async () => {
  const s = quiet(5), c = new Circle();
  const state = s.saveState();
  await s.wait(0.2);
  const running = s.play(right(c), quick);
  assert.throws(() => s.undo(), /undo\(\): a play\(\).* still running/);
  assert.throws(() => s.redo(), /redo\(\)/);
  assert.throws(() => s.restoreState(state), /restoreState\(\)/);
  await running;
  c.addUpdater(() => { throw new Error("mine"); });
  s.add(c);
  await assert.rejects(s.wait(0.2), /mine/);
  c.clearUpdaters();
  assert.equal(s.undo(), true);
});

test("no snapshots while a file is written; a lower undoDepth drops the older ones", async () => {
  const s = quiet(5) as any;
  s.writingFrames = true;
  await s.wait(0.2);
  assert.equal(s._undoStack.length, 0);
  assert.throws(() => s.undo(), /being written/);
  s.writingFrames = false;
  for (let i = 0; i < 4; i++) await s.wait(0.2);
  s.undoDepth = 2;
  assert.deepEqual([s.undo(), s.undo(), s.undo()], [true, true, false]);
  near([s.time], [0.6]);
  s.undoDepth = 0;
  assert.deepEqual([s.redo(), s._redoStack.length], [false, 0]);
});

test("a subclass sets undoDepth as a field", async () => {
  class Mine extends Scene { undoDepth = 5; }
  const s = new Mine({ fps: 10, camera: new Camera({ pixelWidth: 160, pixelHeight: 90 }) });
  s.frameHandler = async () => {};
  await s.wait(0.2);
  assert.equal(s.undo(), true);
  near([s.time], [0]);
});

test("the stopCondition of a wait() may call restoreState(), but not undo()", async () => {
  const s = quiet(5), c = new Circle();
  s.add(c);
  const state = s.saveState();
  c.shift([1, 0, 0]);
  await s.waitUntil(() => { s.restoreState(state); return true; }, 1);
  near(c.getCenter(), [0, 0, 0]);
  near([s.time], [0]);
  await assert.rejects(s.waitUntil(() => s.undo(), 1), /still running/);
  // Not when a play() runs beside the wait().
  await assert.rejects(Promise.all([s.play(right(c), quick), s.waitUntil(() => { s.restoreState(state); return true; }, 1)]), /still running/);
});
