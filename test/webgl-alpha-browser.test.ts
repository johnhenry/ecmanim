// A transparent background in the WebGL renderer, in a real Chromium (#348): the
// canvas over white and over black is the scene drawn on white and on black.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import { transcodeArgs } from "../src/node-gl.ts";

const W = 160, H = 90;
const page_html = `<!doctype html><script type="importmap">{"imports":{
  "mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs","three":"/node_modules/three/build/three.module.js",
  "three/addons/":"/node_modules/three/examples/jsm/"}}</script><button>go</button><script type="module">
import * as THREE from "three";
import * as E from "/src/browser-three.ts";
import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
import { Camera, CanvasRenderer } from "/src/renderer/CanvasRenderer.ts";
const W = ${W}, H = ${H};
const things = () => [
  new E.Square({ sideLength: 3, fillOpacity: 1, fillColor: "#58C4DD", strokeWidth: 0 }).shift([-3, 0, 0]),
  new E.Circle({ radius: 1.6, fillOpacity: 0.5, fillColor: "#FC6255", strokeColor: "#FFFF00", strokeWidth: 4 }),
  new E.Circle({ radius: 1.6, fillOpacity: 0.5, fillColor: "#83C167", strokeWidth: 0 }).shift([1.5, 0, 0]),
  new E.Text("Text", { fontSize: 1.2, color: "#FF00FF" }).shift([4.5, 1, 0]),
];
/** Straight RGBA of the scene; over: a colour the canvas is put on, as a page does. */
window.draw = async (options, post, over) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const r = new ThreeRenderer(THREE, { canvas, camera: new Camera({ pixelWidth: W, pixelHeight: H }), ...options });
  if (post) await r.enablePostProcessing(post === "lut" ? { lut: { texture: invert() } } : post);
  r.render(things());
  const flat = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = flat.getContext("2d");
  if (over) { ctx.fillStyle = over; ctx.fillRect(0, 0, W, H); }
  ctx.drawImage(canvas, 0, 0);
  r.dispose();
  return [...ctx.getImageData(0, 0, W, H).data];
};
/** The corner of the picture, with each background that a scene gives the camera. */
window.change = (options, backgrounds) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const camera = new Camera({ pixelWidth: W, pixelHeight: H });
  const r = new ThreeRenderer(THREE, { canvas, camera, ...options });
  const first = camera.background;
  const corners = [null, ...backgrounds, null].map((color) => {
    camera.background = color ?? first;
    r.render(things());
    const ctx = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    return [...ctx.getImageData(2, 2, 1, 1).data];
  });
  r.dispose();
  return corners;
};
/** The corner at the start and at the end of each round of a looped play(). */
window.rounds = async (count) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: W, height: H }), stop = new AbortController(), corners = [];
  const ctx = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d");
  const look = () => { ctx.clearRect(0, 0, W, H); ctx.drawImage(canvas, 0, 0); corners.push([...ctx.getImageData(2, 2, 1, 1).data]); };
  await E.play(async (scene) => {
    await scene.wait(0.05); look();
    scene.setBackgroundColor("#ff8800");
    await scene.wait(0.05); look();
    if (corners.length >= 2 * count) stop.abort();
  }, { canvas, THREE, fps: 20, loop: true, signal: stop.signal, background: "#336699" }).catch((e) => { if (e.name !== "AbortError") throw e; });
  return corners;
};
window.drawCanvas = () => {
  const ctx = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d");
  new CanvasRenderer(ctx, new Camera({ pixelWidth: W, pixelHeight: H, background: "#000000" })).renderScene(things());
  return [...ctx.getImageData(0, 0, W, H).data];
};
/** A LUT that inverts colours: wrong on every soft edge when it gets premultiplied ones. */
function invert() {
  const data = new Uint8Array(2 * 2 * 2 * 4);
  for (let i = 0; i < 8; i++) data.set([i & 1 ? 0 : 255, i & 2 ? 0 : 255, i & 4 ? 0 : 255, 255], i * 4);
  const t = new THREE.Data3DTexture(data, 2, 2, 2);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
class S extends E.Scene {
  async construct() { this.add(...things()); await this.wait(0.5); }
}
window.record = async (how, options) => {
  const blob = await E[how](S, { three: THREE, pixelWidth: W, pixelHeight: H, fps: 10, ...options });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
window.ready = true;
</script>`;

const at = (px: number[], x: number, y: number) => px.slice((y * W + x) * 4, (y * W + x) * 4 + 4);
const near = (got: number[], want: number[], what: string, by = 12) =>
  assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= by), `${what}: ${got}, expected ${want}`);
