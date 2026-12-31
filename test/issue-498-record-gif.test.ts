// recordGif() keeps transparency, and writes an opaque scene as it did before (#498).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as gifenc from "gifenc";
import { recordGif } from "../src/browser.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const lib: any = (gifenc as any).GIFEncoder ? gifenc : (gifenc as any).default;
const size = { pixelWidth: 80, pixelHeight: 45, fps: 12 };
const dot = () => new Circle({ radius: 2, fillOpacity: 1, color: "#ff8900" });
const scene = async (s: any) => { s.add(dot()); await s.wait(0.25); };

/** What each frame says about itself: what happens to it when it is over, and whether it has a clear entry. */
function controls(bytes: Uint8Array): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < bytes.length - 8; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) out.push([bytes[i + 3] >> 2 & 7, bytes[i + 3] & 1]);
  return out;
}

test("recordGif() with a clear background, and with an opaque one", async (t) => {
  const mod = await loadNapiCanvas();
  if (!mod) return t.skip("@napi-rs/canvas unavailable");
  const record = async (options: any) => new Uint8Array(await (await recordGif(scene, { ...size, ...options, canvas: mod.createCanvas(8, 8) as any })).arrayBuffer());

  assert.deepEqual(controls(await record({ background: "rgba(0,0,0,0)" })), [[2, 1], [2, 1], [2, 1]]);

  // The opaque one, byte for byte as it was written before.
  const ctx: any = mod.createCanvas(80, 45).getContext("2d"), gif = lib.GIFEncoder();
  new CanvasRenderer(ctx, new Camera({ pixelWidth: 80, pixelHeight: 45, background: "#102030" })).renderScene([dot()]);
  const data = ctx.getImageData(0, 0, 80, 45).data;
  for (let i = 0; i < 3; i++) {
    const palette = lib.quantize(data, 256);
    gif.writeFrame(lib.applyPalette(data, palette), 80, 45, { palette, delay: Math.round(1000 / 12) });
  }
  gif.finish();
  assert.deepEqual(await record({ background: "#102030" }), new Uint8Array(gif.bytes()));
});
