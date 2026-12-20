// Refs #230: spawned-task lifecycle. (1) a task whose generator throws is
// finished: the error surfaces once; (2) tasks still live when the scene ends
// are cancelled like cancel(): return() exactly once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { runConstruct, sampleSceneAt } from "../src/scene/orchestrate.ts";
import { toPlanIR } from "../src/authoring/plan.ts";

const silentScene = () => new Scene({ fps: 20, frameHandler: async () => {} });

test("a task whose generator throws on step 2: error surfaces once, task is done, others keep running", async () => {
  const scene = silentScene();
  let steps = 0;
  let returns = 0;
  const bad = scene.spawn(function* () {
    try {
      yield 0.1;
      throw new Error("step 2 failed");
    } finally {
      returns++;
    }
  });
  let other = 0;
  scene.spawn(function* () {
    for (;;) {
      other++;
      yield 0.1;
    }
  });
  await assert.rejects(scene.wait(1), /step 2 failed/);
  assert.equal(bad.done, true);
  const seen = other;
  await scene.wait(1); // must not rethrow
  await scene.wait(1);
  assert.ok(other > seen, "other task keeps running");
  assert.equal(returns, 1, "finally ran once because the throw unwound it; return() was not called again");
  void steps;
});

test("a thrown task is not return()ed, and join() on it resolves", async () => {
  const scene = silentScene();
  let returnCalls = 0;
  const iter: Iterator<any> = {
    next() {
      throw new Error("bad next");
    },
    return() {
      returnCalls++;
      return { done: true, value: undefined };
    },
  };
  const t = scene.spawn(iter);
  await assert.rejects(scene.wait(0.5), /bad next/);
  assert.equal(t.done, true);
  await t.join();
  await scene.wait(0.5);
  assert.equal(returnCalls, 0);
});

test("scene end (render) cancels live tasks: finally runs exactly once", async () => {
  let cleanups = 0;
  class S extends Scene {
    async construct() {
      this.spawn(function* () {
        try {
          for (;;) yield 0.1;
        } finally {
          cleanups++;
        }
      });
      await this.wait(0.5);
    }
  }
  const s = new S({ fps: 20, frameHandler: async () => {} });
  await s.render();
  assert.equal(cleanups, 1);
  s.dispose();
  assert.equal(cleanups, 1, "dispose() after the run is a no-op");
});

test("a task outlives play()/wait() within the scene; only scene end cancels it", async () => {
  const scene = silentScene();
  let cleanups = 0;
  await runConstruct(async (sc: Scene) => {
    sc.spawn(function* () {
      try {
        for (;;) yield 0.1;
      } finally {
        cleanups++;
      }
    });
    await sc.wait(0.5);
    assert.equal(cleanups, 0);
    await sc.wait(0.5);
    assert.equal(cleanups, 0);
  }, scene);
  assert.equal(cleanups, 1, "runConstruct (bare construct function) disposes");
});

test("construct throwing still disposes tasks, and construct's error wins over a throwing finally", async () => {
  const scene = silentScene();
  let cleanups = 0;
  await assert.rejects(
    runConstruct(async (sc: Scene) => {
      sc.spawn(function* () {
        try {
          for (;;) yield 0.1;
        } finally {
          cleanups++;
          throw new Error("cleanup");
        }
      });
      await sc.wait(0.3);
      throw new Error("construct failed");
    }, scene),
    /construct failed/,
  );
  assert.equal(cleanups, 1);
});

test("a finally that throws at scene end surfaces once, all other tasks are still cancelled", async () => {
  const scene = silentScene();
  const log: string[] = [];
  const mk = (name: string, boom: boolean) =>
    scene.spawn(function* () {
      try {
        for (;;) yield 0.1;
      } finally {
        log.push(name);
        if (boom) throw new Error(`boom ${name}`);
      }
    });
  mk("a", true);
  mk("b", false);
  await assert.rejects(
    runConstruct(async (sc: Scene) => {
      await sc.wait(0.3);
    }, scene),
    /boom a/,
  );
  assert.deepEqual(log, ["a", "b"]);
  scene.dispose(); // idempotent, quiet
  assert.deepEqual(log, ["a", "b"]);
});

test("sampleSceneAt (scrub stop) cancels live tasks", async () => {
  let cleanups = 0;
  await sampleSceneAt(async (sc: Scene) => {
    sc.spawn(function* () {
      try {
        for (;;) yield 0.1;
      } finally {
        cleanups++;
      }
    });
    await sc.wait(5);
  }, 0.5, { fps: 20 });
  assert.equal(cleanups, 1);
});

test("toPlanIR (dry run, plain construct function) cancels live tasks", async () => {
  let cleanups = 0;
  await toPlanIR(async (sc: Scene) => {
    sc.spawn(function* () {
      try {
        for (;;) yield 0.1;
      } finally {
        cleanups++;
      }
    });
    await sc.wait(0.5);
  });
  assert.equal(cleanups, 1);
});

test("dispose() on an already-cancelled or completed task does not call return() again", async () => {
  const scene = silentScene();
  let cleanups = 0;
  const t = scene.spawn(function* () {
    try {
      for (;;) yield 0.1;
    } finally {
      cleanups++;
    }
  });
  await scene.wait(0.3);
  t.cancel();
  scene.dispose();
  assert.equal(cleanups, 1);
});

for (const phase of ["begin", "interpolate", "finish"] as const) {
  test(`an animation step that throws in ${phase}() finishes the task: error once, return() once, others keep running`, async () => {
    const scene = silentScene();
    let cleanups = 0;
    const anim: any = {
      runTime: 0.3,
      begin() { if (phase === "begin") throw new Error(`anim ${phase}`); },
      interpolate() { if (phase === "interpolate") throw new Error(`anim ${phase}`); },
      finish() { if (phase === "finish") throw new Error(`anim ${phase}`); },
    };
    const bad = scene.spawn(function* () {
      try {
        yield anim;
        yield 5;
      } finally {
        cleanups++;
      }
    });
    let other = 0;
    scene.spawn(function* () {
      for (;;) {
        other++;
        yield 0.1;
      }
    });
    await assert.rejects(scene.wait(1), new RegExp(`anim ${phase}`));
    assert.equal(bad.done, true);
    assert.equal(cleanups, 1, "return() ran the finally once");
    const seen = other;
    await scene.wait(1); // must not rethrow
    await scene.wait(1);
    assert.ok(other > seen);
    assert.equal(cleanups, 1);
    await bad.join();
  });
}
