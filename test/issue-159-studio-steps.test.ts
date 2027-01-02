// A recording that draws only what changed, and the strip of steps in Studio (#159).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Circle, Create, FadeOut, Scene, Square, Text, Write } from "../src/index.ts";
import { Player } from "../src/player.ts";
import { startStudio } from "../src/studio.ts";
import { launchBrowser } from "./_browser_util.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const skip = !(await loadNapiCanvas()) && "@napi-rs/canvas not available";
const player = (): Player => Object.assign(new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 }), { reuse: true });
const states = (p: Player): string => p.stepList().map((s) => s.state[0]).join("");
const pixels = (p: Player): any[] => p.frames.map((f) => f.imageData?.data ?? f.buffer);

/** Three steps; `middle` is the color of the second. */
const scene = (middle: string, more = false) => async (s: Scene): Promise<void> => {
  const a = new Square({ color: "#ff0000" }), b = new Circle({ color: middle });
  await s.play(new Create(a), { runTime: 0.5 });
  s.checkpoint("square");
  await s.play(new Create(b), { runTime: 0.4 });
  await s.play(new FadeOut(a), new FadeOut(b), { runTime: 0.3 });
  if (more) await s.wait(0.2);
};

test("only what changed is drawn again, and the frames are those of a new recording", { skip }, async () => {
  const p = player();
  await p.record(scene("#00ff00"));
  assert.deepEqual([states(p), p.firstChange, p.frames.length], ["ddd", null, 12]);
  const first = [...p.frames];
  await p.record(scene("#00ff00"));
  assert.deepEqual([states(p), p.firstChange], ["kkk", null]);
  assert.ok(p.frames.every((f, i) => f === first[i]));

  await p.record(scene("#0000ff"));
  assert.deepEqual([states(p), p.firstChange, p.currentFrame], ["kdd", 5, 5]);
  assert.ok(p.frames.slice(0, 5).every((f, i) => f === first[i]));
  const fresh = new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 });
  await fresh.record(scene("#0000ff"));
  assert.deepEqual(pixels(p), pixels(fresh));

  await p.record(scene("#0000ff", true));
  assert.deepEqual([states(p), p.firstChange, p.frames.length], ["kkkd", 12, 14]);
  await p.record(scene("#0000ff"));
  assert.deepEqual([states(p), p.firstChange], ["kkk", 11], "a step less: the end");
});

test("the names, lengths and checkpoints of the steps", { skip }, async () => {
  const p = player();
  await p.record(scene("#00ff00", true));
  assert.deepEqual(p.stepList().map((s) => [s.name, s.seconds, s.startFrame, s.endFrame, s.checkpoints]), [
    ["Create Square", 0.5, 0, 5, []], ["Create Circle", 0.4, 5, 9, ["square"]], ["FadeOut Square + 1", 0.3, 9, 12, []], ["wait", 0.2, 12, 14, []],
  ]);
  await p.record(async (s: Scene) => { await s.play(new Write(new Text("A title that is rather long")), { runTime: 0.1 }); });
  assert.equal(p.stepList()[0].name, 'Write "A title that is rat\u2026"');
  p.reuse = false;
  await p.record(scene("#00ff00"));
  assert.equal(p.stepList()[1].name, "Create Circle");
  assert.deepEqual([p.currentFrame, states(p)], [0, "ddd"]);
});

test("stopAfterStep: what comes after it is not drawn until it is taken away", { skip }, async () => {
  const p = player();
  p.stopAfterStep = 1;
  await p.record(scene("#00ff00"));
  assert.deepEqual([states(p), p.frames.length], ["ddl", 9]);
  p.stopAfterStep = null;
  await p.record(scene("#00ff00"));
  assert.deepEqual([states(p), p.frames.length], ["kkd", 12]);
});

test("code that fails leaves the last pictures", { skip }, async () => {
  const p = player();
  await p.record(scene("#00ff00"));
  const { frames, scene: good } = p;
  await assert.rejects(p.record(async (s: Scene) => { await s.wait(1); throw new Error("no"); }), /no/);
  assert.ok(p.frames === frames && p.scene === good);
  assert.equal(states(p), "ddd");
  await p.record(scene("#0000ff"));
  assert.equal(states(p), "kdd");
});

