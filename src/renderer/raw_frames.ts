// Node Canvas readback and partial streaming. No movie-sized raw frame arrays:
// each renderer/worker has at most one encoder and one pending frame write.
import type { FrameHandler } from "../scene/Scene.ts";
import type { CanvasRenderer } from "./CanvasRenderer.ts";
import { existsSync } from "node:fs";
import { createFfmpegEncoder } from "./ffmpeg.ts";
import { backgroundRgb } from "../core/background.ts";

export function readRgbaFrame(ctx: any, width: number, height: number): Buffer {
  // data() flushes/consolidates @napi-rs/canvas's deferred draw recordings;
  // getImageData() alone retains old composite-layer snapshots indefinitely.
  // This is a zero-copy view, used only for its flush (no PNG encoding).
  // See canvas v0.1.100 src/lib.rs:data and src/ctx.rs:Context::flush.
  ctx.canvas.data();
  // canvas.data() exposes premultiplied Skia pixels; ffmpeg expects straight
  // alpha. getImageData matches the pixels the old PNG path delivered.
  const data = ctx.getImageData(0, 0, width, height).data;
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

/** Puts the pixels that are not opaque over the background colour, in place. */
export function flattenFrame(data: Uint8Array, background: any): void {
  let under: [number, number, number] | undefined;
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a === 255) continue;
    under ??= backgroundRgb(background);
    for (let c = 0; c < 3; c++) data[i - 3 + c] = Math.round((data[i - 3 + c] * a + under[c] * (255 - a)) / 255);
    data[i] = 255;
  }
}

/** One retained RGBA buffer, reused only when Scene proves a static hold.
 * Writes remain awaited one frame at a time, preserving encoder backpressure.
 * `flatten`: for a video without alpha, see flattenFrame(). */
export function createRgbaFrameHandler(
  renderer: CanvasRenderer, ctx: any, width: number, height: number,
  write: (frame: Buffer) => Promise<void>, enabled: () => boolean = () => true, flatten = false,
): FrameHandler {
  let previous: Buffer | undefined;
  const handler: FrameHandler = async (mobjects) => {
    if (!enabled()) return;
    renderer.renderScene(mobjects);
    previous = readRgbaFrame(ctx, width, height);
    if (flatten) flattenFrame(previous, renderer.camera.background);
    await write(previous);
  };
  handler.repeat = async (...args) => {
    if (!enabled()) return;
    if (previous) await write(previous);
    else await handler(...args);
  };
  return handler;
}

export function createPartialEncoder(options: any) {
  let activeIndex: number | string | undefined;
  let encoder: ReturnType<typeof createFfmpegEncoder> | undefined;
  let encoded = 0, reused = 0;
  async function finish() {
    if (encoder) {
      await encoder.finish();
      encoder = undefined;
      encoded++;
    }
  }
  return {
    get encoded() { return encoded; },
    get reused() { return reused; },
    async write(index: number | string, outPath: string, frame: Buffer) {
      if (index !== activeIndex) {
        await finish();
        activeIndex = index;
        // Recheck AFTER the preceding segment is committed: identical
        // consecutive segments may share a hash, as may concurrent workers.
        if (existsSync(outPath)) reused++;
        else encoder = createFfmpegEncoder({ ...options, outPath, inputFormat: "rgba" });
      }
      await encoder?.write(frame);
    },
    finish,
    async abort() { await encoder?.abort(); },
  };
}
