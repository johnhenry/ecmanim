// Keeps Node running while a scene waits, and says so when it waits for long (#346).
// Node ends as soon as nothing is left that keeps it alive, and what a scene
// awaits need not: a timer with .unref(), AbortSignal.timeout(), Atomics.waitAsync().
// Node-only.

/// <reference types="node" />
import { isMainThread } from "node:worker_threads";
import type { Scene } from "../scene/Scene.ts";
import { logMessage } from "../core/log.ts";

/** Seconds without a new frame before the note. The variable is for the tests. */
const limit = (): number => Number(process.env.ECMANIM_WAIT_NOTE_SECONDS) || 30;

/**
 * Runs a scene (`run`) and gives the longest time it went without a new frame, in seconds.
 *
 * After the note Node is not kept alive any longer, until the next frame: a program
 * that has given up on the render can end. `ecmanim render` keeps itself alive.
 *
 * `known`, for a worker thread of renderParallel(): the longest such time in the
 * main thread, which ran the scene before. The note comes that much later. A worker
 * that then ends is reported by renderParallel().
 */
export async function stayAwake(scene: Scene, run: () => Promise<unknown>, known?: number): Promise<number> {
  const step = limit() / 30;
  const noteAfter = limit() + (known ?? 0);
  let seen = scene.frameCount, noted = false, longest = 0;
  // Ticks are counted, not time: while a frame is drawn no tick comes, so a slow frame is not a wait.
  let ticks = 0;
  const timer = setInterval(() => {
    if (scene.frameCount !== seen) {
      seen = scene.frameCount;
      ticks = 0;
      noted = false;
      timer.ref();
      return;
    }
    const waited = ++ticks * step;
    longest = Math.max(longest, waited);
    if (waited < noteAfter || noted) return;
    noted = true;
    const last = scene.playRecords.length - 1;
    logMessage("WARNING", `[ecmanim] no new frame for ${Math.round(waited)} s: the scene is waiting for something ` +
      (last < 0 ? "before its first animation" : `after animation ${last} (play() and wait() calls, counted from 0)`) +
      (isMainThread ? ". The render goes on when it comes." : ", in a worker but not in the main thread."));
    timer.unref();
  }, step * 1000);
  try {
    await run();
  } finally {
    clearInterval(timer);
  }
  return longest;
}