test("a step with an updater is drawn each time, and counts as the change only when nothing else is different", { skip }, async () => {
  const make = (end: number) => async (s: Scene): Promise<void> => {
    const a = new Square();
    s.add(a);
    await s.wait(0.2);
    const fn = (m: any, dt: number): void => { m.shift([dt, 0, 0]); };
    a.addUpdater(fn);
    await s.wait(0.3);
    a.removeUpdater(fn);
    await s.wait(end);
  };
  const p = player();
  await p.record(make(0.2));
  await p.record(make(0.2));
  assert.deepEqual([states(p).slice(0, 2), p.firstChange], ["kd", 2]);
  await p.record(make(0.4));
  assert.equal(p.firstChange, 5);
});

test("two recordings at once: the later one counts", { skip }, async () => {
  const p = player();
  await p.record(scene("#00ff00"));
  await Promise.all([p.record(scene("#0000ff")), p.record(scene("#ffffff", true))]);
  assert.deepEqual([p.frames.length, p.stepList().length], [14, 4]);
  const fresh = new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 });
  await fresh.record(scene("#ffffff", true));
  assert.deepEqual(pixels(p), pixels(fresh));
});

test("Studio in a browser: save, go to the change, stop, error", { timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const root = resolve(import.meta.dirname, ".."), dir = mkdtempSync(join(root, ".tmp-studio-"));
  const file = join(dir, "scene.js");
  const save = (color: string, tail = ""): void => writeFileSync(file, `import { Scene, Square, Circle, Create, FadeOut } from "@johnhenry/ecmanim/browser";
export default class S extends Scene {
  async construct() {
    const a = new Square(), b = new Circle({ color: "${color}" });
    await this.play(new Create(a), { runTime: 0.4 });
    this.checkpoint("the square");
    await this.play(new Create(b), { runTime: 0.4 });
    await this.play(new FadeOut(a), { runTime: 0.4 });
    ${tail}
  }
}
`);
  save("#00ff00");
  const studio = await startStudio({ sceneModule: relative(root, file), root, quality: "low" });
  try {
    const page = await b.browser.newPage({ viewport: { width: 900, height: 800 } });
    await page.goto(studio.url);
    const strip = (want: string): Promise<unknown> => page.waitForFunction((w: string) => [...document.querySelectorAll<any>(".ecm-steps button")].map((x) => x.dataset.state[0]).join("") === w, want, { timeout: 20_000 });
    const frame = (): Promise<number> => page.evaluate(() => (document.getElementById("p") as any).player.currentFrame);
    await strip("ddd");
    assert.deepEqual(await page.$$eval(".ecm-steps button", (all: any[]) => all.map((x) => x.textContent)), ["Create Square0.4 s, drawn", "\u2691 the squareCreate Circle0.4 s, drawn", "FadeOut Square0.4 s, drawn"]);
    const fps = await page.evaluate(() => (document.getElementById("p") as any).player.fps), step = Math.round(fps * 0.4);

    save("#0000ff");
    await strip("kdd");
    assert.ok(await frame() >= step, "it goes to the change, and plays");

    await page.click(".ecm-steps button:nth-child(2)");
    assert.equal(await frame(), step);
    assert.equal(await page.getAttribute(".ecm-steps button:nth-child(2)", "aria-current"), "step");
    await page.keyboard.press("ArrowRight");
    assert.equal(await frame(), step * 2);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await frame(), step);

    await page.check(".ecm-steps-bar input");
    await strip("kkl");
    assert.equal(await frame(), step, "it stays where it was");
    await page.click(".ecm-steps button:nth-child(3)"); // draws it
    await strip("kkd");
    await page.uncheck(".ecm-steps-bar input");
    await strip("kkk");

    save("#0000ff", "nothing.here();");
    await page.waitForFunction(() => !(document.getElementById("error") as any).hidden, null, { timeout: 20_000 });
    assert.equal(await page.textContent("#error"), "nothing is not defined (scene.js, line 9)");
    await strip("kkk");
    if (process.env.STUDIO_PICTURE) await page.screenshot({ path: process.env.STUDIO_PICTURE });
    save("#ffffff");
    await strip("kdd");
    assert.equal(await page.isHidden("#error"), true);
  } finally {
    studio.close();
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
