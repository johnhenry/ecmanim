import { Scene, Text, FadeIn } from "../../../src/index.ts";

export class Clean extends Scene {
  async construct() {
    const title = new Text("Clean title", { fontSize: 0.7 });
    title.name = "title";
    await this.play(new FadeIn(title), { _playConfig: true, runTime: 0.3 });
    await this.wait(0.2);
  }
}
