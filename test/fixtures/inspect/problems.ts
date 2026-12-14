import { Scene, Text, FadeIn, Create, Line, Rectangle } from "../../../src/index.ts";

export class Problems extends Scene {
  async construct() {
    const label = new Text("Revenue", { fontSize: 0.6 });
    label.name = "label";
    await this.play(new FadeIn(label), { _playConfig: true, runTime: 0.3 });
    const strike = new Line([-3, 0, 0], [3, 0, 0]);
    strike.name = "strike";
    await this.play(new Create(strike), { _playConfig: true, runTime: 0.3 });
    const cover = new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 });
    cover.name = "cover";
    this.add(cover);
    await this.wait(0.3);
  }
}
