// Shadows and EnvironmentLight in the WebGL renderer, in a real Chromium (#180).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import { EnvironmentLight, PointLight, SunLight } from "../src/index.ts";

test("the options are checked, copied and animated", () => {
  const sun = new SunLight({ castShadow: true, shadowStrength: 0.2, shadowMapSize: 512 }), to = sun.copy();
  to.shadowStrength = 0.6;
  assert.deepEqual([to.castShadow, to.shadowMapSize, sun.copy().interpolate(sun, to, 0.5).shadowStrength], [true, 512, 0.4]);
  assert.equal(new PointLight().castShadow, false);
  for (const bad of [{ shadowStrength: 2 }, { shadowStrength: -1 }, { shadowMapSize: 0 }, { shadowMapSize: NaN }]) assert.throws(() => new SunLight(bad), /SunLight: shadow/);
  const image = { width: 2, height: 1 }, light = new EnvironmentLight({ image, rotation: 1, intensity: 2 });
  assert.equal(light.copy().image, image);
  assert.equal(light.copy().interpolate(light, light.copy().setRotation(3), 0.5).rotation, 2);
  for (const bad of [undefined, {}, { image: "room.jpg" }]) assert.throws(() => new EnvironmentLight(bad as any), /image must be/);
});

const W = 320, H = 180;
const html = `<!doctype html><script type="importmap">{"imports":{"mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs",
  "three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script><script type="module">
import * as THREE from "three";
import * as E from "/src/browser-three.ts";
import { ThreeRenderer } from "/src/renderer/ThreeRenderer.ts";
import { ThreeDCamera } from "/src/scene/three_d.ts";
Object.assign(window, { E, THREE });
window.start = (view = { phi: 0, theta: -Math.PI / 2 }, w = ${W}, h = ${H}) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const camera = new ThreeDCamera({ pixelWidth: w, pixelHeight: h, ...view });
  const r = new ThreeRenderer(THREE, { canvas, camera, background: "#000000", antialias: w > 400, lit: true });
  const draw = (mobs) => {
    r.render(mobs);
    const ctx = Object.assign(document.createElement("canvas"), { width: w, height: h }).getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    return ctx;
  };
  /** The mean of 7 x 7 pixels about a point of the plane z = 0, seen from above. */
  const at = (ctx, x, y) => {
    const d = ctx.getImageData(Math.round((x / camera.frameWidth + 0.5) * w) - 3, Math.round((0.5 - y / camera.frameHeight) * h) - 3, 7, 7).data;
    return [0, 1, 2].map((c) => { let sum = 0; for (let i = c; i < d.length; i += 4) sum += d[i]; return Math.round(sum / 49); });
  };
  return { r, canvas, draw, at };
};
window.flat = (side, at, more = {}) => new E.Square({ sideLength: side, fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, ...more }).shift(at);
window.look = (make, points) => { const { r, draw, at } = start(), ctx = draw(make(E)); const out = points.map(([x, y]) => at(ctx, x, y)); r.dispose(); return out; };
window.ready = true;
</script>`;

