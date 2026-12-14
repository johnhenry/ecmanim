import { Scene, Text, Line } from "../../../src/index.ts";

/** No play() or wait() at all: only add(). A keyframe-only sampler would measure nothing. */
export class AddOnly extends Scene {
  async construct() {
    const label = new Text("Revenue", { fontSize: 0.6 });
    label.name = "label";
    const strike = new Line([-3, 0, 0], [3, 0, 0]);
    strike.name = "strike";
    this.add(label, strike);
  }
}
