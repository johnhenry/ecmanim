// Fixture for test/issue-183-frame-rounding.test.ts: segments that round badly
// at 10 fps, and some too short to reach a frame.
import { Scene } from "../../src/scene/Scene.ts";
import { Dot } from "../../src/mobject/geometry.ts";

export async function unevenScene(s: Scene) {
  const d = new Dot({ radius: 0.5 });
  s.add(d);
  for (let i = 0; i < 6; i++) {
    await s.play(d.animate.shift([0.5, 0, 0]), { runTime: 0.16 });
    await s.wait(0.02);
    await s.wait(0.16);
  }
}
