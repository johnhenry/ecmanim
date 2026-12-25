// A scene that is only the default export: test/issue-330-default-scene.test.ts.
import { Scene, Square } from "../../src/node.ts";

export default class Demo extends Scene {
  async construct() {
    const square = new Square();
    this.add(square);
    for (let i = 0; i < 4; i++) await this.play(square.animate.shift([1, 0, 0]), { runTime: 0.2 });
  }
}
