// Changing a picture by hand in Studio (#158): the steps, their undo, the code that does the same, and the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import * as E from "../src/index.ts";
import { Circle, FadeOut, Scene, Square, ThreeDCamera, VGroup } from "../src/index.ts";
import { Player } from "../src/player.ts";
import { Camera } from "../src/renderer/CanvasRenderer.ts";
import { cameraAsCode, createCorrectionSession, createEditHistory, createEditor, startStudio } from "../src/studio.ts";
import { launchBrowser } from "./_browser_util.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const skip = !(await loadNapiCanvas()) && "@napi-rs/canvas not available";
// 50 pixels for each unit, the origin at (400, 225).
const camera = (): Camera => new Camera({ pixelWidth: 800, pixelHeight: 450, frameWidth: 16, frameHeight: 9 });
const px = (x: number, y: number): [number, number] => [400 + 50 * x, 225 - 50 * y];
const near = (a: number[], b: number[], what = "", tol = 1e-6): void => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol), `${what}: ${a} is not ${b}`);

const fresh = (): any[] => [new Square({ sideLength: 2 }).moveTo([-4, 0, 0]), new Circle({ radius: 1, name: "sun" }), new Square({ sideLength: 2, name: "box" }).moveTo([4, 0, 0])];
function make(mobjects = fresh(), cam: any = camera()): any {
  const editor = createEditor({ mobjects, camera: cam });
  return { editor, mobjects, pick: (...which: number[]) => editor.selection.select(which.map((i) => mobjects[i])) };
}
/** What can be seen of the mobjects. */
const state = (mobjects: any[]): string => JSON.stringify(mobjects.map((m) => m.getFamily().map((f: any) => [f.points.map((p: number[]) => p.map((v) => Math.round(v * 1e3) / 1e3 || 0)), f.strokeColor?.toHex?.(), f.strokeWidth])));
/** Run the code in a scene that has the same mobjects, and give what is in it then. */
function run(code: string, mobjects = fresh()): any[] {
  const scene = new Scene({ camera: camera() });
  scene.add(...mobjects);
  new Function("E", "mob0", "sun", "box", `const { VGroup, Group, DEGREES } = E;\n${code}`).call(scene, E, ...mobjects);
  return scene.mobjects;
}

test("move, resize, color: each is one step, and undo and redo are exact", () => {
  const { editor, mobjects, pick } = make();
  const states = [state(mobjects)];
  pick(1);
  editor.nudge([1, 0, 0]);
  near(mobjects[1].getCenter(), [0.05, 0, 0]); states.push(state(mobjects));
  editor.nudge([0, 1, 0], true);
  near(mobjects[1].getCenter(), [0.05, 0.5, 0]); states.push(state(mobjects));
  pick(0, 2);
  editor.scaleBy(0.5);
  near(mobjects[0].getCenter(), [-2, 0, 0]); near(mobjects[2].getCenter(), [2, 0, 0]); states.push(state(mobjects));
  editor.setColor("#ff0000"); states.push(state(mobjects));
  assert.equal(new Set(states).size, 5);
  for (let i = 3; i >= 0; i--) { assert.ok(editor.undo()); assert.equal(state(mobjects), states[i], `undo to ${i}`); }
  assert.equal(editor.undo(), false);
  assert.equal(editor.code(), "");
  for (let i = 1; i < 5; i++) { assert.ok(editor.redo()); assert.equal(state(mobjects), states[i], `redo to ${i}`); }
  assert.equal(editor.redo(), false);
  editor.undo();
  editor.nudge([1, 0, 0]);
  assert.equal(editor.history.canRedo, false, "a new step ends what could be redone");
  assert.throws(() => editor.scaleBy(0), /above 0/);
});

