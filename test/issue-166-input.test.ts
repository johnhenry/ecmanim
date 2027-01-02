// Mouse and keyboard of scenes and mobjects (#166).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Camera, Circle, Dot, Group, Line, Scene, Square, ThreeDScene, VGroup } from "../src/index.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const at = (scene: any, point: number[]): any => ({ pixel: scene.camera.toPixel(point), point });
const near = (a: readonly number[], b: readonly number[], by = 1e-6): void => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < by), `${a} is not ${b}`);

test("click, enter and leave: the one in front is told, and only those that listen count", () => {
  const scene = new Scene({ camera: new Camera() }), log: string[] = [];
  const low = new Square({ sideLength: 2 }), high = new Circle({ radius: 0.5 }), cover = new Square({ sideLength: 6 });
  scene.add(low, high, cover);
  for (const [name, m] of [["low", low], ["high", high]] as const) for (const type of ["click", "pointerenter", "pointerleave"] as const) m.on(type, (e) => { assert.equal(e.mobject, m); log.push(`${name} ${e.type}`); });
  const go = (type: string, p: number[]): boolean => scene._emit(type, at(scene, p));
  assert.equal(go("pointermove", [3, 3, 0]), false);
  go("pointermove", [0.9, 0, 0]); go("pointermove", [0, 0, 0]); go("pointerdown", [0, 0, 0]); go("pointerup", [0, 0, 0]);
  assert.deepEqual(log.splice(0), ["low pointerenter", "low pointerleave", "high pointerenter", "high click"]);
  low.zIndex = 1;
  go("pointerdown", [0, 0, 0]); go("pointerup", [0, 0, 0]);
  assert.deepEqual(log.splice(0), ["low click", "high pointerleave", "low pointerenter"]);
  scene._emit("pointerleave");
  assert.deepEqual(log.splice(0), ["low pointerleave"]);
  // Another button, a canceled press, and a mobject that was taken out.
  scene._emit("pointerdown", { ...at(scene, [0, 0, 0]), button: 2 }); go("pointerup", [0, 0, 0]);
  go("pointerdown", [0, 0, 0]); scene._emit("pointercancel"); go("pointerup", [0, 0, 0]);
  log.length = 0;
  scene.remove(low);
  go("pointerdown", [0.9, 0.9, 0]); go("pointerup", [0.9, 0.9, 0]);
  assert.deepEqual(log, ["low pointerleave"]);
});

test("drag: the mobject stays under the pointer, and there is no click", () => {
  const scene = new Scene({ camera: new Camera() }), dot = new Dot(), log: string[] = [];
  const group = new VGroup(dot);
  scene.add(group);
  dot.on("drag", (e) => { dot.shift(e.delta!); });
  dot.on("click", () => { log.push("click"); });
  const go = (type: string, p: number[]): boolean => scene._emit(type, at(scene, p));
  go("pointerdown", [0.02, 0, 0]);
  go("pointermove", [0.03, 0, 0]); // less than 4 pixels
  near(dot.getCenter(), [0, 0, 0]);
  go("pointermove", [1, 0.5, 0]); go("pointermove", [5, 2, 0]); go("pointerup", [5, 2, 0]);
  near(dot.getCenter(), [4.98, 2, 0]);
  assert.deepEqual(log, []);
  go("pointermove", [0, 0, 0]);
  near(dot.getCenter(), [4.98, 2, 0]);
});

