import { Scene, Square, Circle, FadeIn } from "../../../src/index.ts";

// Two plays with a still wait after each: the frame at the end of a wait
// equals the frame at the end of the play before it.
export class Holds extends Scene {
  async construct() {
    const square = new Square({ sideLength: 2, fillColor: "#ff0000", fillOpacity: 1, strokeWidth: 0 });
    await this.play(new FadeIn(square), { _playConfig: true, runTime: 0.2 });
    await this.wait(0.2);
    const circle = new Circle({ radius: 0.5, fillColor: "#0000ff", fillOpacity: 1, strokeWidth: 0 }).shift([3, 0, 0]);
    await this.play(new FadeIn(circle), { _playConfig: true, runTime: 0.2 });
    await this.wait(0.2);
  }
}
