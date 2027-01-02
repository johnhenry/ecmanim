// A ShaderMobject drawn by the WebGL renderer, in a real Chromium (#161).
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const W = 160, H = 90;
const html = `<!doctype html><script type="importmap">{"imports":{"mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs",
  "three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module">
import * as THREE from "three";
import * as E from "/src/browser-three.ts";
import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
import { Camera } from "/src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "/src/scene/three_d.ts";
Object.assign(window, { E, THREE });
/** Draw at each of the times, and give the pixels at the points, which are in scene units. */
window.look = (make, points, { times = [0], deep = false, background = "#000000" } = {}) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} });
  const camera = deep ? new ThreeDCamera({ pixelWidth: ${W}, pixelHeight: ${H}, phi: 1.2, theta: -1.2 }) : new Camera({ pixelWidth: ${W}, pixelHeight: ${H} });
  const r = new ThreeRenderer(THREE, { canvas, camera, background, antialias: false });
  let compiled = 0;
  const gl = r.renderer.getContext(), compile = gl.compileShader.bind(gl);
  gl.compileShader = (s) => { if (gl.getShaderSource(s).includes("ecmanim: source of")) compiled++; compile(s); };
  const mobs = make(E), all = times.map((time) => {
    r.render(mobs, 1 / 30, time);
    const ctx = Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} }).getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    return points.map(([x, y]) => [...ctx.getImageData(Math.round((x / camera.frameWidth + 0.5) * ${W}), Math.round((0.5 - y / camera.frameHeight) * ${H}), 1, 1).data]);
  });
  const left = r._shaders.size;
  r.render([]);
  const after = r._shaders.size;
  r.dispose();
  return { all, compiled, left, after };
};
window.ready = true;
</script>`;

