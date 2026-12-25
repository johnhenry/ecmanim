// Fine in the main thread; the workers end early, with exit code 0: test/issue-337-worker-early-exit.test.ts.
import { isMainThread } from "node:worker_threads";
import { Scene, Square } from "../../src/node.ts";

async function moves(scene: Scene, inWorker: (i: number) => unknown): Promise<void> {
  const square = new Square();
  scene.add(square);
  for (let i = 0; i < 4; i++) {
    await scene.play(square.animate.shift([0.5, 0, 0]), { runTime: 0.2 });
    if (!isMainThread) await inWorker(i);
  }
}

export class Exits extends Scene {
  async construct() { await moves(this, () => process.exit(0)); }
}

export class Waits extends Scene {
  // After the last segment, when every worker has an encoder open.
  async construct() { await moves(this, (i) => i === 3 && new Promise(() => {})); }
}

export default class Fine extends Scene {
  async construct() { await moves(this, () => {}); }
}
