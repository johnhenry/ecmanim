// The same scene with and without a rateFunc given to play(): test/issue-315-play-rate-func.test.ts.
import { Circle, LaggedStart, Scene, Square } from "../../src/node.ts";

class Base extends Scene {
  rateFunc: ((t: number) => number) | undefined;
  async construct() {
    const a = new Square({ fillOpacity: 1, sideLength: 1 }).shift([-3, 1, 0]), b = new Circle({ fillOpacity: 1, radius: 0.5 }).shift([-3, -1, 0]);
    this.add(a, b);
    const options = this.rateFunc ? { runTime: 0.8, rateFunc: this.rateFunc } : { runTime: 0.8 };
    await this.play(a.animate.shift([6, 0, 0]), options);
    await this.play(new LaggedStart([a.animate.shift([-6, 0, 0]), b.animate.shift([6, 0, 0])]), options);
    await this.wait(0.2);
    await this.play(b.animate.shift([-6, 0, 0]), options);
  }
}
export class Plain extends Base {}
export class Eased extends Base { rateFunc = (t: number) => t ** 4; }
