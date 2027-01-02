// A 3D scene with a problem that the picture shows (a label over the edge) and a flat text.
import { Dot, Scene, Sphere, Text, ThreeDScene } from "../../../src/node.ts";

export class Depth extends ThreeDScene {
  async construct() {
    this.setCameraOrientation({ phi: 1.1, theta: -0.8 });
    this.add(new Sphere({ radius: 1 }), new Text("over the edge", { fontSize: 0.6, name: "label" } as any).shift([5.5, 5.5, 0]));
    await this.wait(0.2);
    const title = new Text("a title", { fontSize: 0.5 }).shift([0, 3, 0]);
    this.addFixedInFrameMobjects(title);
    await this.wait(0.2);
  }
}

export class Flat extends Scene {
  async construct() { this.add(new Dot()); await this.wait(0.2); }
}

/** Its text is too small all the time, and the camera moves twice between two waits. */
export class Moves extends ThreeDScene {
  async construct() {
    this.add(new Sphere({ radius: 1 }));
    this.addFixedInFrameMobjects(new Text("tiny", { fontSize: 0.1, name: "tiny" } as any).shift([0, 3, 0]));
    await this.wait(0.6);
    await this.moveCamera({ phi: 1 }, { runTime: 0.5 });
    await this.moveCamera({ theta: 0.5 }, { runTime: 0.5 });
    await this.wait(0.2);
  }
}

export class OnlyMove extends ThreeDScene {
  async construct() {
    this.add(new Sphere({ radius: 1 }));
    await this.moveCamera({ phi: 1 }, { runTime: 0.5 });
  }
}
