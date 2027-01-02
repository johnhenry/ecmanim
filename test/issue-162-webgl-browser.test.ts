// A DotCloud in the WebGL renderer, in a real Chromium, against the Canvas renderer (#162).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const W = 320, H = 180;
const html = `<!doctype html><script type="importmap">{"imports":{
  "mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs","three":"/node_modules/three/build/three.module.js",
  "three/addons/":"/node_modules/three/examples/jsm/"}}</script><canvas id="both"></canvas><script type="module">
import * as THREE from "three";
import * as E from "/src/browser-three.ts";
import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
const W = ${W}, H = ${H};
Object.assign(window, { E, THREE, ThreeRenderer });
const dot = (x) => new E.DotCloud([[x, 0, 0]], { radius: 1.2, color: "#58C4DD" });
const bar = ([x, y], [u, v], color, w = 0.1) => { const l = Math.hypot(u - x, v - y), a = -(v - y) / l * w, b = (u - x) / l * w;
  return new E.Polygon([[x + a, y + b, 0], [u + a, v + b, 0], [u - a, v - b, 0], [x - a, y - b, 0]], { fillOpacity: 1, fillColor: color, strokeWidth: 0 }); };
const picture = Object.assign(document.createElement("canvas"), { width: 8, height: 8 });
picture.getContext("2d").fillStyle = "#00ff00"; picture.getContext("2d").fillRect(0, 0, 8, 8);
/** A fill, one that is half transparent, and an image, each from the middle of a dot to its outside. */
const around = (x, size = 1) => [
  new E.Rectangle({ width: 2.4 * size, height: 0.5 * size, fillOpacity: 1, fillColor: "#ff0000", strokeWidth: 0 }).moveTo([x + size, 0.8, 0]),
  new E.Rectangle({ width: 2.4 * size, height: 0.5 * size, fillOpacity: 0.5, fillColor: "#ffffff", strokeWidth: 0 }).moveTo([x + size, 0, 0]),
  new E.ImageMobject(picture, { height: 0.5 * size }).moveTo([x + size, -0.8, 0]),
];
const scenes = {
  plain: () => [[new E.DotCloud([[-3, 0, 0], [0, 1, 0], [3, 0, 0]], { radii: [1, 0.5, 1.5], colors: ["#ff0000", "#00ff00", "#0000ff"] })]],
  half: () => [[new E.Square({ sideLength: 4, fillOpacity: 1, fillColor: "#ffffff", strokeWidth: 0 }), new E.DotCloud([[0, 0, 0]], { radius: 1.5, color: "#ff0000", opacity: 0.5 })]],
  glow: () => [[new E.GlowDot([0, 0, 0], { radius: 3 })]],
  ball: () => [[new E.TrueDot([0, 0, 0], { radius: 3, color: "#58C4DD" }).make3d()]],
  // Before and after a cloud in a 2D scene: what comes later is on top, of every kind.
  layers: () => [[...around(-4.5), dot(-4.5), dot(0), ...around(0), ...around(4.5), dot(4.5), ...around(4.5, 0.6)]],
  zIndex: () => [[dot(-4).setZIndex(-1), ...around(-4).map((m) => m.setZIndex(-2)), ...around(0), dot(0).setZIndex(-1), dot(4).setZIndex(1), ...around(4)]],
  trend: () => [[new E.DotCloud(Array.from({ length: 300 }, (_, i) => [(i / 300 - 0.5) * 12, Math.sin(i * 7) + (i / 300 - 0.5) * 5, 0]), { radius: 0.12, color: "#1f77b4" }), bar([-6, -2.5], [6, 2.5], "#ffcc00"), new E.Square({ sideLength: 1.2, fillOpacity: 1, fillColor: "#ff00ff", strokeWidth: 0 })]],
  disc: () => [[new E.PointCloudDot({ radius: 2, strokeWidth: 6 })]],
  depth: () => [[new E.DotCloud([[0, 0, 0], [0, 0, 2]], { radius: 0.5, colors: ["#ff0000", "#00ff00"] })], new E.ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 0, theta: -Math.PI / 2 })],
  fixed: () => [[new E.DotCloud([[5, 3, 0]], { radius: 0.5, color: "#ff0000" }).fixInFrame()], new E.ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1, theta: 0.5 })],
};
window.draw = (name) => {
  const out = Object.assign(document.getElementById("both"), { width: W, height: 2 * H }), ctx = out.getContext("2d");
  const [mobs, camera = new E.Camera({ pixelWidth: W, pixelHeight: H })] = scenes[name]();
  const small = Object.assign(document.createElement("canvas"), { width: W, height: H });
  new E.CanvasRenderer(small.getContext("2d"), camera).renderScene(mobs);
  ctx.drawImage(small, 0, 0);
  const gl = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const r = new ThreeRenderer(THREE, { canvas: gl, camera, background: "#000000" });
  r.render(mobs);
  ctx.drawImage(gl, 0, H);
  r.dispose();
  return [...ctx.getImageData(0, 0, W, 2 * H).data];
};
window.ready = true;
</script>`;

