// A scene class can put a camera of its own in the place of the one it is made with, as ThreeDScene does. Every way
// to draw a scene has to look through that one: the pictures of a page are those of a render in Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Circle, Create, Scene, Square, ThreeDCamera, ThreeDScene } from "../src/index.ts";
import "../src/scene/known_classes.ts";
import { Player } from "../src/player.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const napi = await loadNapiCanvas(), skip = !napi && "@napi-rs/canvas not available";
const W = 160, H = 90, size = { pixelWidth: W, pixelHeight: H, fps: 10 };

/** A tilted plate; the camera goes down beside it. */
const make = ({ ThreeDScene, Square }: any): any => class Tilt extends ThreeDScene {
  async construct() {
    this.add(new Square({ sideLength: 4, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 }).shift([1, 0.5, 0]));
    this.setCameraOrientation({ phi: 0.5, theta: -1.2 });
    await this.wait(0.1);
    await this.moveCamera({ phi: 1.3, theta: -0.6, runTime: 0.3 });
  }
};
const Tilt = make({ ThreeDScene, Square });

async function rendered(): Promise<Uint8ClampedArray> {
  const { render } = await import("../src/node.ts"), dir = mkdtempSync(join(tmpdir(), "ecm-cam-"));
  try {
    await render(Tilt, { ...size, output: join(dir, "o.png"), saveLastFrame: true, verbose: false } as any);
    const image = await (napi as any).loadImage(readFileSync(join(dir, "o.png"))), ctx = (napi as any).createCanvas(W, H).getContext("2d");
    ctx.drawImage(image, 0, 0);
    return ctx.getImageData(0, 0, W, H).data;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** The part of the picture that is not the same: 0 to 1. */
const apart = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let n = 0;
  for (let i = 0; i < W * H * 4; i += 4) if (Math.abs(a[i] - b[i]) > 100) n++;
  return n / (W * H);
};
const pixels = (p: Player, i: number): any => p.frames[i].imageData?.data ?? p.frames[i].buffer;

test("Player: a ThreeDScene is seen through its own camera, and so is what Studio draws with it", { skip }, async () => {
  const canvas = (napi as any).createCanvas(W, H), p = new Player({ ...size, canvas });
  await p.record(Tilt);
  const last = p.frames.length - 1;
  assert.ok(apart(pixels(p, 0), pixels(p, last)) > 0.05, "the camera moved");
  assert.ok(apart(pixels(p, last), await rendered()) < 0.005);
  assert.ok(p.camera instanceof ThreeDCamera && p.camera === p.scene!.camera);
  p.rerenderCurrentFrame();
  assert.ok(apart(canvas.getContext("2d").getImageData(0, 0, W, H).data, pixels(p, last)) < 0.005);
});

test("Player: a camera that is given is used, and a second recording begins where the first did", { skip }, async () => {
  const camera = new ThreeDCamera({ phi: 1, theta: -1 }), p = new Player({ ...size, camera }), seen: number[] = [];
  const construct = async (s: any): Promise<void> => { seen.push(s.camera.phi); s.add(new Square()); s.camera.phi = 0.2; await s.wait(0.1); };
  await p.record(construct);
  await p.record(construct);
  assert.deepEqual([seen, camera.phi], [[1, 1], 1]);
});

test("Player with reuse: an edit of a mobject's own update() leads to the step where it is, not to a later one", { skip }, async () => {
  const p = Object.assign(new Player(size), { reuse: true });
  const one = class Mine extends Square { update(dt: number): this { this.shift([dt, 0, 0]); return this; } };
  const two = class Mine extends Square { update(dt: number): this { this.shift([dt * 3, 0, 0]); return this; } };
  const scene = (Mine: any) => async (s: Scene): Promise<void> => {
    await s.play(new Create(new Square()), { runTime: 0.5 });
    s.add(new Mine());
    await s.wait(0.4);
    await s.play(new Create(new Circle()), { runTime: 0.3 });
  };
  await p.record(scene(one));
  await p.record(scene(two));
  assert.deepEqual([p.firstChange, p.currentFrame], [5, 5]);
});

test("in a page: play(), the recorders, the player, and WebGL, also in its 2D mode and with post-processing", { skip, timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const page_html = `<!doctype html><script type="importmap">{"imports":{
    "opentype.js":"/node_modules/opentype.js/dist/opentype.mjs","fflate":"/node_modules/fflate/esm/browser.js",
    "three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module">
  import * as E from "/src/browser.ts";
  import * as G from "/src/browser-three.ts";
  import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
  const Tilt = (${make.toString()})(E), size = ${JSON.stringify(size)};
  const blank = () => Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} });
  const read = (c) => { const ctx = blank().getContext("2d"); ctx.drawImage(c, 0, 0); return [...ctx.getImageData(0, 0, ${W}, ${H}).data]; };
  // A WebGL canvas is empty once it was shown, so look at it after each drawing.
  let gl; const draw = ThreeRenderer.prototype.render;
  ThreeRenderer.prototype.render = function (m) { draw.call(this, m); gl = read(this.renderer.domElement); };
  const on = (run) => async () => { const canvas = blank(); await run(canvas); return read(canvas); };
  const three = (options) => async () => { gl = null; const r = await G.play(Tilt, { ...size, canvas: blank(), ...options }); r.renderer.dispose(); return gl; };
  window.ways = {
    "play()": on((canvas) => E.play(Tilt, { ...size, canvas })),
    "record()": on((canvas) => E.record(Tilt, { ...size, canvas })),
    "recordWith()": on((canvas) => E.recordWith(Tilt, { ...size, canvas })),
    "<manim-player>'s Player": async () => { const p = new E.Player(size); await p.record(Tilt); const c = blank(); p.drawFrameTo(c.getContext("2d"), p.frames.length - 1); return read(c); },
    "WebGL": three({}),
    "WebGL, mode 2d": three({ mode: "2d" }),
    "WebGL, mode 2d, post-processing": three({ mode: "2d", postProcessing: { film: { intensity: 0 } } }),
  };
  </script>`;
  const server = await startSourceServer({ "/": { type: "text/html", body: page_html } });
  try {
    const page = await b.browser.newPage(), errors: string[] = [], expected = await rendered();
    page.on("pageerror", (e: any) => errors.push(e.message));
    await page.goto(server.url);
    await page.waitForFunction(() => (window as any).ways || null, null, { timeout: 30_000 }).catch(() => assert.fail(errors.join("\n")));
    const found: Record<string, number> = {};
    for (const name of await page.evaluate(() => Object.keys((window as any).ways))) found[name] = apart(await page.evaluate((n: string) => (window as any).ways[n](), name), expected);
    console.log("# not the same:", JSON.stringify(found));
    for (const [name, part] of Object.entries(found)) assert.ok(part < 0.02, `${name}: ${part} of the picture is another`);
  } finally {
    await server.close();
    await b.close();
  }
});
