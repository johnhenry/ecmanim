import { Scene, Text, FadeIn, Rectangle } from "../../../src/index.ts";

/** The problem appears only after the last play(): add(cover) then nothing. */
export class AddAfterPlay extends Scene {
  async construct() {
    const label = new Text("Revenue", { fontSize: 0.6 });
    label.name = "label";
    await this.play(new FadeIn(label), { _playConfig: true, runTime: 0.3 });
    const cover = new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 });
    cover.name = "cover";
    this.add(cover);
  }
}
