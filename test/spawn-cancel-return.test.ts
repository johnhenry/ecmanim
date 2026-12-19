// Refs #230: TaskHandle.cancel() must call the spawned generator's return()
// exactly once, so `finally` blocks in a coroutine run on cancel.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";

const silentScene = () => new Scene({ fps: 20, frameHandler: async () => {} });

test("cancel() mid-run runs the generator's finally exactly once and never advances it again", async () => {
  const scene = silentScene();
  let cleanups = 0;
  let steps = 0;
  const task = scene.spawn(function* () {
    try {
      for (;;) {
        steps++;
        yield 0.2;
      }
    } finally {
      cleanups++;
    }
  });
  await scene.wait(0.5);
  const before = steps;
  assert.ok(before > 0);
  task.cancel();
  assert.equal(cleanups, 1);
  assert.equal(task.done, true);
  await scene.wait(1);
  assert.equal(steps, before, "not advanced after cancel");
  assert.equal(cleanups, 1);
});

test("cancel() before the first step: a not-yet-started generator has no finally to run", async () => {
  const scene = silentScene();
  let ran = 0;
  const task = scene.spawn(function* () {
    try {
      ran++;
      yield 1;
    } finally {
      ran += 10;
    }
  });
  task.cancel();
  await scene.wait(1);
  assert.equal(ran, 0, "body and finally never run (JS semantics for return() on a fresh generator)");
  assert.equal(task.done, true);
});

test("cancel() after normal completion is a no-op", async () => {
  const scene = silentScene();
  let cleanups = 0;
  const task = scene.spawn(function* () {
    try {
      yield 0.1;
    } finally {
      cleanups++;
    }
  });
  await scene.wait(0.5);
  assert.equal(task.done, true);
  assert.equal(cleanups, 1);
  task.cancel();
  assert.equal(cleanups, 1);
});

test("cancel() twice is idempotent", async () => {
  const scene = silentScene();
  let cleanups = 0;
  const task = scene.spawn(function* () {
    try {
      for (;;) yield 0.2;
    } finally {
      cleanups++;
    }
  });
  await scene.wait(0.3);
  task.cancel();
  task.cancel();
  assert.equal(cleanups, 1);
});

test("cancel() from inside another task cancels cleanly, whichever order they tick in", async () => {
  for (const victimFirst of [true, false]) {
    const scene = silentScene();
    let cleanups = 0;
    let victimSteps = 0;
    let victim: any;
    const spawnVictim = () =>
      (victim = scene.spawn(function* () {
        try {
          for (;;) {
            victimSteps++;
            yield 0.1;
          }
        } finally {
          cleanups++;
        }
      }));
    const spawnKiller = () =>
      scene.spawn(function* () {
        yield 0.3;
        victim.cancel();
      });
    if (victimFirst) {
      spawnVictim();
      spawnKiller();
    } else {
      victim = null;
      // killer ticks first; it needs the handle, which exists once spawned below
      const killer = scene.spawn(function* () {
        yield 0.3;
        victim.cancel();
      });
      spawnVictim();
      void killer;
    }
    await scene.wait(1);
    assert.equal(cleanups, 1, `victimFirst=${victimFirst}`);
    const frozen = victimSteps;
    await scene.wait(0.5);
    assert.equal(victimSteps, frozen);
  }
});

test("a task cancelling itself while being stepped runs finally once, after the step returns", async () => {
  const scene = silentScene();
  const log: string[] = [];
  let self: any;
  self = scene.spawn(function* () {
    try {
      yield 0.1;
      log.push("cancelling");
      self.cancel();
      log.push("after cancel call");
      yield 5;
      log.push("unreachable");
    } finally {
      log.push("finally");
    }
  });
  await scene.wait(1);
  assert.deepEqual(log, ["cancelling", "after cancel call", "finally"]);
  assert.equal(self.done, true);
});

test("a finally that yields does not keep the task alive and is not driven further", async () => {
  const scene = silentScene();
  const log: string[] = [];
  const task = scene.spawn(function* () {
    try {
      yield 1;
    } finally {
      log.push("finally");
      yield 1; // return() hands this back; the scene must not drive it
      log.push("after-finally-yield");
    }
  });
  await scene.wait(0.2);
  task.cancel();
  await scene.wait(2);
  assert.deepEqual(log, ["finally"]);
  assert.equal(task.done, true);
});

test("a finally that throws surfaces from cancel(), once, and the task is still done", async () => {
  const scene = silentScene();
  const task = scene.spawn(function* () {
    try {
      yield 1;
    } finally {
      throw new Error("cleanup failed");
    }
  });
  await scene.wait(0.2);
  assert.throws(() => task.cancel(), /cleanup failed/);
  assert.equal(task.done, true);
  task.cancel(); // second call is a quiet no-op
  await scene.wait(0.5); // scene loop is intact
});

test("a finally that throws when the task is cancelled by another task propagates out of the frame loop like any task error", async () => {
  const scene = silentScene();
  let victim: any;
  victim = scene.spawn(function* () {
    try {
      for (;;) yield 0.1;
    } finally {
      throw new Error("boom");
    }
  });
  scene.spawn(function* () {
    yield 0.2;
    victim.cancel();
  });
  await assert.rejects(scene.wait(1), /boom/);
});

test("cancelling a parent does not cancel children it spawned (existing semantics, unchanged)", async () => {
  const scene = silentScene();
  let childCleanups = 0;
  let childSteps = 0;
  const parent = scene.spawn(function* () {
    scene.spawn(function* () {
      try {
        for (;;) {
          childSteps++;
          yield 0.1;
        }
      } finally {
        childCleanups++;
      }
    });
    yield 5;
  });
  await scene.wait(0.3);
  parent.cancel();
  const s = childSteps;
  await scene.wait(0.5);
  assert.ok(childSteps > s, "child keeps running");
  assert.equal(childCleanups, 0);
});

test("cancel() works on a plain iterator without return()", async () => {
  const scene = silentScene();
  const it: Iterator<any> = { next: () => ({ done: false, value: 0.1 }) };
  const task = scene.spawn(it);
  await scene.wait(0.2);
  task.cancel();
  assert.equal(task.done, true);
});
