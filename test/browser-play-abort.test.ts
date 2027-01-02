// play()'s `signal` option, driven with a stub canvas and requestAnimationFrame.
import { test } from "node:test";
import assert from "node:assert/strict";

import { Camera, MovingCameraScene, play, Scene } from "../src/browser.ts";

const ctx = new Proxy({} as any, {
  get: (t, k) => (k in t ? t[k] : () => ({ width: 0, addColorStop() {} })),
  set: (t, k, v) => { t[k] = v; return true; },
});
const canvas = () => ({ width: 32, height: 18, getContext: () => ctx });

/** Run `fn` with rAF delivering frames, or never delivering one (hidden tab). */
async function withRaf(deliver: boolean, fn: () => Promise<void>) {
  const g = globalThis as any;
  const before = g.requestAnimationFrame;
  g.requestAnimationFrame = (cb: (t: number) => void) => { if (deliver) setTimeout(() => cb(performance.now()), 1); return 1; };
  try { await fn(); } finally { g.requestAnimationFrame = before; }
}

class Waits extends Scene {
  async construct() { await this.wait(0.2); }
}

test("aborting stops a looping play() and rejects with the signal's reason", () => withRaf(true, async () => {
  const ac = new AbortController();
  const reason = new Error("stop");
  let runs = 0;
  let cleanedUp = 0;
  const done = play(async (scene: Scene) => {
    runs++;
    try { await scene.wait(0.2); } finally { cleanedUp++; }
  }, { canvas: canvas(), fps: 60, loop: true, signal: ac.signal });
  setTimeout(() => ac.abort(reason), 500);
  await assert.rejects(done, (e) => e === reason);
  assert.ok(runs >= 2, `looped ${runs} times before the abort`);
  assert.equal(cleanedUp, runs);
}));

test("a looping play() starts every round on the first background", () => withRaf(true, async () => {
  const ac = new AbortController(), seen: string[] = [];
  await assert.rejects(play(async (scene: Scene) => {
    seen.push(scene.camera!.background);
    if (seen.length === 3) ac.abort();
    await scene.wait(0.05);
    scene.setBackgroundColor("#ff8800");
    await scene.wait(0.05);
    seen.push(scene.camera!.background);
  }, { canvas: canvas(), fps: 60, loop: true, signal: ac.signal, background: "#102030" }), { name: "AbortError" });
  assert.deepEqual(seen, ["#102030", "#ff8800", "#102030"]);
}));

test("aborting settles play() even when no further animation frame arrives", () => withRaf(false, async () => {
  const ac = new AbortController();
  const done = play(Waits, { canvas: canvas(), fps: 60, signal: ac.signal });
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(done, { name: "AbortError" });
}));

test("an already-aborted signal never starts the scene", () => withRaf(true, async () => {
  let ran = false;
  await assert.rejects(play(() => { ran = true; }, { canvas: canvas(), signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(ran, false);
}));

test("a looping play() starts every round with the camera as it was given", () => withRaf(true, async () => {
  const ac = new AbortController(), seen: unknown[] = [], camera = new Camera({ frameHeight: 4, frameWidth: 8, frameCenter: [1, 0, 0] } as any);
  await assert.rejects(play(class extends MovingCameraScene {
    async construct() {
      const { frame } = this.camera as any;
      seen.push([Math.round(frame.getWidth()), Math.round(frame.getCenter()[0])]);
      if (seen.length === 3) ac.abort();
      await this.wait(0.03);
      frame.scale(0.5).shift([2, 0, 0]);
      await this.wait(0.03);
    }
  }, { canvas: canvas(), fps: 60, loop: true, signal: ac.signal, camera } as any), { name: "AbortError" });
  assert.deepEqual(seen, [seen[0], seen[0], seen[0]]);
}));
