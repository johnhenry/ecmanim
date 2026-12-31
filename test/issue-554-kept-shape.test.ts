// A shape that lost a part and is used in one scene after another does not keep what else was in those scenes (#554).
// Not measured in bytes: a WeakRef says which mobjects are still there after a garbage collection that was asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { FadeOut, Restore, Scene, Square, Transform } from "../src/index.ts";

setFlagsFromString("--expose-gc");
const gc: () => void = runInNewContext("gc");
const turn = () => new Promise((r) => setImmediate(r)); // a WeakRef holds what it gave until the end of the turn
const box = (sideLength = 1): any => new Square({ sideLength, fillOpacity: 1, strokeWidth: 0 });

const SCENES = 20;
/** Uses one box in many scenes, each with a dot of its own. Returns how many of the scenes and of the dots are left. */
async function left(use: (scene: any, shape: any) => unknown): Promise<{ scenes: number; dots: number; shape: any }> {
  const shape = box(2).add(box()), scenes: WeakRef<any>[] = [], dots: WeakRef<any>[] = [];
  // In a function of its own, so that no variable of this one holds the last scene.
  const one = async (): Promise<void> => {
    const scene: any = new Scene({ fps: 2 }), dot = box();
    scenes.push(new WeakRef(scene));
    dots.push(new WeakRef(dot));
    scene.add(shape, dot);
    await use(scene, shape);
  };
  for (let i = 0; i < SCENES; i++) await one();
  for (let i = 0; i < 5; i++) { await turn(); gc(); }
  const alive = (refs: WeakRef<any>[]): number => refs.filter((ref) => ref.deref()).length;
  return { scenes: alive(scenes), dots: alive(dots), shape };
}

const uses: Array<[string, (scene: any, shape: any) => unknown]> = [
  ["remove()", (scene, shape) => scene.remove(shape.submobjects[0])],
  ["FadeOut", (scene, shape) => scene.play(new FadeOut(shape.submobjects[0]))],
  ["a saved state", async (scene, shape) => { scene.remove(shape.submobjects[0]); shape.saveState(); scene.add(shape.submobjects[0]); await scene.play(new Restore(shape)); shape.restore(); }],
  ["Transform into a copy", async (scene, shape) => { scene.remove(shape.submobjects[0]); await scene.play(new Transform(shape, shape.copy())); }],
];
for (const [name, use] of uses) {
  test(`a shape that lost a part does not keep the mobjects of its old scenes: ${name}`, async () => {
    const { scenes, dots, shape } = await left(use);
    assert.ok(shape);
    // The last one can still be on the stack.
    assert.ok(scenes <= 1 && dots <= 1, `${scenes} scenes and ${dots} dots of ${SCENES} are left`);
  });
}

test("a part stays out in a scene whose list was replaced from outside, and is seen after a restore()", () => {
  const scene: any = new Scene(), label = box(), shape = box(2).add(label);
  scene.add(shape, box());
  scene.remove(label);
  scene.mobjects = [shape];
  shape.saveState();
  const drawn = () => scene.getMobjectFamilyMembers().filter((m: any) => m.points.length).length;
  assert.equal(drawn(), 1);
  shape.restore();
  assert.equal(drawn(), 1);
});
