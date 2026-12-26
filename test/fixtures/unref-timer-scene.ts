// Waits on a timer that does not keep the process alive: test/issue-337-worker-early-exit.test.ts.
import { Scene, Square } from "../../src/node.ts";

export class UnrefTimer extends Scene {
  async construct() {
    const square = new Square();
    this.add(square);
    await this.play(square.animate.shift([1, 0, 0]), { runTime: 0.4 });
    await new Promise<void>((done) => { setTimeout(done, 300).unref(); });
    await this.play(square.animate.shift([1, 0, 0]), { runTime: 0.4 });
  }
}