test("ShaderMobject in the WebGL renderer", { timeout: 180_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const server = await startSourceServer({ "/index.html": { body: html, type: "text/html" } });
  try {
    const page = await b.browser.newPage();
    await page.goto(`${server.url}/index.html`);
    await page.waitForFunction("window.ready");
    const look = (code: string): Promise<any> => page.evaluate(`window.look(${code})`);
    const near = (got: number[], want: number[], what: string): void => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 3), `${what}: ${got}, not ${want}`);

    await t.test("vUv, vPoint, uTime and uResolution; compiled once", async () => {
      const r = await look(`(E) => [new E.ShaderMobject({ width: 8, height: 4, fragmentShader: \`
        uniform float uTime; uniform vec2 uResolution; varying vec2 vUv; varying vec3 vPoint;
        void main() { gl_FragColor = vec4(vUv.x, uTime, uResolution.x == ${W}.0 && vPoint.y > 0.0 ? 1.0 : 0.0, 1.0); }\` })],
        [[-2, 1], [2, -1], [5, 0]], { times: [0, 0.5, 1] }`);
      near(r.all[0][0], [65, 0, 255, 255], "left, top");
      near(r.all[1][1], [193, 128, 0, 255], "right, bottom, half a second");
      near(r.all[2][2], [0, 0, 0, 255], "beside it");
      assert.deepEqual([r.compiled, r.left, r.after], [1, 1, 0]);
    });

    await t.test("under what comes after it, over what comes before it, with its opacity", async () => {
      const shader = (x: number, o = 1) => `new E.ShaderMobject({ width: 3, height: 3, opacity: ${o}, fragmentShader: "void main(){ gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); }" }).shift([${x}, 0, 0])`;
      const square = (x: number) => `new E.Square({ sideLength: 1, fillOpacity: 1, fillColor: "#0000ff", strokeWidth: 0 }).shift([${x}, 0, 0])`;
      const r = await look(`(E) => [${shader(-4)}, ${square(-4)}, ${square(0)}, ${shader(0)}, ${shader(4, 0.5)}], [[-4, 0], [-5, 0], [0, 0], [4, 0]]`);
      [[0, 0, 255, 255], [255, 0, 0, 255], [255, 0, 0, 255], [128, 0, 0, 255]].forEach((want, i) => near(r.all[0][i], want, String(i)));
      near((await look(`(E) => [${shader(0, 0.5)}], [[0, 0]], { background: "#ffffff" }`)).all[0][0], [255, 128, 128, 255], "below everything, half");
      // Between two shapes, twice, with a cloud of dots, and by zIndex.
      const r2 = await look(`(E) => [new E.Square({ sideLength: 6, fillOpacity: 1, fillColor: "#00ff00", strokeWidth: 0 }), ${shader(0)}, ${square(0)},
        new E.DotCloud([[0, 0, 0], [1, 1, 0]], { radius: 0.2, color: "#ffffff" }), ${shader(1.2)}.setZIndex(-1)], [[0, 0], [0.4, 0.4], [1, 1], [-1, 0], [2, 0]]`);
      [[255, 255, 255, 255], [0, 0, 255, 255], [255, 255, 255, 255], [255, 0, 0, 255], [0, 255, 0, 255]].forEach((want, i) => near(r2.all[0][i], want, `layers ${i}`));
    });

    await t.test("in a 3D scene: by depth, and fixed in the frame", async () => {
      const r = await look(`(E) => [new E.ShaderMobject({ width: 2, height: 2, fragmentShader: "void main(){ gl_FragColor = vec4(0.0, 1.0, 0.0, 1.0); }" }),
        new E.ShaderMobject({ width: 1, height: 1, fragmentShader: "void main(){ gl_FragColor = vec4(1.0, 1.0, 0.0, 1.0); }" }).shift([5, 3, 0]).fixInFrame()], [[0, 0], [5, 3], [-5, 3]], { deep: true }`);
      [[0, 255, 0, 255], [255, 255, 0, 255], [0, 0, 0, 255]].forEach((want, i) => near(r.all[0][i], want, String(i)));
    });

    await t.test("clip planes, and no depth test", async () => {
      const green = `fragmentShader: "varying vec2 vUv; void main(){ gl_FragColor = vec4(0.0, vUv.x, 0.0, 1.0); }"`;
      const flat = (await look(`(E) => [new E.ShaderMobject({ width: 8, height: 4, ${green} }).setClipPlane([1, 0, 0], -1)], [[0, 0], [0.5, 1], [2, 0], [3.9, -1.5]]`)).all[0];
      [0, 0, 191, 251].forEach((g, i) => near(flat[i], [0, g, 0, 255], `2D ${i}`));
      const wall = `new E.Square({ sideLength: 20, fillOpacity: 1, fillColor: "#0000ff", strokeWidth: 0 }).shift([0, 0, 2])`;
      for (const [on, want] of [["", [0, 0, 255, 255]], [".deactivateDepthTest()", [0, 133, 0, 255]]] as const) {
        near((await look(`(E) => [new E.ShaderMobject({ width: 4, height: 4, ${green} })${on}, ${wall}], [[0, 0]], { deep: true }`)).all[0][0], [...want], `behind a wall${on}`);
      }
      const title = (await look(`(E) => [new E.ShaderMobject({ width: 2, height: 2, ${green} }).shift([5, 3, 0]).fixInFrame().setClipPlane([1, 0, 0], -5)], [[4.5, 3], [5.5, 3]], { deep: true }`)).all[0];
      near(title[0], [0, 0, 0, 255], "fixed, cut"); near(title[1], [0, 198, 0, 255], "fixed, left");
      const kept = await look(`(E) => [new E.ShaderMobject({ width: 4, height: 4, ${green} }).deactivateDepthTest().applyDepthTest(), ${wall}], [[0, 0]], { deep: true }`);
      near(kept.all[0][0], [0, 0, 255, 255], "the depth test is back");
    });

    await t.test("a mistake in the shader stops the scene and names the line", async () => {
      const said = await page.evaluate(`E.play(async (scene) => {
        scene.add(new E.ShaderMobject({ fragmentShader: "void main() {\\n  float a = 1.0;\\n  gl_FragColor = vec4(b);\\n}" }));
        await scene.wait(0.1);
      }, { canvas: Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} }), THREE, fps: 10 }).then(() => "nothing", (e) => e.message)`) as string;
      assert.match(said, /ShaderMobject\.fragmentShader does not compile:\nline 3: .*'b'.*undeclared identifier/);
      assert.match(said, /gl_FragColor = vec4\(b\);/);
    });

    await t.test("play() gives it the time of the scene, and a tracker moves a uniform", async () => {
      const seen = await page.evaluate(`(async () => {
        const canvas = Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} }), seen = [];
        const ctx = Object.assign(document.createElement("canvas"), { width: ${W}, height: ${H} }).getContext("2d");
        await E.play(async (scene) => {
          const k = new E.ValueTracker(0);
          scene.add(new E.ShaderMobject({ width: 20, height: 20, uniforms: { k }, fragmentShader: "uniform float uTime, k; void main(){ gl_FragColor = vec4(uTime, k, 0.0, 1.0); }" }));
          await scene.play(k.animate.setValue(1), { runTime: 0.5, rateFunc: (t) => t });
          ctx.drawImage(canvas, 0, 0); seen.push(...ctx.getImageData(5, 5, 1, 1).data);
        }, { canvas, THREE, fps: 10 });
        return seen;
      })()`) as number[];
      near(seen, [128, 255, 0, 255], "at the end");
    });
  } finally { await server.close(); await b.close(); }
});
