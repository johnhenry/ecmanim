// Animated GIF encoder: a thin wrapper over `gifenc` (MIT, already a
// dependency) with the same RGBA-in / Uint8Array-out streaming interface as the
// APNG and ZIP encoders. gifenc is loaded lazily because it ships as CJS and
// the unbundled browser demos must not need a bare specifier at import time.

import { checkDims, checkFrame, type RgbaBytes } from "./frame.ts";

export interface GifOptions {
  width: number;
  height: number;
  fps?: number;
  /** Default per-frame delay in ms (wins over fps). Default 100. */
  defaultDelayMs?: number;
  /** Per-frame palette size cap, 2-256 (default 256). */
  maxColors?: number;
  /** Loop count; 0 (default) = forever. */
  loops?: number;
}

async function loadGifenc(): Promise<any> {
  const pkg: any = await import("gifenc").catch((cause) => {
    throw new Error('The GIF encoder needs the "gifenc" package. A page without a bundler finds it through its import map: {"imports": {"gifenc": "<URL of gifenc.esm.js>"}}.', { cause });
  });
  return pkg.GIFEncoder ? pkg : (pkg.default ?? pkg);
}

export class GifEncoder {
  private done = false;
  /** The frame before the next one: how it is taken away depends on whether that one is clear somewhere. */
  private waiting: { index: Uint8Array; palette: number[][]; clear: number; delay: number } | null = null;
  private n = 0;
  private readonly gif: any;
  private readonly lib: any;
  private readonly o: Required<Omit<GifOptions, "fps">>;
  private constructor(gif: any, lib: any, o: Required<Omit<GifOptions, "fps">>) {
    this.gif = gif; this.lib = lib; this.o = o;
  }

  static async create(opts: GifOptions): Promise<GifEncoder> {
    checkDims(opts.width, opts.height);
    const lib = await loadGifenc();
    if (typeof lib.GIFEncoder !== "function") throw new Error("GifEncoder: the 'gifenc' package is unavailable");
    return new GifEncoder(lib.GIFEncoder(), lib, {
      width: opts.width, height: opts.height,
      defaultDelayMs: opts.defaultDelayMs ?? (opts.fps && opts.fps > 0 ? 1000 / opts.fps : 100),
      maxColors: Math.max(2, Math.min(256, opts.maxColors ?? 256)),
      loops: opts.loops ?? 0,
    });
  }

  get frameCount(): number { return this.n; }

  addFrame(rgba: RgbaBytes, delayMs?: number): void {
    if (this.done) throw new Error("GifEncoder: already finished");
    checkFrame(rgba, this.o.width, this.o.height);
    const data = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const next = { ...this.indexed(data), delay: delayMs ?? this.o.defaultDelayMs };
    this.write(next.clear >= 0);
    this.waiting = next;
    this.n++;
  }

  /** A pixel is opaque from an alpha of 50 % up, in its own colour, or clear, as in ffmpeg. `clear` is the place of the clear entry in the palette, -1 without one. */
  private indexed(data: Uint8Array): { index: Uint8Array; palette: number[][]; clear: number } {
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) opaque++;
    if (opaque * 4 === data.length) {
      const palette = this.lib.quantize(data, this.o.maxColors);
      return { index: this.lib.applyPalette(data, palette), palette, clear: -1 };
    }
    // The colours of the opaque pixels only, and one entry for the clear ones.
    const seen = new Uint8Array(opaque * 4);
    for (let i = 0, at = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      seen[at++] = data[i]; seen[at++] = data[i + 1]; seen[at++] = data[i + 2]; seen[at++] = 255;
    }
    const colors: number[][] = opaque ? this.lib.quantize(seen, this.o.maxColors - 1) : [];
    const found: Uint8Array = opaque ? this.lib.applyPalette(seen, colors) : new Uint8Array(0);
    const clear = colors.length, index = new Uint8Array(data.length / 4).fill(clear);
    for (let i = 0, at = 0; i < index.length; i++) if (data[i * 4 + 3] >= 128) index[i] = found[at++];
    return { index, palette: [...colors, [0, 0, 0]], clear };
  }

  /** Write the frame that waits. It is cleared away when it or the next one is clear somewhere, else it would show through. */
  private write(nextIsClear: boolean): void {
    const f = this.waiting;
    if (!f) return;
    this.waiting = null;
    // gifenc writes the loop extension on the first frame only; `repeat` -1 = no loop.
    this.gif.writeFrame(f.index, this.o.width, this.o.height, {
      palette: f.palette, delay: f.delay, repeat: this.o.loops === 0 ? 0 : this.o.loops,
      ...(f.clear >= 0 ? { transparent: true, transparentIndex: f.clear } : {}),
      ...(f.clear >= 0 || nextIsClear ? { dispose: 2 } : {}),
    });
  }

  finish(): Uint8Array {
    if (this.done) throw new Error("GifEncoder: already finished");
    if (this.n === 0) throw new Error("GifEncoder: no frames added");
    this.done = true;
    this.write(false);
    this.gif.finish();
    return this.gif.bytes() as Uint8Array;
  }
}
