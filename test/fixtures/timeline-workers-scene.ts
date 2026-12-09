// Fixture for test/timeline-range-workers.test.ts: six segments (enough for a
// two-worker parallel render), eased and linear moves, a fade, and a marker.
import { Scene } from "../../src/scene/Scene.ts";
import { Circle, Square } from "../../src/mobject/geometry.ts";
import { FadeIn } from "../../src/animation/Animation.ts";
import { linear } from "../../src/animation/rate_functions.ts";

export async function timelineWorkersScene(s: Scene) {
  const c = new Circle({ color: "#58C4DD" });
  const q = new Square({ color: "#FC6255" });
  s.markers.add("cue:start", 0.25);
  s.add(c);
  await s.play(c.animate.shift([2, 0, 0]), { runTime: 0.5 });
  await s.play(new FadeIn(q), { runTime: 0.5 });
  await s.wait(0.25);
  await s.play(q.animate.shift([-2, 1, 0]), { runTime: 0.5, rateFunc: linear });
  await s.play(c.animate.scale(0.5), { runTime: 0.5 });
  await s.wait(0.25);
}
