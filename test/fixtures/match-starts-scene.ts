import { Circle, ReplacementTransform, RegularPolygon, Square, Star, Transform, VGroup } from "../../src/index.ts";
import type { Scene } from "../../src/scene/Scene.ts";

// Four plays, so that two workers each get some; the last ones go on from what the first left.
export async function matchStartsScene(scene: Scene) {
  const fill = { fillOpacity: 1, strokeWidth: 3 };
  const a = new VGroup(new Square(fill).shift([-2, 0, 0]), new Star(fill).shift([2, 0, 0]));
  const b = new VGroup(new Star(fill).rotate(2).shift([-2, 0, 0]), new RegularPolygon(7, fill).rotate(3).shift([2, 0, 0]));
  scene.add(a);
  await scene.play(new Transform(a, b, { matchStarts: true, runTime: 0.5 }));
  await scene.play(a.animate({ matchStarts: true, runTime: 0.5 }).rotate(1));
  const c = new Circle(fill).rotate(2);
  await scene.play(new ReplacementTransform(a, c, { matchStarts: true, runTime: 0.5 }));
  await scene.play(new Transform(c, new Star(fill), { matchStarts: true, runTime: 0.5 }));
}
