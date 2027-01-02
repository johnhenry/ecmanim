// What Manim's Scene has and ours did not: subcaptions, updaters, background, skip() (#144).
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Camera, Color, Create, Cube, FadeIn, parseSrt, Rectangle, Scene, Square, Text, ThreeDScene, ValueTracker, VGroup } from "../src/index.ts";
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

test("skip(): a wait with a stop condition ends where it ends without skip()", async () => {
  const run = async (skipped: boolean, hold: (scene: Scene, met: () => boolean) => Promise<unknown>): Promise<number[]> => {
    const { scene, frames } = make(), t = new ValueTracker(0);
    let looks = 0;
    t.addUpdater((m: any, dt: number) => { m.setValue(m.getValue() + dt); });
    scene.add(t);
    const go = () => hold(scene, () => { looks++; return t.getValue() > 2.95; });
    await (skipped ? scene.skip(go) : go());
    if (skipped) assert.deepEqual([frames(), scene.frameCount, scene.time], [0, 0, 0]);
    return [Math.round(t.getValue() * 1e6) / 1e6, looks];
  };
  for (const hold of [
    (s: Scene, met: () => boolean) => s.waitUntil(met, 60),
    (s: Scene, met: () => boolean) => s.wait(60, { stopCondition: met }),
    (s: Scene, met: () => boolean) => s.wait({ duration: 60, stopCondition: met }),
    (s: Scene, met: () => boolean) => s.waitUntil(met, 0.5),
  ]) assert.deepEqual(await run(true, hold), await run(false, hold));
  assert.deepEqual(await run(true, (s, met) => s.waitUntil(met, 60)), [3, 30]);
  // A backend that skips every segment (a range, a cached segment) changes nothing about it.
  assert.deepEqual(await run(true, (s, met) => { s.onSegment = () => ({ skip: true }); return s.waitUntil(met, 60); }), [3, 30]);
});

test("subcaptionOffset is looked at before the animation plays", async () => {
  const { scene, frames } = make();
  await assert.rejects(scene.play(new FadeIn(new Square()), { subcaption: "x", subcaptionOffset: NaN }), /play\(\): subcaptionOffset must be a number, got NaN/);
  assert.equal(frames(), 0);
});

