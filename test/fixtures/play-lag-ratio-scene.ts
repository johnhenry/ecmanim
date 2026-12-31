// The same scene with and without a lagRatio given to play(): test/issue-144-play-lag-ratio.test.ts.
import { Create, FadeIn, Scene, Square, Transform, VGroup } from "../../src/node.ts";

class Base extends Scene {
  lagRatio: number | undefined;
  async construct() {
    const row = (y: number) => new VGroup(...[-3, 0, 3].map((x) => new Square({ sideLength: 1, fillOpacity: 1 }).shift([x, y, 0])));
    const options = { runTime: 0.8, ...(this.lagRatio != null && { lagRatio: this.lagRatio }) };
    await this.play(new Create(row(2)), options);
    await this.wait(0.2);
    await this.play(new FadeIn(row(-2)), options);
    await this.play(new Create(row(0)), options);
  }
}
// Its own class, so that nothing else in the process has warned about it.
class Drift extends Transform {}
export class Ignored extends Scene {
  async construct() {
    for (let i = 0; i < 4; i++) {
      const pair = new VGroup(new Square(), new Square().shift([2, 0, 0]));
      await this.play(new Drift(pair, pair.copy().shift([0, 1, 0])), { runTime: 0.3, lagRatio: 0.5 });
    }
  }
}
export class Plain extends Base {}
export class Lagged extends Base { lagRatio = 0.5; }
