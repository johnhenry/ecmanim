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

const LITTLE_ENDIAN = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;

/** The straight-alpha pixel at byte `i`, put over an opaque colour. */
function blendPixel(data: Uint8Array, i: number, under: [number, number, number]): void {
  const a = data[i + 3];
  for (let c = 0; c < 3; c++) data[i + c] = Math.round((data[i + c] * a + under[c] * (255 - a)) / 255);
  data[i + 3] = 255;
}

/**
 * Puts the pixels that are not opaque over the background colour, in place.
 * The frame is what counts, not the background: a mobject with
 * `compositeOperation: "destination-out"` cuts a hole in an opaque one, and a
 * blur of the whole frame fades at its edges.
 */
export function flattenFrame(data: Uint8Array, background: any): void {
  if (!LITTLE_ENDIAN || data.byteOffset % 4 !== 0) {
    const under = backgroundRgb(background);
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] !== 255) blendPixel(data, i, under);
    return;
  }
  // A pixel at a time; its alpha is the high byte.
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  const n = pixels.length;
  let i = 0;
  // Most frames are opaque: find that out eight pixels at a time.
  while (i + 8 <= n && (pixels[i] & pixels[i + 1] & pixels[i + 2] & pixels[i + 3]
    & pixels[i + 4] & pixels[i + 5] & pixels[i + 6] & pixels[i + 7]) >>> 24 === 255) i += 8;
  if (i === n) return;
  const under = backgroundRgb(background);
  const empty = (0xff000000 | (under[2] << 16) | (under[1] << 8) | under[0]) >>> 0;
  for (; i < n; i++) {
    const alpha = pixels[i] >>> 24;
    if (alpha === 0) pixels[i] = empty;
    else if (alpha !== 255) blendPixel(data, i * 4, under);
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
