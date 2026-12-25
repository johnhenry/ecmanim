// Uses MathTex and VText and loads nothing for them: test/workers-warmup.test.ts.
import { MathTex, Scene, VText } from "../../src/node.ts";

export class Formulas extends Scene {
  async construct() {
    for (const text of ["x^2", "y_1"]) {
      const row = [new MathTex(text).shift([-3, 0, 0]), new VText(text).shift([1, 0, 0])];
      this.add(...row);
      await this.wait(0.2);
      await this.play(...row.map((m) => m.animate.shift([0, 1, 0])), { runTime: 0.4 });
    }
  }
}
