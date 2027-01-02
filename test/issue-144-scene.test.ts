// What Manim's Scene has and ours did not: subcaptions, updaters, background, skip() (#144).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Camera, Create, FadeIn, parseSrt, Scene, Square } from "../src/index.ts";
import { SVGRenderer } from "../src/renderer/SVGRenderer.ts";
import { render } from "../src/node.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const canvas = await loadNapiCanvas().then((m) => !!m);
const make = (): { scene: Scene; frames: () => number } => {
  let n = 0;
  const scene = new Scene({ fps: 10, camera: new Camera({ pixelWidth: 64, pixelHeight: 36 }) });
  (scene as any).frameHandler = () => { n++; };
  return { scene, frames: () => n };
};
const times = (scene: Scene): Array<[string, number, number]> => scene.subcaptions.map((c) => [c.text, Math.round(c.startMs), Math.round(c.endMs)]);

test("subcaptions: at the time of the scene, and of a play()", async () => {
  const { scene } = make();
  scene.addSubcaption("first");
  await scene.wait(1);
  scene.addSubcaption("later", { duration: 2, offset: 0.5 });
  await scene.play(new FadeIn(new Square()), { runTime: 1.5, subcaption: "fades" });
  await scene.play(new FadeIn(new Square()), { subcaption: "moved", subcaptionDuration: 3, subcaptionOffset: -0.5 });
  scene.addSubcaption("two\r\n\r\nlines");
  scene.addSubcaption("  ");
  assert.deepEqual(times(scene), [["first", 0, 1000], ["later", 1500, 3500], ["fades", 1000, 2500], ["moved", 2000, 5000], ["two\nlines", 3500, 4500]]);
  for (const bad of [() => scene.addSubcaption("x", { duration: NaN }), () => scene.addSubcaption("x", { offset: Infinity })]) assert.throws(bad, /addSubcaption/);
});

test("an updater of the scene runs in every frame after those of the mobjects, until it is taken out", async () => {
  const { scene } = make(), calls: string[] = [], s = new Square();
  let time = 0;
  s.addUpdater(() => { calls.push("mobject"); });
  const fn = (dt: number): void => { calls.push("scene"); time += dt; };
  scene.add(s);
  assert.equal(scene.addUpdater(fn).hasUpdaters(), true);
  await scene.wait(0.2);
  assert.deepEqual(calls, ["mobject", "scene", "mobject", "scene"]);
  await scene.play(new FadeIn(new Square()), { runTime: 0.5 });
  assert.ok(Math.abs(time - 0.7) < 1e-9, String(time));
  scene.removeUpdater(fn);
  await scene.wait(1);
  assert.ok(Math.abs(time - 0.7) < 1e-9);
});

test("a segment with an updater of the scene is not taken from the cache", async () => {
  const keys = async (fn?: any): Promise<any[]> => {
    const { scene } = make(), seen: any[] = [];
    scene.onSegment = (rec) => { seen.push([rec.hash, !!rec.uncached]); return undefined; };
    if (fn) scene.addUpdater(fn);
    await scene.wait(0.2);
    return seen[0];
  };
  const plain = await keys(), known = (text: string): any => Object.assign(() => {}, { hashExtra: () => text });
  assert.equal(plain[1], false);
  assert.equal((await keys(() => {}))[1], true);
  assert.equal((await keys(known("a")))[1], false);
  assert.notEqual((await keys(known("a")))[0], (await keys(known("b")))[0]);
  assert.notEqual((await keys(known("a")))[0], plain[0]);
});

test("skip(): everything is at its end, nothing is drawn, and the clock has not moved", async () => {
  const { scene, frames } = make(), s = new Square();
  await scene.wait(1);
  const before = frames();
  await scene.skip(async () => {
    await scene.play(new Create(s), s.animate.shift([2, 0, 0]));
    await scene.wait(3);
    await scene.wait(2, { stopCondition: () => false });
    scene.addSound("a.mp3");
    scene.addSubcaption("not there");
    await scene.skip(() => scene.wait(1));
  });
  assert.equal(frames(), before);
  assert.equal(scene.frameCount, 10);
  assert.ok(Math.abs(scene.time - 1) < 1e-9);
  assert.ok(Math.abs(s.getCenter()[0] - 2) < 1e-6 && scene.mobjects.includes(s));
  assert.deepEqual([scene.sounds.length, scene.subcaptions.length], [0, 0]);
  await scene.wait(0.5);
  assert.equal(frames(), before + 5);
  await assert.rejects(scene.skip(() => { throw new Error("stop"); }), /stop/);
  await scene.wait(0.1);
  assert.equal(frames(), before + 6, "draws again after an error");
});

test("getMobjectCopies() gives copies", () => {
  const { scene } = make(), s = new Square();
  scene.add(s);
  const [copy] = scene.getMobjectCopies();
  assert.ok(copy !== s && copy instanceof Square);
});

test("setBackgroundColor(): another cache key, and the SVG has it", async () => {
  const { scene } = make(), keys: string[] = [];
  scene.onSegment = (rec) => { keys.push(rec.hash); return undefined; };
  const svg = new SVGRenderer(scene.camera!, { background: "#000000" });
  await scene.wait(0.2);
  assert.match(svg.renderToString(scene.mobjects), /fill="#000000"/);
  scene.setBackgroundColor("#ff8800");
  await scene.wait(0.2);
  assert.notEqual(keys[0], keys[1]);
  assert.match(svg.renderToString(scene.mobjects), /fill="#ff8800"/);
  new Scene().setBackgroundColor("#ff8800"); // no camera: nothing happens
});

test("a render writes the .srt and draws the new background", { skip: !canvas && "@napi-rs/canvas not available" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-144-"));
  try {
    const construct = async (scene: Scene): Promise<void> => {
      await scene.play(new FadeIn(new Square()), { runTime: 0.5, subcaption: "a square" });
      scene.setBackgroundColor("#ff8800");
      await scene.skip(() => scene.wait(5));
      await scene.wait(0.5);
    };
    for (const disableCaching of [true, false]) {
      const out = await render(construct, { output: join(dir, "a.b.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, disableCaching } as any);
      assert.equal(out.frames, 10);
      const [line] = parseSrt(readFileSync(join(dir, "a.b.srt"), "utf8"));
      assert.deepEqual([line.text, line.startMs, line.endMs], ["a square", 0, 500]);
    }
    await render(construct, { output: join(dir, "still.png"), format: "png", saveLastFrame: true, pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false } as any);
    const { loadImage, createCanvas } = (await loadNapiCanvas())!;
    const ctx = createCanvas(64, 36).getContext("2d");
    ctx.drawImage(await loadImage(join(dir, "still.png")), 0, 0);
    assert.deepEqual([...ctx.getImageData(1, 1, 1, 1).data], [255, 136, 0, 255]);
    await render(async (s: Scene) => { await s.wait(0.2); }, { output: join(dir, "none.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false } as any);
    assert.equal(existsSync(join(dir, "none.srt")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