test("a thin line can be hit, listeners go away, mistakes are named, a copy has none", () => {
  const scene = new Scene({ camera: new Camera() }), line = new Line([-1, 0, 0], [1, 0, 0]), log: number[] = [];
  scene.add(line);
  const off = line.on("click", () => { log.push(1); });
  line.on("click", () => { log.push(2); });
  const click = (p: number[]): void => { scene._emit("pointerdown", at(scene, p)); scene._emit("pointerup", at(scene, p)); };
  click([0, 0.01, 0]);
  off(); click([0, 0, 0]);
  assert.deepEqual(log.splice(0), [1, 2, 2]);
  const copy = line.copy();
  scene.clear(); scene.add(copy); click([0, 0, 0]);
  scene.add(line); line.off("click"); click([0, 0, 0]);
  assert.deepEqual(log, []);
  assert.throws(() => line.on("pointerdown" as any, () => {}), /must be one of click, pointerenter, pointerleave, drag/);
  assert.throws(() => line.on("click", 1 as any), /must be a function/);
});

test("an error in one listener does not keep the others from running; a recording takes none", () => {
  const scene = new Scene({ camera: new Camera() }), dot = new Dot(), log: string[] = [];
  scene.add(dot);
  dot.on("click", () => { throw new Error("mine"); });
  dot.on("click", () => { log.push("second"); });
  scene.on("pointerup", () => { log.push("scene"); });
  scene._emit("pointerdown", at(scene, [0, 0, 0]));
  assert.throws(() => scene._emit("pointerup", at(scene, [0, 0, 0])), /mine/);
  assert.deepEqual(log.splice(0), ["second", "scene"]);
  scene.acceptsEvents = false;
  scene._emit("pointerdown", at(scene, [0, 0, 0])); scene._emit("pointerup", at(scene, [0, 0, 0]));
  assert.deepEqual(log, []);
});

test("3D: a dragged mobject stays under the pointer, and so does one that is fixed in the frame", () => {
  const scene = new ThreeDScene();
  scene.setCameraOrientation({ phi: 1.1, theta: -0.7 });
  const dot = new Dot({ point: [1, 1, 1] }), label = new Dot({ point: [-3, 2, 0] });
  scene.add(dot);
  scene.addFixedInFrameMobjects(label);
  for (const m of [dot, label]) m.on("drag", (e) => { m.shift(e.delta!); });
  const drag = (from: number[], to: number[]): void => { for (const [type, pixel] of [["pointerdown", from], ["pointermove", to], ["pointerup", to]] as const) scene._emit(type, { pixel }); };
  const start = scene.camera.toPixel(dot.getCenter());
  drag(start, [start[0] + 60, start[1] - 45]);
  near(scene.camera.toPixel(dot.getCenter()), [start[0] + 60, start[1] - 45], 0.5);
  const c = scene.camera, px = (p: readonly number[]): number[] => [(p[0] / c.frameWidth + 0.5) * c.pixelWidth, (0.5 - p[1] / c.frameHeight) * c.pixelHeight];
  const from = px([-3, 2, 0]);
  drag(from, [from[0] + 50, from[1]]);
  near(px(label.getCenter()), [from[0] + 50, from[1]], 0.01);
});

test("a group listens with the box of its members", () => {
  const scene = new Scene({ camera: new Camera() }), group = new Group(new Dot({ point: [-1, 0, 0] }), new Dot({ point: [1, 0, 0] }));
  scene.add(group);
  let n = 0;
  group.on("click", () => { n++; });
  for (const type of ["pointerdown", "pointerup"]) scene._emit(type, at(scene, [0, 0, 0]));
  assert.equal(n, 1);
});

