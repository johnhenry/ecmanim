// A dot moved by an updater; the hold ends when it has crossed x = 1 (4 frames at 8 fps), well before its 5 s limit.
import { Dot } from "../../src/mobject/geometry.ts";

export async function waitUntilScene(scene: any) {
  const dot = new Dot({ point: [-1, 0, 0] });
  dot.addUpdater((m: any, dt: number) => { m.shift([dt * 4, 0, 0]); });
  scene.add(dot);
  await scene.wait(5, { stopCondition: () => dot.getCenter()[0] >= 1 - 1e-9 });
  dot.clearUpdaters();
  await scene.wait(0.5);
}
