// Scenes that wait for what does not keep Node running: test/issue-346-waiting-scene.test.ts.
import { Scene, Square } from "../../src/node.ts";

const waits: Record<string, (ms: number) => Promise<unknown>> = {
  timer: (ms) => new Promise<void>((done) => { setTimeout(done, ms).unref(); }),
  signal: (ms) => new Promise<void>((done) => { AbortSignal.timeout(ms).addEventListener("abort", () => done()); }),
  atomics: (ms) => (Atomics as any).waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms).value,
  never: () => new Promise(() => {}),
};
const ms = Number(process.env.TEST_WAIT_MS ?? 300);

/** `first`: it waits before the first animation too. */
const waiting = (wait: () => Promise<unknown>, first = true) => class extends Scene {
  async construct() {
    const square = new Square();
    this.add(square);
    if (first) await wait();
    for (let i = 0; i < 4; i++) {
      await this.play(square.animate.shift([0.5, 0, 0]), { runTime: 0.2 });
      if (i === 1) await wait();
    }
  }
};

export const Timer = waiting(() => waits.timer(ms));
export const Signal = waiting(() => waits.signal(ms));
export const AtomicsWait = waiting(() => waits.atomics(ms));
export const Never = waiting(waits.never, false);
export const NeverStarts = waiting(waits.never);