test("in a browser: play(), <manim-player input>, the keys and the camera of Studio", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) { if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason); t.skip(b.reason); return; }
  const html = `<!doctype html><script type="importmap">${JSON.stringify({ imports: { "opentype.js": "/node_modules/opentype.js/dist/opentype.mjs", fflate: "/node_modules/fflate/esm/browser.js" } })}</script>
<body style="margin:0"><canvas id="c" width="640" height="360" style="width:320px"></canvas><div id="p"></div></body>`;
  const server = await startSourceServer({ "/": { type: "text/html", body: html } });
  try {
    const page = await b.browser.newPage(), errors: string[] = [];
    page.on("pageerror", (e: any) => errors.push(e.message));
    await page.goto(server.url);
    await page.evaluate(`(async () => {
      const m = await import("/src/browser.ts"), { attachInteractiveCamera } = await import("/src/studio.ts");
      window.log = [];
      const Demo = class extends m.Scene { async construct() {
        const dot = new m.Dot({ radius: 0.5, color: "#ff0000" }); window.dots = [...(window.dots ?? []), dot];
        this.add(dot);
        dot.on("drag", (e) => dot.shift(e.delta)); dot.on("click", () => { window.log.push("click"); dot.setColor("#00ff00"); });
        this.on("keydown", (e) => { window.log.push("key " + e.key); if (e.key === " ") e.originalEvent.preventDefault(); });
        await this.wait(0.1);
      } };
      window.played = await m.play(Demo, { canvas: document.getElementById("c"), input: true, fps: 20 });
      m.defineManimPlayer();
      const el = window.el = document.createElement("manim-player");
      el.setAttribute("input", ""); el.setAttribute("width", "640"); el.setAttribute("height", "360");
      document.getElementById("p").append(el); el.scene = Demo; await el._recording;
      attachInteractiveCamera(el.player.canvas, el.player.camera, { render: () => window.log.push("camera") });
      window.colorAt = (canvas, x, y) => [...canvas.getContext("2d").getImageData(x, y, 1, 1).data.slice(0, 3)].join();
    })()`);
    const color = (canvas: string, x: number, y: number): Promise<string> => page.evaluate(`colorAt(${canvas}, ${x}, ${y})`);
    const taken = async (): Promise<string[]> => page.evaluate("log.splice(0)");
    // The canvas is shown at half its size. The scene is over, and is drawn again.
    await page.mouse.click(160, 90);
    assert.deepEqual(await taken(), ["click"]);
    assert.equal(await color("c", 320, 180), "0,255,0");
    await page.mouse.move(160, 90); await page.mouse.down(); await page.mouse.move(220, 90, { steps: 4 }); await page.mouse.up();
    assert.equal(await color("c", 320, 180), "0,0,0");
    assert.equal(await color("c", 440, 180), "0,255,0");
    await page.keyboard.press("a");
    assert.deepEqual(await taken(), ["key a"]);
    await page.evaluate("played.input.detach()");
    await page.mouse.click(220, 90);
    assert.deepEqual(await taken(), []);

    // The player: not on a recorded picture, but at the end.
    const box = await page.locator("manim-player canvas").boundingBox(), x = box!.x + 320, y = box!.y + 180;
    await page.evaluate("el.player.seek(0)");
    await page.mouse.click(x, y);
    assert.deepEqual(await taken(), []);
    await page.evaluate("el.player.seek(el.player.frameCount - 1)");
    await page.mouse.click(x, y);
    assert.deepEqual(await taken(), ["click"]);
    assert.equal(await color("el.player.canvas", 320, 180), "0,255,0");
    // A press on the mobject does not move Studio's camera, one beside it does.
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 100, y, { steps: 3 }); await page.mouse.up();
    assert.deepEqual(await taken(), []);
    assert.equal(await color("el.player.canvas", 420, 180), "0,255,0");
    await page.evaluate("el.player.seek(0); el.player.seek(el.player.frameCount - 1)");
    assert.equal(await color("el.player.canvas", 420, 180), "0,255,0");
    await page.mouse.move(x + 200, y + 100); await page.mouse.down(); await page.mouse.move(x + 210, y + 100); await page.mouse.up();
    assert.ok((await taken()).includes("camera"));
    // The space bar plays, unless the scene takes it.
    await page.evaluate("el.focus()");
    await page.keyboard.press(" ");
    assert.deepEqual(await taken(), ["key  "]);
    assert.equal(await page.evaluate("el.player.playing"), false);
    assert.deepEqual(errors, []);
  } finally { await b.close(); await server.close(); }
});