test("a drag is one step: it can keep to a line, resize from a corner, and be given up", () => {
  const { editor, mobjects, pick } = make();
  const before = state(mobjects);
  pick(1);
  editor.grab(...px(0.5, 0.5));
  for (const t of [0.2, 0.7, 1]) editor.dragTo(...px(0.5 + 2 * t, 0.5 + t));
  near(mobjects[1].getCenter(), [2, 1, 0]);
  editor.dragTo(...px(2.5, 1.5), { axis: "x" });
  near(mobjects[1].getCenter(), [2, 0, 0]);
  editor.drop();
  assert.deepEqual(editor.history.labels, ["move"]);
  near(mobjects[1].getCenter(), [2, 0, 0]);
  editor.undo();
  assert.equal(state(mobjects), before);

  pick(2); // from (3, -1) to (5, 1)
  editor.grab(...px(5, 1), "resize");
  editor.dragTo(...px(6, 2));
  near([...mobjects[2].getCenter(), mobjects[2].getWidth()], [4.5, 0.5, 0, 3], "the lower left corner stays");
  editor.dragTo(...px(-9, -9));
  assert.ok(mobjects[2].getWidth() > 0 && mobjects[2].getWidth() < 0.1, "never turned over");
  editor.drop({ cancel: true });
  assert.equal(state(mobjects), before);
  editor.grab(...px(5, 1), "resize", "center");
  editor.dragTo(...px(6, 2));
  editor.drop();
  near([...mobjects[2].getCenter(), mobjects[2].getWidth()], [4, 0, 0, 4], "the center stays");
  editor.grab(...px(4, 0));
  editor.drop();
  assert.deepEqual(editor.history.labels, ["scale"], "a click is no step");
  near([editor.handles()[2].x, editor.handles()[2].y], px(6, -2));
});

test("with a 3D camera a drag follows the pointer", () => {
  const cam = new ThreeDCamera({ pixelWidth: 800, pixelHeight: 450, phi: 1, theta: -1 }), { editor, mobjects, pick } = make(fresh(), cam);
  pick(1);
  const [x, y] = cam.toPixel([0, 0, 0]);
  editor.grab(x, y);
  editor.dragTo(x + 90, y - 40);
  editor.drop();
  near(cam.toPixel(mobjects[1].getCenter()), [x + 90, y - 40], "pixel", 0.5);
});

test("delete, copy and paste, group and ungroup change the list of the scene, and undo puts it back", () => {
  const { editor, mobjects, pick } = make();
  const [left, sun, box] = mobjects;
  pick(1);
  editor.remove();
  assert.deepEqual(mobjects, [left, box]);
  assert.equal(editor.selection.selected.length, 0);
  editor.undo();
  assert.deepEqual(mobjects, [left, sun, box]);
  assert.deepEqual(editor.selection.selected, [sun]);

  editor.copy();
  editor.paste();
  editor.paste();
  assert.equal(mobjects.length, 5);
  near(mobjects[4].getCenter(), [1, -1, 0]);
  assert.deepEqual(editor.selection.selected, [mobjects[4]]);
  editor.undo(); editor.undo();
  assert.deepEqual(mobjects, [left, sun, box]);

  editor.selection.select([box, left]);
  editor.group();
  assert.equal(mobjects.length, 2);
  const group = mobjects[1];
  assert.ok(group instanceof VGroup);
  assert.deepEqual(group.submobjects, [left, box], "in the order they are drawn in");
  editor.moveBy([0, 1, 0]);
  editor.ungroup();
  assert.deepEqual(mobjects, [sun, left, box]);
  near(left.getCenter(), [-4, 1, 0]);
  while (editor.undo());
  assert.deepEqual(mobjects, [left, sun, box]);
  near(left.getCenter(), [-4, 0, 0]);
});

test("the code does the same in a scene", () => {
  const { editor, mobjects, pick } = make();
  pick(1);
  editor.nudge([1, 0, 0]); editor.nudge([1, 0, 0]); editor.nudge([0, 1, 0], true);
  editor.setColor("#ff0000"); editor.setColor("#00ff00");
  assert.match(editor.code(), /^sun\.shift\(\[0\.1, 0\.5, 0\]\);\nsun\.setColor\("#00ff00"\);\n$/i);
  editor.copy(); editor.paste();
  pick(0, 2);
  editor.scaleBy(0.5);
  editor.group();
  editor.moveBy([0, 2, 0]);
  editor.ungroup();
  editor.selection.select(mobjects.at(-1));
  editor.grab(...px(...(mobjects.at(-1).getCorner([1, 1, 0]).slice(0, 2) as [number, number])), "resize");
  editor.dragTo(...px(5, 5));
  editor.drop();
  editor.selection.select(mobjects[1]);
  editor.remove();
  const code = editor.code();
  assert.match(code, /^\/\/ mob0: Square, mobjects\[0\]\n/);
  assert.match(code, /const sunCopy = sun\.copy\(\)\.shift\(\[0\.5, -0\.5, 0\]\);\nthis\.add\(sunCopy\);/);
  assert.match(code, /const group1 = new VGroup\(mob0, box\);/);
  assert.equal(state(run(code)).length, state(mobjects).length);
  const a = run(code), b = mobjects;
  assert.deepEqual(a.map((m) => m.constructor.name), b.map((m: any) => m.constructor.name));
  a.forEach((m, i) => { near(m.getCenter(), b[i].getCenter(), `center ${i}`, 1e-3); near([m.getWidth()], [b[i].getWidth()], `width ${i}`, 1e-3); });
});

