// #533: time that goes back in a Succession shows at each moment what it showed
// on the way there. All chains of up to three steps, on seven small scenes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Circle, FadeIn, FadeOut, ReplacementTransform, Repeat, Scene, Square, Succession, VGroup } from "../src/index.ts";
import { familyDrawn } from "../src/core/drawn_parts.ts";
import { addAnimated, enterScene, shownFamily } from "../src/animation/hand_over.ts";

type Names = Record<string, any>;
const NAMES = ["a", "b", "t"] as const;
/** What the scene draws, in its order, and where: `a` twice if it is drawn twice. */
const picture = (scene: any, m: Names): string => scene.mobjects.flatMap((top: any) => shownFamily(scene, top)).flatMap((part: any) => {
  const name = Object.keys(m).find((k) => m[k] === part);
  return name && part.points.length ? [`${name} ${part.getCenter().slice(0, 2).map((x: number) => (Math.round(x * 100) + 0) / 100)} ${(part.strokeOpacity ?? 1).toFixed(2)}`] : [];
}).join("|");

const SCENES: Array<[string, (s: any, m: Names) => void]> = [
  ["two", (s, { a, b }) => s.add(a, b)],
  ["one", (s, { a }) => s.add(a)],
  ["a group", (s, m) => s.add(m.g = new VGroup(m.a, m.b))],
  ["a group and one", (s, m) => s.add(m.g = new VGroup(m.a), m.b)],
  ["a group in a group", (s, m) => s.add(new VGroup(m.g = new VGroup(m.a, m.b), m.x = new Square()))],
  ["a shape with a part", (s, { a, b }) => s.add(a.add(b))],
  ["a shape with a part in a group", (s, m) => s.add(m.g = new VGroup(m.a.add(m.b), m.x = new Square()))],
];
const STEPS: Array<[string, (m: Names) => any]> = [
  ...NAMES.flatMap((n): Array<[string, (m: Names) => any]> => [
    [`out ${n}`, (m) => new FadeOut(m[n])],
    [`in ${n}`, (m) => new FadeIn(m[n])],
    [`move ${n}`, (m) => m[n].animate.shift([0, 1, 0])],
  ]),
  ["a to t", (m) => new ReplacementTransform(m.a, m.t)],
  ["b to t", (m) => new ReplacementTransform(m.b, m.t)],
  ["b to a", (m) => new ReplacementTransform(m.b, m.a)],
  ["out g", (m) => new FadeOut(m.g)],
  ["move g", (m) => m.g.animate.shift([0, 1, 0])],
];

test("every chain of up to three steps looks the same on the way back", () => {
  const wrong: string[] = [];
  let count = 0;
  const run = (name: string, build: (s: any, m: Names) => void, chain: typeof STEPS): void => {
    const m: Names = { a: new Square().shift([-4, 0, 0]), b: new Square(), t: new Circle().shift([3, 1, 0]) }, scene: any = new Scene();
    build(scene, m);
    if (!m.g && chain.some(([step]) => step.endsWith(" g"))) return;
    count++;
    const steps = chain.map(([, make]) => make(m)), anim: any = steps.length === 1 ? new Succession([steps[0], new FadeIn(new Square())]) : new Succession(steps);
    const n = Math.max(steps.length, 2), times = Array.from({ length: n }, (_, i) => (i + 0.5) / n), there: string[] = [], structure = m.g?.submobjects.slice();
    addAnimated(scene, [anim]); anim._enterScene(scene); anim.begin(); enterScene(scene, anim); // as play() does
    for (const t of times) { anim.interpolate(t); there.push(picture(scene, m)); }
    for (let i = n - 1; i >= 0; i--) {
      anim.interpolate(times[i]);
      const back = picture(scene, m);
      if (back !== there[i]) { wrong.push(`${name}: ${chain.map(([s]) => s).join(", ")}: at ${i + 1} first ${there[i]}, then ${back}`); return; }
    }
    if (structure && !structure.every((x: any, i: number) => m.g.submobjects[i] === x)) wrong.push(`${name}: ${chain.map(([s]) => s).join(", ")}: the group has other members`);
  };
  for (const [name, build] of SCENES) for (const one of STEPS) {
    run(name, build, [one]);
    for (const two of STEPS) {
      run(name, build, [one, two]);
      for (const three of STEPS) run(name, build, [one, two, three]);
    }
  }
  assert.ok(count > 15000, `${count} chains`);
  const kinds = new Set(wrong.map((w) => w.split(": ").slice(0, 2).join(": ")));
  assert.equal(wrong.length, 0, `${[...kinds].filter((k) => k.split(", ").length < 3).join("\n")}\n${wrong.length} of ${count}\n${wrong.slice(0, 12).join("\n")}`);
});

test("the source of a ReplacementTransform is there on the way back, and after it (#533, #536)", async () => {
  const a = new Square().shift([-4, 0, 0]), b = new Square(), t = new Circle().shift([3, 1, 0]), scene = new Scene({ fps: 10 });
  scene.add(a, b);
  const seen: string[] = [];
  scene.frameHandler = async (mobjects) => { seen.push(mobjects.flatMap((m) => familyDrawn(m)).map((m) => ["a", "b", "t"][[a, b, t].indexOf(m as any)]).join("")); };
  await scene.play(new Repeat(new Succession([
    (a as any).animate.shift([0, 1, 0]), new ReplacementTransform(b, t), (a as any).animate.shift([0, -1, 0]),
  ]), { count: 2, yoyo: true }));
  assert.ok(seen.slice(0, 19).every((x) => x === "ab") && seen.slice(-9).every((x) => x === "ab"), seen.join(" "));
  assert.deepEqual(scene.mobjects, [a, b]);
});
