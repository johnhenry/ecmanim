import { test } from "node:test";
import { Scene, Circle, Square, VGroup, Text } from "../src/index.ts";
import { fadeTransition } from "../src/scene/scene_transitions.ts";
import { exchange } from "../src/animation/hand_over.ts";
import { TransformMatchingShapes } from "../src/index.ts";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
test("x", async () => {
  await loadVectorFont();
  const N = new Map<any, string>(), n = (m: any): string => N.get(m) ?? `${m.constructor.name}(${m.submobjects.map(n)})`;
  const scene = new Scene({ fps: 10 }), old = new Circle(), a = new Square(), b = new Square(); N.set(a, "a").set(b, "b").set(old, "old");
  scene.add(old);
  await fadeTransition(scene, () => { scene.add(a, b); }, { runTime: 0.2 });
  console.log("T", scene.mobjects.map(n).join(" "), a.opacity, a.fillOpacity, a.strokeOpacity);
  const c = new Square(), d = new Circle(), g = new VGroup(d), o = new Scene({ fps: 10 }); N.set(c, "c").set(d, "d");
  o.add(c, g); exchange(o, c, d); console.log("E", o.mobjects.map(n).join(" "), n(g));
  const A = new Text("ab"), B = new Text("ba"), one = new VGroup(A), two = new VGroup(new Square(), A), s = new Scene(); N.set(A, "A").set(B, "B");
  s.add(one, two, A); console.log("M", s.mobjects.map(n).join(" "), n(one), n(two));
  await s.play(new TransformMatchingShapes(A, B, { runTime: 0.1 })); console.log("M", s.mobjects.map(n).join(" "), n(one), n(two));
});