/** The largest difference of a colour channel, and how many pixels differ by more than 4. */
function difference(a: number[], b: number[]) {
  let max = 0, many = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c])));
    max = Math.max(max, d);
    if (d > 4) many++;
  }
  return { max, many };
}
const same = (a: number[], b: number[], what: string) => {
  const d = difference(a, b);
  // 4: where strokes overlap, each layer's alpha is rounded.
  assert.ok(d.max <= 4, `${what}: ${d.many} pixels differ, by up to ${d.max}`);
};

test("a transparent background in the WebGL renderer", { timeout: 180_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const server = await startSourceServer({ "/index.html": { body: page_html, type: "text/html" } });
  const dir = mkdtempSync(join(tmpdir(), "ecm-348-"));
  try {
    const page = await b.browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: any) => errors.push(String(e?.message ?? e)));
    await page.goto(`${server.url}/index.html`);
    await page.waitForFunction("window.ready === true", null, { timeout: 30_000 }).catch(() => assert.fail(errors.join("\n")));
    const draw = (options: any, post?: any, over?: string): Promise<number[]> =>
      page.evaluate(([o, p, c]: any) => (window as any).draw(o, p, c), [options, post ?? null, over ?? null]);

    for (const [name, options, post] of [
      ["lines", {}, undefined],
      ["SDF strokes", { strokeMode: "sdf" }, undefined],
      ["lit", { lit: true }, undefined],
      ["only a render pass", {}, {}],
      ["a pass that copies", {}, { custom: [{ fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }" }] }],
    ] as const) {
      await t.test(name, async () => {
        const clear = { ...options, background: "rgba(0, 0, 0, 0)" };
        same(await draw(clear, post, "#ffffff"), await draw({ ...options, background: "#ffffff" }, post), "over white");
        same(await draw(clear, post, "#000000"), await draw({ ...options, background: "#000000" }, post), "over black");
        const alone = await draw(clear, post);
        assert.deepEqual(at(alone, 2, 2), [0, 0, 0, 0]);
        assert.equal(at(alone, 45, 45)[3], 255);
      });
    }

    await t.test("the colours are those of the Canvas renderer, with post-processing and without (#360)", async () => {
      const canvas: number[] = await page.evaluate(() => (window as any).drawCanvas());
      for (const [name, options, post] of [["plain", {}], ["a render pass", {}, {}], ["SDF strokes", { strokeMode: "sdf" }], ["SMAA", {}, { smaa: true }]] as Array<[string, any, any?]>) {
        const gl = await draw({ background: "#000000", ...options }, post);
        // The square, the circle over the background, the two circles, and the other circle.
        for (const [x, y] of [[45, 45], [70, 45], [90, 45], [108, 45]]) near(at(gl, x, y), at(canvas, x, y), `${name} at ${x}, ${y}`, 2);
      }
      // `output: true` still converts to sRGB.
      assert.ok(at(await draw({ background: "#000000" }, { output: true }), 45, 45)[0] > 150);
      // A surface that faces the light has about its own colour.
      const lit = at(await draw({ background: "#000000", lit: true }), 45, 45);
      assert.ok(lit[2] > 0.6 * 0xdd && lit[2] <= 0xdd + 2, `lit: ${lit}`);
    });

    await t.test("a scene changes the background, and back (#144)", async () => {
      const change = (options: any, ...to: string[]) => page.evaluate(([o, b]: any) => (window as any).change(o, b), [options, to]);
      assert.deepEqual(await change({ background: "#336699" }, "#ff8800"), [[0x33, 0x66, 0x99, 255], [255, 136, 0, 255], [0x33, 0x66, 0x99, 255]]);
      assert.deepEqual(await change({ background: "transparent" }, "#ff8800", "#00000000"), [[0, 0, 0, 0], [255, 136, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]);
    });

    await t.test("every round of a looped play() starts on the first background (#144)", async () => {
      const round = [[0x33, 0x66, 0x99, 255], [255, 136, 0, 255]];
      assert.deepEqual(await page.evaluate(() => (window as any).rounds(3)), [...round, ...round, ...round]);
    });

    await t.test("the ways to write a colour, and half of one", async () => {
      for (const background of ["transparent", "#00000000", "#FFFFFF00"]) assert.equal(at(await draw({ background }), 2, 2)[3], 0, background);
      const [r, g, bl, a] = at(await draw({ background: "rgba(255, 0, 0, 0.5)" }), 2, 2);
      assert.ok(r >= 253 && g === 0 && bl === 0 && Math.abs(a - 128) <= 1, `${[r, g, bl, a]}`);
      // An opaque one is drawn as before; `alpha: false` leaves the alpha out.
      assert.deepEqual(at(await draw({ background: "#336699" }), 2, 2), [0x33, 0x66, 0x99, 255]);
      assert.deepEqual(at(await draw({ background: "#33669900", alpha: false }), 2, 2), [0x33, 0x66, 0x99, 255]);
    });

    await t.test("a pass that maps colours gets them without the alpha", async () => {
      // (70, 45) is in the half-transparent circle, (45, 45) in the opaque square.
      const lut = await draw({ background: "transparent" }, "lut");
      assert.deepEqual(at(lut, 2, 2), [0, 0, 0, 0]);
      near(at(lut, 45, 45), [255 - 0x58, 255 - 0xc4, 255 - 0xdd, 255], "square", 2);
      near(at(lut, 70, 45), [255 - 0xfc, 255 - 0x62, 255 - 0x55, 128], "circle", 2);
      const output = await draw({ background: "transparent" }, { output: true });
      const srgb = (v: number) => 255 * (1.055 * (v / 255) ** (1 / 2.4) - 0.055);
      assert.deepEqual(at(output, 2, 2), [0, 0, 0, 0]);
      near(at(output, 70, 45), [srgb(0xfc), srgb(0x62), srgb(0x55), 128], "circle", 2);
    });

    await t.test("bloom, film and SMAA leave the background transparent", async () => {
      for (const post of [{ bloom: { strength: 0.4, radius: 0.1, threshold: 0.5 } }, { film: { intensity: 0.3 } }, { smaa: true }]) {
        const px = await draw({ background: "transparent" }, post);
        assert.ok(at(px, 159, 89)[3] < 40, `${JSON.stringify(post)}: ${at(px, 159, 89)}`);
        assert.equal(at(px, 45, 45)[3], 255, JSON.stringify(post));
      }
    });

    await t.test("bloom keeps the colours of opaque objects", async () => {
      const mild = { strength: 0.4, radius: 0.1, threshold: 0.5 };
      for (const post of [{ bloom: {} }, { bloom: { strength: 0 } }, { bloom: mild }, { bloom: mild, smaa: true }, { bloom: mild, output: true }]) {
        const clear = at(await draw({ background: "transparent" }, post), 45, 45);
        const opaque = at(await draw({ background: "#000000" }, post), 45, 45);
        near(clear, opaque, JSON.stringify(post), 2);
      }
    });

    /** Straight RGBA of a frame of a video. */
    const frame = (file: string, ...decoder: string[]) =>
      [...execFileSync("ffmpeg", ["-v", "error", ...decoder, "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 26 })];
    const save = async (name: string, how: string, options: any) => {
      const file = join(dir, name);
      writeFileSync(file, Buffer.from(await page.evaluate(([h, o]: any) => (window as any).record(h, o), [how, options]), "base64"));
      return file;
    };

    await t.test("record() keeps the alpha, and renderGL's .mov too", async () => {
      const drawn = await draw({ background: "transparent" });
      const webm = await save("a.webm", "record", { background: "transparent" });
      const mov = join(dir, "a.mov");
      execFileSync("ffmpeg", ["-v", "error", ...transcodeArgs(webm, mov, "mov", true)!]);
      for (const px of [frame(webm, "-c:v", "libvpx-vp9"), frame(mov)]) {
        assert.ok(at(px, 2, 2)[3] <= 2, `${at(px, 2, 2)}`);
        near(at(px, 45, 45), at(drawn, 45, 45), "square");
        near(at(px, 70, 45), at(drawn, 70, 45), "half-transparent circle");
      }
      const opaque = await save("b.webm", "record", { background: "#00000000", alpha: false });
      near(at(frame(opaque, "-c:v", "libvpx-vp9"), 2, 2), [0, 0, 0, 255], "alpha: false");
    });

    await t.test("recordMp4() has no alpha: the background colour is drawn", async () => {
      const mp4 = await save("a.mp4", "recordMp4", { background: "#33669900" });
      near(at(frame(mp4), 2, 2), [0x33, 0x66, 0x99, 255], "background");
      near(at(frame(mp4), 70, 45), at(await draw({ background: "#336699" }), 70, 45), "half-transparent circle");
    });
    assert.deepEqual(errors, []);
  } finally {
    await b.close();
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