test("setBackgroundColor() takes what other colors take, and no text that is none", () => {
  const { scene } = make(), now = (color: any): string => { scene.setBackgroundColor(color); return scene.camera!.background; };
  assert.deepEqual([now(Color.parse("#ff8800")), now("navy"), now("RED"), now("#abc"), now(" #abc "), now(" navy "), now("rgb(100% 0% 0% / 50%)"), now("#11223380"), now("rgb(255, 0, 0)"), now([0, 1, 0]), now("transparent")],
    ["#ff8800", "#000080", Color.parse("RED").toHex(), "#aabbcc", "#aabbcc", "#000080", "#ff000080", "#11223380", "#ff0000", "#00ff00", "transparent"]);
  for (const bad of ["navvy", "", "#12345", "#gg0000", "rgb(1, 2)", "rgb(a, b, c)", "hsl()", undefined, null, 3]) assert.throws(() => now(bad), /is not a color/, String(bad));
  assert.equal(scene.camera!.background, "transparent");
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
    // In the order of time, without an entry that has no length, and in the time of the video when only a part is drawn.
    const spoken = async (scene: Scene): Promise<void> => {
      scene.addSubcaption("late", { offset: 1.5, duration: 0.5 });
      scene.addSubcaption("empty", { duration: 0 });
      await scene.wait(1);
      scene.addSubcaption("middle");
      await scene.wait(1);
      await scene.wait(1);
      scene.addSubcaption("after the end", { offset: 1 });
    };
    const lines = async (range: object): Promise<any[]> => {
      await render(spoken, { output: join(dir, "range.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, ...range } as any);
      return parseSrt(readFileSync(join(dir, "range.srt"), "utf8")).map((c) => [c.text, c.startMs, c.endMs]);
    };
    assert.deepEqual(await lines({}), [["middle", 1000, 2000], ["late", 1500, 2000], ["after the end", 4000, 5000]]);
    assert.deepEqual(await lines({ fromAnimationNumber: 1 }), [["middle", 0, 1000], ["late", 500, 1000], ["after the end", 3000, 4000]]);
    assert.deepEqual(await lines({ fromAnimationNumber: 1, uptoAnimationNumber: 1 }), [["middle", 0, 1000], ["late", 500, 1000]]);
    rmSync(join(dir, "range.srt"));
    await render(spoken, { output: join(dir, "range.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false, fromAnimationNumber: 50 } as any);
    assert.equal(existsSync(join(dir, "range.srt")), false, "a range after the end has no lines");
    class Deep extends ThreeDScene { async construct(): Promise<void> { await this.wait(0.1); this.setBackgroundColor("#ff8800"); await this.wait(0.1); } }
    await render(Deep, { output: join(dir, "deep.svg"), format: "svg", background: "#102030", pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false } as any);
    assert.deepEqual([0, 1].map((n) => /<rect[^>]*fill="([^"]*)"/.exec(readFileSync(join(dir, "deep_svg", `frame_00000${n}.svg`), "utf8"))![1]), ["#102030", "#ff8800"]);
    // ... and it is drawn from where its camera is, not from above.
    const seen = async (phi: number): Promise<string> => {
      class Turned extends ThreeDScene { async construct(): Promise<void> { this.setCameraOrientation({ phi }); this.add(new Square()); await this.wait(0.1); } }
      await render(Turned, { output: join(dir, "turned.svg"), format: "svg", saveLastFrame: true, pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false } as any);
      return readFileSync(join(dir, "turned.svg"), "utf8");
    };
    assert.notEqual(await seen(0), await seen(1));
    await render(async (s: Scene) => { await s.wait(0.2); }, { output: join(dir, "none.mp4"), pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false } as any);
    assert.equal(existsSync(join(dir, "none.srt")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a 3D scene as SVG: what is fixed is where the canvas has it, upright and on top", { skip: !canvas && "@napi-rs/canvas not available" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-144-fixed-"));
  try {
    const [W, H] = [480, 270], paint = (color: string) => ({ fillColor: color, fillOpacity: 1, strokeWidth: 0 });
    class Fixed extends ThreeDScene {
      async construct(): Promise<void> {
        this.setCameraOrientation({ phi: 1.1, theta: 0.6 });
        const label = new VGroup(new Rectangle({ width: 1.6, height: 0.5, ...paint("#ffff00") }), new Rectangle({ width: 0.4, height: 0.2, ...paint("#00ffff") }).shift([0.9, 0.5, 0])).shift([2, 2, 1]);
        const title = new Text("A title", { fontSize: 0.7, color: "#ff00ff" }).moveTo([-4, 3, 0]), square = new Square({ sideLength: 1, ...paint("#ff0000") });
        this.addFixedInFrameMobjects(title, square, new Rectangle({ width: 2, height: 0.5, ...paint("#00ff00") }).moveTo([5, 3, 0]));
        this.addFixedOrientationMobjects(label);
        this.add(new Cube({ sideLength: 2, fillColor: "#3366aa", fillOpacity: 1 }));
        await this.wait(0.1);
      }
    }
    const { loadImage, createCanvas } = (await loadNapiCanvas())!;
    // By color: how many pixels have it, and the edges of them.
    const look = async (format: string): Promise<Record<string, number[]>> => {
      const file = join(dir, `fixed.${format}`);
      await render(Fixed, { output: file, format, saveLastFrame: true, pixelWidth: W, pixelHeight: H, fps: 10, verbose: false } as any);
      const ctx = createCanvas(W, H).getContext("2d"), found: Record<string, number[]> = {};
      ctx.drawImage(await loadImage(file), 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < data.length; i += 4) {
        const key = [0, 1, 2].map((c) => (data[i + c] > 200 ? "1" : data[i + c] < 55 ? "0" : "-")).join("");
        if (key.includes("-") || key === "000") continue;
        const x = (i / 4) % W, y = Math.floor(i / 4 / W), f = found[key] ?? [0, W, H, 0, 0];
        found[key] = [f[0] + 1, Math.min(f[1], x), Math.min(f[2], y), Math.max(f[3], x), Math.max(f[4], y)];
      }
      return found;
    };
    const [png, svg] = [await look("png"), await look("svg")];
    if (process.env.PICTURES) for (const format of ["png", "svg"]) copyFileSync(join(dir, `fixed.${format}`), join(process.env.PICTURES, `fixed.${format}`));
    for (const [name, key] of [["red square in front of the cube", "100"], ["green bar", "010"], ["yellow label", "110"], ["cyan part of the label", "011"], ["title", "101"]]) {
      const [a, b] = [png[key], svg[key]];
      assert.ok(a && b, `${name} is there`);
      for (let k = 1; k < 5; k++) assert.ok(Math.abs(a[k] - b[k]) <= (name === "title" ? 4 : 1), `${name}: ${b} in the SVG, ${a} on the canvas`);
      if (name !== "title") assert.ok(Math.abs(a[0] - b[0]) < 0.06 * a[0] + 40, `${name}: ${b[0]} pixels, ${a[0]} on the canvas`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
