// What the encoders take: frames of RGBA bytes. This file imports nothing, so
// that a page without a bundler can load the GIF encoder with only gifenc mapped.

/** Accepted pixel buffers: RGBA bytes, row-major, top-left origin. */
export type RgbaBytes = Uint8Array | Uint8ClampedArray;

export function checkFrame(rgba: RgbaBytes, width: number, height: number): void {
  const want = width * height * 4;
  if (rgba.length !== want) {
    throw new Error(`addFrame(): expected ${want} bytes (${width}x${height} RGBA), got ${rgba.length}`);
  }
}

export function checkDims(width: number, height: number): void {
  for (const [k, v] of [["width", width], ["height", height]] as const) {
    if (!Number.isInteger(v) || v < 1 || v > 0x7fffffff) throw new Error(`${k} must be a positive integer, got ${v}`);
  }
}
