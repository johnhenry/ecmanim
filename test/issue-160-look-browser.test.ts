// The look of #160 in the WebGL renderer: the same picture as the Canvas renderer draws.
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const W = 320, H = 180;
const html = `<!doctype html><script type="importmap">{"imports":{"mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs",
  "three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module">
import * as THREE from "three";
import * as E from "/src/browser-three.ts";
import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
import { CanvasRenderer, Camera } from "/src/renderer/CanvasRenderer.ts";
const canvasOf = () => Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} });
/** What both renderers show at the points of the scene. */
window.look = (make, points, { deep = true, lit = false, phi = 1.1, theta = -1.2 } = {}) => {
  const camera = () => deep ? new E.ThreeDCamera({ pixelWidth: ${W}, pixelHeight: ${H}, phi, theta }) : new Camera({ pixelWidth: ${W}, pixelHeight: ${H} });
  const gl = canvasOf(), flat = canvasOf(), out = [];
  const r = new ThreeRenderer(THREE, { canvas: gl, camera: camera(), background: "#000000", antialias: false, lit });
  r.render(make(E));
  new CanvasRenderer(flat.getContext("2d"), camera()).renderScene(make(E));
  for (const source of [gl, flat]) {
    const c = canvasOf().getContext("2d");
    c.drawImage(source, 0, 0);
    out.push(points.map((p) => { const [x, y] = camera().toPixel(p); return [...c.getImageData(Math.floor(x), Math.floor(y), 1, 1).data].slice(0, 3); }));
  }
  r.dispose();
  return out;
};
window.ready = true;
</script>`;

test("shading, clip planes and the depth test in the WebGL renderer", { timeout: 180_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const server = await startSourceServer({ "/index.html": { body: html, type: "text/html" } });
  try {
    const page = await b.browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e: Error) => errors.push(e.message));
    await page.goto(`${server.url}/index.html`);
    await page.waitForFunction("window.ready");
    const look = (code: string): Promise<number[][][]> => page.evaluate(`window.look(${code})`);
    const near = (got: number[], want: number[], what: string, tol = 8): void => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= tol), `${what}: ${got}, not ${want}`);
    const same = ([gl, flat]: number[][][], what: string): void => gl.forEach((c, i) => near(c, flat[i], `${what}, point ${i}`));
    const ball = `new E.Sphere({ radius: 2, fillColor: "#3060c0", strokeWidth: 0 })`;

    await t.test("a shaded ball", async () => {
      const r = await look(`(E) => [${ball}.setShading(0.6, 0.4, 0.8)], [[-0.9, -1.2, 1.3], [1.9, -0.3, -0.5], [0.5, -1.8, 0.6]]`);
      same(r, "ball");
      assert.ok(r[0][0][0] > r[0][1][0] + 60);
    });

    await t.test("clip planes, in 3D and 2D", async () => {
      same(await look(`(E) => [${ball}.setClipPlane([0, 0, 1], 0)], [[0.6, -1.6, 0.9], [0.5, -1.8, -0.6], [0, -1.9, -0.3]]`), "3D");
      const r = await look(`(E) => [new E.Rectangle({ width: 10, height: 6, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 }).clipToBox(new E.Square({ sideLength: 2 }))], [[0.8, 0.8, 0], [1.3, 0, 0], [0, -1.3, 0]]`.replace(/$/, ", { deep: false }"));
      same(r, "2D"); near(r[0][0], [255, 255, 255], "inside"); near(r[0][1], [0, 0, 0], "outside");
    });

    await t.test("clip planes: a DotCloud, and a cloud between cut shapes in 2D", async () => {
      const cloud = (r: number) => `new E.DotCloud([[-2, 0, 0], [0, 0, 0], [2, 0, 0]], { radius: ${r}, color: "#ffffff" })`;
      for (const deep of [true, false]) {
        const r = await look(`(E) => [${cloud(0.4)}.setClipPlane([1, 0, 0], 1)], [[-2, 0, 0], [0, 0, 0], [2, 0, 0]], { deep: ${deep}, phi: 0, theta: -Math.PI / 2 }`);
        same(r, `cloud, deep: ${deep}`); near(r[0][0], [0, 0, 0], "cut"); near(r[0][2], [255, 255, 255], "kept");
      }
      const plate = (color: string) => `new E.Rectangle({ width: 10, height: 6, fillColor: "${color}", fillOpacity: 1, strokeWidth: 0 })`;
      const r = await look(`(E) => [${plate("#800000")}, ${cloud(0.8)}, ${plate("#000080")}.setClipPlane([1, 0, 0], -1)], [[-2, 0, 0], [-1, 1, 0], [0, 0, 0], [2, 0, 0]], { deep: false }`);
      same(r, "layers"); near(r[0][1], [128, 0, 0], "below"); near(r[0][2], [255, 255, 255], "cloud"); near(r[0][3], [0, 0, 128], "above");
    });

    await t.test("no depth test", async () => {
      const r = await look(`(E) => [new E.Circle({ radius: 1, fillColor: "#ff0000", fillOpacity: 0.5, strokeWidth: 0 }).deactivateDepthTest(),
        new E.Square({ sideLength: 4, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0 }).shift([0, 0, 1])], [[0, 0, 0], [0.4, 0.3, 0], [1.5, 0, 0]], { phi: 0, theta: -Math.PI / 2 }`);
      same(r, "circle"); near(r[0][0], [255, 128, 128], "through the wall");
    });

    await t.test("a mesh: shaded, cut, and over the rest", async () => {
      const mesh = `new E.Mesh3D([[-2, -2, 0], [2, -2, 0], [2, 2, 0], [-2, 2, 0]], [[0, 1, 2, 3]], { color: "#808080" })`;
      const top = ", { phi: 0, theta: -Math.PI / 2 }";
      const plain = (await look(`(E) => [${mesh}], [[1, 1, 0], [-1, 1, 0]]${top}`))[0];
      near(plain[0], [128, 128, 128], "plain");
      const shade = (await look(`(E) => [${mesh}.setShading(1, 0, 0)], [[1, 1, 0]]${top}`))[0][0];
      assert.ok(shade[0] > 170, String(shade));
      const cut = (await look(`(E) => [${mesh}.setClipPlane([2, 0, 0], 0)], [[1, 1, 0], [-1, 1, 0]]${top}`))[0];
      near(cut[0], [128, 128, 128], "kept"); near(cut[1], [0, 0, 0], "cut");
      const over = (await look(`(E) => [${mesh}.deactivateDepthTest(), new E.Square({ sideLength: 4, fillColor: "#ffffff", fillOpacity: 1 }).shift([0, 0, 1])], [[0.5, 0.5, 0]]${top}`))[0][0];
      near(over, [128, 128, 128], "over");
    });

    await t.test("a material in the light", async () => {
      const at = `[[0.5, -1.8, 0.6], [-0.9, -1.2, 1.3]], { lit: true }`;
      const plain = (await look(`(E) => [${ball}], ${at}`))[0], metal = (await look(`(E) => [${ball}.setMaterial({ metalness: 1, roughness: 0.3 })], ${at}`))[0];
      assert.notDeepEqual(plain, metal);
    });
    assert.deepEqual(errors, []);
  } finally { await server.close(); await b.close(); }
});
