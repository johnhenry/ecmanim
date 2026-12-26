// Scenes for test/issue-335-workers-options.test.ts, which sets WORKERS_TEST_DIR.
import { Cube, Scene, Square, ThreeDScene, registerTTSProvider, voiceover } from "../../src/node.ts";

const dir = process.env.WORKERS_TEST_DIR!;

// Here, so that the workers have it as well.
registerTTSProvider({ name: "test-tone", available: async () => true, synthesize: async () => ({ file: `${dir}/voice.wav`, durationSeconds: 1 }) } as any);

async function moves(scene: Scene, mob: any, count: number): Promise<void> {
  for (let i = 0; i < count; i++) await scene.play(mob.animate.shift([0.4, 0, 0]), { runTime: 0.4 } as any);
}

export class Sounds extends Scene {
  async construct() {
    const s = new Square();
    this.add(s);
    this.nextSection("first");
    await moves(this, s, 2);
    this.addSound(`${dir}/tone.wav`, { gain: -6 } as any);
    this.nextSection("second");
    await voiceover(this, "One two three.", () => moves(this, s, 2), { provider: "test-tone", cacheDir: dir } as any);
  }
}

export class Solid extends ThreeDScene {
  async construct() {
    this.setCameraOrientation({ phi: 1.1, theta: 0.7 });
    const c = new Cube();
    this.add(c);
    await moves(this, c, 4);
  }
}

export class Sized extends Scene {
  static calculateMetadata() { return { fps: 10, width: 200, height: 100 }; }
  async construct() {
    const s = new Square({ fillOpacity: 0.5 } as any);
    this.add(s);
    await moves(this, s, 4);
  }
}