test("shadows and EnvironmentLight in the WebGL renderer", { timeout: 180_000 }, async (t) => {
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
    const run = (code: string): Promise<any> => page.evaluate(code);
    const near = (got: number[], want: number[], what: string, by = 4): void => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= by), `${what}: ${got}, not ${want}`);
    const same = (v: number): number[] => [v, v, v];
    // A floor, and a small square 2 above it. In a light that comes from the left at 45 degrees its shadow is 2 to the right.
    const scene = (light: string, more = "{}"): string => `(E) => [${light}, flat(14, [0, 0, 0]), flat(1.4, [-2, 0, 2], ${more})]`;
    const sun = (more = ""): string => `new E.SunLight({ direction: [1, 0, -1], intensity: 3, ${more} })`;
    const points = "[[0, 0], [3, 0], [0, 2], [-2.2, 0]]";

    await t.test("a sun, a point and a spot: the shadow is where the light does not get", async () => {
      const without = await run(`look(${scene(sun())}, ${points})`);
      assert.ok(without[0][0] > 120, `lit: ${without[0]}`);
      near(without[0], without[1], "no shadow without castShadow");
      const lit = await run(`look(${scene(sun("castShadow: true"))}, ${points})`);
      near(lit[0], same(0), "in the shadow");
      for (const i of [1, 2, 3]) near(lit[i], without[i], `beside it, ${i}`);
      near((await run(`look(${scene(sun("castShadow: true, shadowStrength: 0.5"))}, ${points})`))[0], without[0].map((v: number) => v / 2), "half as strong");
      for (const light of ["PointLight({ position: [-4, 0, 4], intensity: 60,", "SpotLight({ position: [-4, 0, 4], lookAt: [0, 0, 0], angle: 1.2, intensity: 60,", "SpotLight({ position: [-4, 0, 4], lookAt: [0, 0, 0], angle: Math.PI / 2, intensity: 60,"]) {
        const [off, on] = [await run(`look(${scene(`new E.${light} })`)}, ${points})`), await run(`look(${scene(`new E.${light} castShadow: true })`)}, ${points})`)];
        assert.ok(off[0][0] > 40, `${light}: ${off[0]}`);
        near(on[0], same(0), `${light} in the shadow`);
        for (const i of [1, 2, 3]) near(on[i], off[i], `${light} beside it, ${i}`);
      }
    });

    await t.test("half transparent: half a shadow; a mesh throws one; what is fixed does not", async () => {
      const lit = (await run(`look(${scene(sun())}, ${points})`))[0];
      near((await run(`look(${scene(sun("castShadow: true"), "{ fillOpacity: 0.5 }")}, ${points})`))[0], lit.map((v: number) => v / 2), "half", 14);
      const mesh = `new E.Mesh3D([[-2.7, -0.7, 2], [-1.3, -0.7, 2], [-1.3, 0.7, 2], [-2.7, 0.7, 2]], [[0, 1, 2, 3]])`;
      const [shade, beside] = await run(`look((E) => [${sun("castShadow: true")}, flat(14, [0, 0, 0]), ${mesh}], ${points})`);
      near(shade, same(0), "mesh"); near(beside, lit, "beside the mesh");
      const fixed = await run(`look((E) => [${sun("castShadow: true")}, flat(14, [0, 0, 0]), flat(1.4, [-2, 0, 2]).fixInFrame()], ${points})`);
      near(fixed[0], lit, "fixed in the frame");
    });

    await t.test("no shape shades itself, whichever way its faces point", async () => {
      const spots = "[[0, 0], [-1, 0.5], [-1.5, -1], [0.6, 1]]";
      for (const [name, shape] of [["floor", "flat(8, [0, 0, 0])"], ["turned over", "flat(8, [0, 0, 0]).rotate(Math.PI, { axis: [1, 0, 0] })"], ["ball", "new E.Sphere({ radius: 3, resolution: [40, 40] })"]]) {
        const [off, on] = [await run(`look((E) => [${sun()}, ${shape}], ${spots})`), await run(`look((E) => [${sun("castShadow: true")}, ${shape}], ${spots})`)];
        on.forEach((v: number[], i: number) => near(v, off[i], `${name} ${i}`));
      }
    });

    await t.test("the maps are kept from frame to frame, and given back", async () => {
      const r = await run(`(() => {
        const { r, draw } = start(), light = ${sun("castShadow: true")}, mobs = [light, flat(14, [0, 0, 0]), flat(1, [0, 0, 1])], maps = new Set(), programs = [];
        for (let i = 0; i < 4; i++) { draw(mobs); maps.add([...r._shadows.maps.values()][0].shadow.map); programs.push(r.renderer.info.programs.length); }
        draw(mobs.slice(1));
        const left = r._shadows.maps.size, count = () => r.renderer.info.memory.textures, textures = count();
        draw(mobs); const more = count() - textures; draw(mobs.slice(1)); // three keeps an empty one
        setTimeout(() => r.dispose());
        return { maps: maps.size, programs: new Set(programs).size, left, more: more > 0, grown: count() - textures };
      })()`);
      assert.deepEqual(r, { maps: 1, programs: 1, left: 0, more: true, grown: 0 });
    });

    await t.test("EnvironmentLight: metal mirrors the picture, turned as it says", async () => {
      // From the left: red, green, blue, yellow. White at the top. +x is in the middle, between green and blue.
      const r = await run(`(() => {
        const image = Object.assign(document.createElement("canvas"), { width: 512, height: 256 }), c = image.getContext("2d");
        ["#ff0000", "#00ff00", "#0000ff", "#ffff00"].forEach((color, i) => { c.fillStyle = color; c.fillRect(i * 128, 0, 128, 256); });
        c.fillStyle = "#ffffff"; c.fillRect(0, 0, 512, 50);
        // Seen from above, a mirror that is tilted by 45 degrees to one side shows what is there.
        const mirror = (angle) => flat(3, [0, 0, 0]).setMaterial({ metalness: 1, roughness: 0 }).rotate(Math.PI / 4, { axis: [-Math.sin(angle), Math.cos(angle), 0] });
        const see = (light, mob) => look(() => [light, mob], [[0, 0]])[0], env = (o = {}) => new E.EnvironmentLight({ image, ...o }), q = Math.PI / 4;
        const { r, draw, at } = start();
        draw([env(), mirror(q)]); draw([mirror(q)]);
        const left = r.scene.environment;
        r.dispose();
        return { around: [1, 3, 5, 7].map((k) => see(env(), mirror(k * q))), turned: see(env({ rotation: Math.PI / 2 }), mirror(q)),
          top: see(env(), flat(3, [0, 0, 0]).setMaterial({ metalness: 1, roughness: 0 })), half: see(env({ intensity: 0.5 }), mirror(q)), left,
          texture: see(new E.EnvironmentLight({ image: new THREE.CanvasTexture(image) }), mirror(q)) };
      })()`);
      // +x+y is to the left of the middle, seen from inside: green. Then, counterclockwise: red, yellow, blue.
      [[0, 255, 0], [255, 0, 0], [255, 255, 0], [0, 0, 255]].forEach((want, i) => near(r.around[i], want, `direction ${i}`, 12));
      near(r.turned, [0, 0, 255], "a quarter turn", 12);
      near(r.top, [255, 255, 255], "top", 12);
      near(r.half, [0, 128, 0], "half as bright", 8);
      near(r.texture, [0, 255, 0], "a texture of three", 12);
      assert.equal(r.left, null);
    });

    if (process.env.PICTURES) for (const [name, on] of [["without", false], ["with", true]] as const) {
      const url = await run(`(() => {
        const { draw, canvas } = start({ phi: 1.1, theta: -1.1 }, 800, 450);
        const image = Object.assign(document.createElement("canvas"), { width: 1024, height: 512 }), c = image.getContext("2d");
        const g = c.createLinearGradient(0, 0, 0, 512);
        [[0, "#cfe6ff"], [0.5, "#ffe7c4"], [0.52, "#4a4036"], [1, "#1c1815"]].forEach(([at, color]) => g.addColorStop(at, color));
        c.fillStyle = g; c.fillRect(0, 0, 1024, 512);
        c.fillStyle = "#222233"; for (let i = 0; i < 8; i++) c.fillRect(i * 128 + 20, 170, 50, 90);
        const ball = (x, y, color) => new E.Sphere({ radius: 1, resolution: [48, 48], fillColor: color, fillOpacity: 1, strokeWidth: 0 }).shift([x, y, 1]);
        draw([new E.SunLight({ direction: [1, 0.6, -1.4], intensity: 2, castShadow: ${on} }), ${on} ? new E.EnvironmentLight({ image, intensity: 0.7 }) : new E.AmbientLight({ intensity: 1 }),
          flat(12, [0, 0, 0], { fillColor: "#8899aa" }), new E.Cube({ sideLength: 1.6, fillColor: "#58C4DD", fillOpacity: 1, strokeWidth: 0 }).shift([-2.6, 1, 0.8]),
          ball(0, 0, "#FC6255"), ball(2.6, -0.6, "#ffffff").setMaterial({ metalness: 1, roughness: 0.05 })]);
        return canvas.toDataURL();
      })()`);
      writeFileSync(join(process.env.PICTURES, `shadows-${name}.png`), Buffer.from(url.split(",")[1], "base64"));
    }
  } finally {
    await b.close();
    server.close();
  }
});
