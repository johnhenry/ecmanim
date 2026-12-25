// Fine in the main thread; the workers end early, with exit code 0: test/issue-337-worker-early-exit.test.ts.
import { isMainThread } from "node:worker_threads";
import { Scene, Square } from "../../src/node.ts";

async function moves(scene: Scene, inWorker: () => unknown): Promise<void> {
  const square = new Square();
  scene.add(square);
  for (let i = 0; i < 4; i++) {
    await scene.play(square.animate.shift([0.5, 0, 0]), { runTime: 0.2 });
    if (!isMainThread) await inWorker();
  }
}

export class Exits extends Scene {
  async construct() { await moves(this, () => process.exit(0)); }
}

export class Waits extends Scene {
  async construct() { await moves(this, () => new Promise(() => {})); }
}

export default class Fine extends Scene {
  async construct() { await moves(this, () => {}); }
}
