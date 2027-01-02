// A recording that draws only what changed, and the strip of steps in Studio (#159).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { Circle, Create, FadeOut, Scene, Square, Text, ThreeDScene, Write } from "../src/index.ts";
import "../src/scene/known_classes.ts";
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

test("an edit inside an updater is the change, not the step after it", { skip }, async () => {
  const make = (speed: number, end: number) => async (s: Scene): Promise<void> => {
    const a = new Square();
    s.add(a);
    await s.wait(0.2);
    a.addUpdater(speed === 1 ? (m: any, dt: number) => { m.shift([dt, 0, 0]); } : (m: any, dt: number) => { m.shift([2 * dt, 0, 0]); });
    await s.wait(0.3);
    a.clearUpdaters();
    await s.wait(end);
  };
  const p = player();
  await p.record(make(1, 0.2));
  await p.record(make(2, 0.4));
  assert.equal(p.firstChange, 2);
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

test("without the library's classes every step is drawn each time", { skip }, () => {
  const url = (file: string): string => JSON.stringify(new URL(file, import.meta.url).href);
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", `import { Player } from ${url("../src/player.ts")}; import { Create, Square } from ${url("../src/index.ts")};
    const p = Object.assign(new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 }), { reuse: true }), scene = (s) => s.play(new Create(new Square()), { runTime: 0.3 });
    await p.record(scene); await p.record(scene); console.log(p.stepList()[0].state, p.frames.length);`], { encoding: "utf8" });
  assert.equal(out.trim(), "drawn 3");
});

test("moveCamera() is a step: kept, left out, and gone to when it changes", { skip }, async () => {
  const make = (phi: number): any => class extends ThreeDScene {
    async construct(): Promise<void> {
      const a = new Square();
      await this.play(new Create(a), { runTime: 0.3 });
      this.checkpoint("before the turn");
      await this.moveCamera({ phi }, { runTime: 0.5 });
      await this.play(new FadeOut(a), { runTime: 0.3 });
    }
  };
  const p = player();
  await p.record(make(1));
  assert.deepEqual(p.stepList().map((s) => [s.index, s.kind, s.name, s.seconds, s.startFrame, s.endFrame, s.checkpoints.length]), [
    [0, "play", "Create Square", 0.3, 0, 3, 0], [1, "move", "moveCamera", 0.5, 3, 8, 1], [2, "play", "FadeOut Square", 0.3, 8, 11, 0]]);
  await p.record(make(1));
  assert.deepEqual([states(p), p.firstChange], ["kkk", null]);
  await p.record(make(0.5));
  assert.deepEqual([states(p), p.firstChange], ["kdd", 3]);
  const fresh = new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 });
  await fresh.record(make(0.5));
  assert.deepEqual(pixels(p), pixels(fresh));
  assert.deepEqual([fresh.stepList().map((s) => s.name), fresh.steps().length], [["Create Square", "moveCamera", "FadeOut Square"], 2]);
  p.seek(0); p.nextStep();
  assert.equal(p.currentFrame, 3);
  for (const [stop, frames, want] of [[0, 3, "kll"], [1, 8, "kdl"]] as const) {
    p.stopAfterStep = stop;
    await p.record(make(0.5));
    assert.deepEqual([states(p), p.frames.length], [want, frames]);
  }
});

test("stopAfterStep: the live mobjects are those of the picture", { skip }, async () => {
  const p = player();
  p.stopAfterStep = 0;
  const a = new Square();
  await p.record(async (s: Scene) => {
    await s.play(new Create(a), { runTime: 0.2 });
    await s.play(a.animate.shift([2, 0, 0]), { runTime: 0.2 });
    s.add(new Circle());
  });
  assert.ok(p.liveMobjects!.length === 1 && p.liveMobjects![0] === a);
  assert.ok(Math.abs(a.getCenter()[0]) < 1e-6);
  assert.equal(states(p), "dl");
});

test("code that fails while the last version is being drawn: that one is drawn to its end", { skip }, async () => {
  const p = player();
  await p.record(scene("#00ff00"));
  // Its first run, without drawing, is over, and the second one waits before the last step.
  let runs = 0, go = (): void => {}, waits = (): void => {};
  const gate = new Promise<void>((done) => { go = done; }), waiting = new Promise<void>((done) => { waits = done; });
  const drawing = p.record(async (s: Scene) => {
    await scene("#0000ff")(s);
    if (++runs === 2) { waits(); await gate; }
    await s.wait(0.2);
  });
  await waiting;
  const failing = assert.rejects(p.record(async () => { throw new Error("no"); }), /no/);
  await failing;
  go();
  assert.ok(p.resumed);
  await Promise.all([p.resumed, drawing]);
  const fresh = new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 });
  await fresh.record(scene("#0000ff", true));
  assert.deepEqual(pixels(p), pixels(fresh));
  assert.deepEqual([p.stepList().length, p.firstChange], [4, 5]);
  await p.record(scene("#0000ff", true));
  assert.deepEqual([states(p), p.resumed], ["kkkk", null]);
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

test("Studio: an edit in a class or a function of the scene file is seen; only the last load takes an error away", { timeout: 180_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const root = resolve(import.meta.dirname, ".."), dir = mkdtempSync(join(root, ".tmp-studio-")), file = join(dir, "scene.js");
  let version = 0;
  const save = (body: string): void => writeFileSync(file, `import { Scene, Square, Create, Animation } from "@johnhenry/ecmanim/browser";\n${body.replace("extends Scene {", `extends Scene { static version = ${++version};`)}`);
  const cases: Record<string, (k: number) => string> = {
    "an animation class": (k) => `class Mine extends Animation { interpolateMobject(a) { this.mobject.moveTo([a * ${k}, 0, 0]); } }
      export default class extends Scene { async construct() { await this.play(new Mine(new Square(), { runTime: 0.3 })); } }`,
    "a mobject class": (k) => `class Mine extends Square { update(dt) { this.shift([dt * ${k}, 0, 0]); return this; } }
      export default class extends Scene { async construct() { this.add(new Mine()); await this.wait(0.3); } }`,
    "the scene class": (k) => `export default class extends Scene { async construct() { this.a = new Square(); this.add(this.a); await this.wait(0.3); }
      updateMobjects(dt) { super.updateMobjects(dt); this.a.shift([dt * ${k}, 0, 0]); } }`,
    "a mobject of ./skeletal": (k) => `import { Skeleton } from "@johnhenry/ecmanim/skeletal"; class Mine extends Skeleton { update(dt) { this.shift([dt * ${k}, 0, 0]); return this; } }
      export default class extends Scene { async construct() { this.add(new Mine([{ id: "a", length: 2, angle: 1 }])); await this.wait(0.3); } }`,
    "a function and a constant": (k) => `const K = ${k}; const far = (a) => a * K;
      class Mine extends Animation { interpolateMobject(a) { this.mobject.moveTo([far(a), 0, 0]); } }
      export default class extends Scene { async construct() { await this.play(new Mine(new Square(), { runTime: 0.3 })); } }`,
  };
  save(cases["an animation class"](1));
  const studio = await startStudio({ sceneModule: relative(root, file), root, quality: "low" });
  try {
    const page = await b.browser.newPage();
    await page.goto(studio.url);
    const ready = (): Promise<unknown> => page.waitForFunction((v: number) => { const el: any = document.getElementById("p"); return el._ready && el.player.scene.constructor.version === v; }, version, { timeout: 30_000 });
    const frames = (): Promise<string[]> => page.evaluate(() => {
      const { player } = document.getElementById("p") as any, canvas = Object.assign(document.createElement("canvas"), { width: player.pixelWidth, height: player.pixelHeight }), ctx: any = canvas.getContext("2d");
      return player.frames.map((_: unknown, i: number) => { player.drawFrameTo(ctx, i); return canvas.toDataURL(); });
    });
    await ready();
    for (const [name, make] of Object.entries(cases)) {
      save(make(1)); await ready();
      const before = await frames();
      save(make(3)); await ready();
      const after = await frames();
      assert.notDeepEqual(after, before, `${name}: the edit shows`);
      await page.reload(); await ready();
      assert.deepEqual(after, await frames(), `${name}: as after a reload`);
    }

    // A player with another size draws the same scene again, and keeps what it was told.
    await page.evaluate(() => { const el: any = document.getElementById("p"); el.player.stopAfterStep = 0; el.setAttribute("quality", "medium"); });
    await ready();
    assert.deepEqual(await page.evaluate(() => { const { player } = document.getElementById("p") as any; return [player.reuse, player.stopAfterStep, player.frames.length > 0]; }), [true, 0, true]);

    // A mistake saved while the version before it waits for something: its end does not take the message away.
    save(`export default class extends Scene { async construct() { await new Promise((done) => setTimeout(done, 1500)); await this.play(new Create(new Square()), { runTime: 0.2 }); } }`);
    await new Promise((done) => setTimeout(done, 700));
    writeFileSync(file, "export default class { nothing here");
    const shown = (): Promise<boolean> => page.evaluate(() => !(document.getElementById("error") as any).hidden);
    await page.waitForFunction(() => !(document.getElementById("error") as any).hidden, null, { timeout: 20_000 });
    await ready();
    assert.equal(await shown(), true, "the message is still there");
    save(cases["an animation class"](1)); await ready();
    assert.equal(await shown(), false);
  } finally {
    studio.close();
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