test("names: two of the same name, and one that is a word of the language, are not used", () => {
  const mobjects = [new Square({ name: "a" }), new Square({ name: "a" }), new Square({ name: "new" }), new Square({ name: "mob0" })];
  const { editor } = make(mobjects);
  editor.selection.select(mobjects);
  editor.moveBy([1, 0, 0]);
  assert.deepEqual(editor.code().split("\n").filter((l: string) => l && !l.startsWith("//")).map((l: string) => l.split(".")[0]), ["mob02", "mob1", "mob2", "mob0"]);
});

test("the correction panel and the editor undo in one order", () => {
  const history = createEditHistory(), mobjects = fresh(), editor = createEditor({ mobjects, camera: camera(), history });
  const session = createCorrectionSession({ mobjects: () => mobjects, camera: camera(), history });
  assert.equal(session.canUndo, false);
  assert.equal((session.undo() as any).reason, "nothing-to-undo");
  editor.selection.select(mobjects[1]);
  editor.moveBy([1, 0, 0]);
  assert.equal(session.canUndo, true);
  assert.equal(session.undo().ok, true);
  near(mobjects[1].getCenter(), [0, 0, 0]);
  assert.equal(session.redo().ok, true);
  near(mobjects[1].getCenter(), [1, 0, 0]);
});

test("the code for the view", () => {
  const cam = camera();
  cam.frameCenter = [1, 2, 0]; cam.zoom = 2;
  assert.equal(cameraAsCode(cam), "this.camera.frameCenter = [1, 2, 0];\nthis.camera.zoom = 2;\n");
  const deep = new ThreeDCamera({ phi: Math.PI / 3, theta: -Math.PI / 4, zoom: 1.5 });
  assert.equal(cameraAsCode(deep), "this.setCameraOrientation({ phi: 60 * DEGREES, theta: -45 * DEGREES, zoom: 1.5 });\n");
  deep.gamma = 0.1; deep.frameCenter = [0, 0, 1];
  assert.match(cameraAsCode(deep), /gamma: 5\.73 \* DEGREES, zoom: 1\.5, frameCenter: \[0, 0, 1\]/);
});

test("a recording that stops after a step keeps the scene of that step", { skip }, async () => {
  const p = Object.assign(new Player({ pixelWidth: 64, pixelHeight: 36, fps: 10 }), { reuse: true, stopAfterStep: 0 });
  const a = (): Square => new Square({ name: "a" });
  await p.record(async (s: Scene) => {
    const m = a();
    s.add(m);
    await s.wait(0.2);
    await s.play((m as any).animate.shift([3, 0, 0]), { runTime: 0.2 });
    await s.play(new FadeOut(m), { runTime: 0.2 });
  });
  near(p.liveMobjects![0].getCenter(), [0, 0, 0]);
});

