// addUpdater(fn, { hashExtra }): what an updater reads besides the mobjects on
// screen, as text for the partial-movie cache key. Without it the segments the
// updater runs in are drawn every time (test/issue-275-cached-frames.test.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene } from "../src/scene/Scene.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { FadeIn } from "../src/animation/Animation.ts";

async function waitHash(param: number): Promise<string> {
  const s = new Scene({ fps: 30 });
  const a = new Circle({ radius: 1 });
  s.add(a);
  a.addUpdater(() => {}, { hashExtra: () => `param:${param}` });
  await s.wait(0.05);
  return s.playRecords[s.playRecords.length - 1].hash;
}

test("wait(): a different hashExtra value changes the segment hash", async () => {
  assert.notEqual(await waitHash(5), await waitHash(10));
});

test("wait(): the SAME hashExtra value still produces the SAME hash (cache reuse preserved)", async () => {
  assert.equal(await waitHash(5), await waitHash(5));
});

test("wait(): a plain addUpdater(fn) with no config still works (hashExtra is optional)", async () => {
  const s = new Scene({ fps: 30 });
  const a = new Circle({ radius: 1 });
  s.add(a);
  a.addUpdater(() => {});
  await s.wait(0.05);
  assert.equal(s.playRecords.length, 1);
});

async function playHashUntouchedSim(param: number): Promise<string> {
  const s = new Scene({ fps: 30 });
  const a = new Circle({ radius: 1 });
  const sim = new Circle({ radius: 1 }); // NOT animated by the play() below
  s.add(a, sim);
  sim.addUpdater(() => {}, { hashExtra: () => `simParam:${param}` });
  await s.play(new FadeIn(a));
  return s.playRecords[s.playRecords.length - 1].hash;
}

test("play(): hashExtra on an UNANIMATED sibling's updater also changes the hash (closes the same blind spot for play(), not just wait())", async () => {
  assert.notEqual(await playHashUntouchedSim(5), await playHashUntouchedSim(10));
});
