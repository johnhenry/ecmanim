// Two fractals drawn by a fragment shader, as in ManimGL's examples: Mandelbrot's, with a zoom, and
// Newton's for z^3 = 1, whose roots turn. ShaderMobject needs a GPU, so this goes through renderGL().
//
// Needs `npm run build` first, and a Chrome with a CDP address (MANIM_CDP_URL or http://localhost:9222).
//
// Run: node examples/shaders.ts   ->   examples/out/shaders.mp4

import { renderGL } from "../src/node.ts";
import { probeCDP } from "../src/renderer/cdp.ts";

const cdpUrl = process.env.MANIM_CDP_URL ?? "http://localhost:9222";
if (!(await probeCDP(cdpUrl))) {
  console.log(`No Chrome with CDP at ${cdpUrl}; a ShaderMobject needs one. Skipping.`);
  process.exit(0);
}

const res = await renderGL({
  sceneModule: "examples/scenes/shaders-scene.ts",
  sceneExport: "default",
  root: process.cwd(),
  cdpUrl,
  output: "examples/out/shaders.mp4",
  format: "mp4",
  quality: "medium",
  fps: 30,
  capture: "webcodecs", // one picture for each frame, also where the shaders are slow
});
console.log(`GL render (${res.renderer}) -> ${res.output} (${res.bytes} bytes)`);