test("Studio in a browser: edit an earlier step with the pointer and the keys", { timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const root = resolve(import.meta.dirname, ".."), dir = mkdtempSync(join(root, ".tmp-studio-")), file = join(dir, "scene.js");
  writeFileSync(file, `import { Scene, Square, Circle } from "@johnhenry/ecmanim/browser";
export default class S extends Scene {
  async construct() {
    const a = new Square({ name: "a", fillOpacity: 1 }).shift([-3, 0, 0]), b = new Circle({ name: "b", fillOpacity: 1 }).shift([3, 0, 0]);
    this.add(a, b);
    await this.wait(0.2);
    await this.play(a.animate.shift([0, 3, 0]), { runTime: 0.2 });
  }
}
`);
  const studio = await startStudio({ sceneModule: relative(root, file), root, quality: "low", interactive: true });
  try {
    const page = await b.browser.newPage({ viewport: { width: 900, height: 900 } });
    await page.goto(studio.url);
    await page.waitForFunction(() => document.querySelectorAll(".ecm-steps button").length === 2, null, { timeout: 20_000 });
    /** Where a point of the scene is on the page. */
    const at = (x: number, y: number): Promise<[number, number]> => page.evaluate(([x, y]: number[]) => {
      const { player } = document.getElementById("p") as any, r = player.canvas.getBoundingClientRect(), [px, py] = player.camera.toPixel([x, y, 0]);
      return [r.left + (px * r.width) / player.canvas.width, r.top + (py * r.height) / player.canvas.height];
    }, [x, y]);
    const click = async (x: number, y: number, modifiers: string[] = []): Promise<void> => {
      for (const m of modifiers) await page.keyboard.down(m);
      await page.mouse.click(...await at(x, y));
      for (const m of modifiers) await page.keyboard.up(m);
    };
    const drag = async (from: [number, number], to: [number, number]): Promise<void> => {
      await page.mouse.move(...await at(...from)); await page.mouse.down();
      await page.mouse.move(...await at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2)); await page.mouse.move(...await at(...to)); await page.mouse.up();
    };
    const code = (): Promise<string> => page.textContent(".ecm-edit-code"), info = (): Promise<string> => page.textContent(".ecm-edit-info");

    await page.click(".ecm-steps button:nth-child(1)");
    await page.click(".ecm-edit > button");
    await page.waitForFunction(() => document.querySelector(".ecm-edit > button")!.getAttribute("aria-pressed") === "true");
    assert.deepEqual(await page.$$eval(".ecm-steps button", (all: any[]) => all.map((x) => x.dataset.state)), ["kept", "left out"]);
    await click(-3, 0);
    assert.match(await info(), /^a: center \[-3, 0, 0\], width 2/, "the scene as it is at the end of that step");
    await drag([-3, 0], [-1, 1]);
    assert.match(await code(), /^a\.shift\(\[(2|1\.9\d+|2\.0\d+), (1|0\.9\d+|1\.0\d+), 0\]\);\n$/);
    assert.deepEqual(await page.evaluate(() => [...(document.getElementById("p") as any).player.camera.frameCenter]), [0, 0, 0], "the camera does not move with it");
    await page.keyboard.press("Control+z");
    assert.equal(await code(), "");
    await page.keyboard.press("ArrowUp");
    assert.equal(await code(), "a.shift([0, 0.05, 0]);\n");
    await drag([0, 2.5], [5, -2.5]);
    assert.match(await info(), /^b: /);
    await click(-3, 0, ["Shift"]);
    assert.equal(await info(), "2 selected");
    await page.click("text=Group");
    await page.click('.ecm-edit button[data-color="#FC6255"]');
    await page.keyboard.press("Control+c");
    await page.keyboard.press("Control+v");
    assert.match(await code(), /const group1 = new VGroup\(a, b\);[^]*group1\.setColor\("#\w+"\);\nconst group1Copy = group1\.copy\(\)/);
    if (process.env.EDITOR_PICTURE) await page.screenshot({ path: process.env.EDITOR_PICTURE });
    const red = await page.evaluate(([x, y]: number[]) => {
      const c = (document.getElementById("p") as any).player.canvas, r = c.getBoundingClientRect();
      return [...c.getContext("2d").getImageData(((x - r.left) * c.width) / r.width, ((y - r.top) * c.height) / r.height, 1, 1).data];
    }, await at(3.2, 0.2));
    const marked = (): Promise<number> => page.evaluate(() => {
      const c = (document.getElementById("p") as any).player.canvas, d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] < 90) n++;
      return n;
    });
    assert.ok(await marked() > 100, "the corners of the selection are marked");
    assert.ok(red[0] > 200 && red[2] < 120, `the picture shows it: ${red}`);
    await page.keyboard.press("Delete");
    assert.equal(await marked(), 0);
    await page.keyboard.press("Escape");
    assert.equal(await page.isVisible(".ecm-edit-code"), false);
    await page.click(".ecm-edit > button");
    assert.match(await code(), /this\.remove\(group1Copy\);/, "turned on again, it goes on from there");
  } finally {
    studio.close();
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