test("DotCloud in WebGL looks as on Canvas", { timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const server = await startSourceServer({ "/index.html": { body: html, type: "text/html" } });
  try {
    const page = await b.browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: any) => errors.push(String(e?.message ?? e)));
    page.on("console", (m: any) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(`${server.url}/index.html`);
    await page.waitForFunction("window.ready === true", null, { timeout: 30_000 }).catch(() => assert.fail(errors.join("\n")));
    // By how much they may differ: the mean over all channels, and the share of pixels that differ by more than 40.
    for (const [name, mean, many] of [["plain", 0.6, 0.006], ["half", 0.6, 0.006], ["glow", 1, 0.001], ["ball", 3, 0.02], ["disc", 4, 0.08], ["layers", 1, 0.01], ["zIndex", 1, 0.01], ["trend", 1.5, 0.015], ["depth", 0.6, 0.006], ["fixed", 0.6, 0.006]] as const) {
      await t.test(name, async () => {
        const px: number[] = await page.evaluate((n: string) => (window as any).draw(n), name);
        if (process.env.DOTS_PICTURES) writeFileSync(`${process.env.DOTS_PICTURES}/dots-${name}.png`, await (await page.$("#both")).screenshot());
        let sum = 0, off = 0, lit = 0;
        for (let i = 0; i < W * H * 4; i += 4) {
          const d = [0, 1, 2].map((c) => Math.abs(px[i + c] - px[i + c + W * H * 4]));
          sum += d[0] + d[1] + d[2];
          if (Math.max(...d) > 40) off++;
          if (px[i] + px[i + 1] + px[i + 2] > 60) lit++;
        }
        console.log(`# ${name}: mean ${(sum / (3 * W * H)).toFixed(3)}, off ${(off / (W * H)).toFixed(4)}, lit ${lit}`);
        assert.ok(lit > 50, "something is drawn");
        assert.ok(sum / (3 * W * H) <= mean && off / (W * H) <= many, `${name}: mean ${sum / (3 * W * H)}, ${off} pixels off`);
      });
    }
    await t.test("lines and text after a cloud are on it, and before it under it", async () => {
      const [after, before] = await page.evaluate(() => [true, false].map((later) => {
        const { E, THREE, ThreeRenderer } = window as any, canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
        const r = new ThreeRenderer(THREE, { canvas, camera: new E.Camera({ pixelWidth: 320, pixelHeight: 180 }), background: "#000000" });
        const cloud = new E.DotCloud([[0, 0, 0]], { radius: 3, color: "#0000ff" });
        const on = [new E.Line([-2, 1, 0], [2, 1, 0], { color: "#ff0000" }), new E.Text("LABEL", { fontSize: 0.9, color: "#00ff00" })];
        r.render(later ? [cloud, ...on] : [...on, cloud]);
        const c = Object.assign(document.createElement("canvas"), { width: 320, height: 180 }).getContext("2d")!;
        c.drawImage(canvas, 0, 0);
        const d = c.getImageData(0, 0, 320, 180).data;
        let red = 0, green = 0;
        for (let i = 0; i < d.length; i += 4) { if (d[i] > 90) red++; if (d[i + 1] > 90) green++; }
        r.dispose();
        return [red, green];
      }));
      assert.ok(after[0] > 60 && after[1] > 200, `after: ${after}`);
      assert.deepEqual(before, [0, 0]);
    });
    assert.deepEqual(errors, []);
  } finally {
    await server.close();
    await b.close();
  }
});
