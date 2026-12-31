// Runs in the main thread and throws in every worker: test/issue-329-workers-disable-caching.test.ts.
import { isMainThread } from "node:worker_threads";
import { Scene, Square } from "../../src/node.ts";

export class ThrowsInWorkers extends Scene {
  async construct() {
    const square = new Square();
    this.add(square);
    for (let i = 0; i < 8; i++) {
      await this.play(square.animate.shift([0.5, 0, 0]), { runTime: 0.2 });
      if (!isMainThread) throw new Error("thrown in a worker");
    }
  }
}
