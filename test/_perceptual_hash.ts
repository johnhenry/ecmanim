// Perceptual hash shared by the measure-compare fixtures and the parity
// corpus records (#178). Moved here from examples/measure-compare/publish.ts,
// which re-exports both names.

/** 16x16 average hash of an RGBA image as 64 hex digits (the #178 "perceptual hash"; compare by Hamming distance). */
export function averageHash(data: Uint8ClampedArray, width: number, height: number): string {
  const N = 16;
  const cells: number[] = [];
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    let sum = 0, n = 0;
    for (let y = Math.floor(cy * height / N); y < Math.floor((cy + 1) * height / N); y++) for (let x = Math.floor(cx * width / N); x < Math.floor((cx + 1) * width / N); x++) {
      const i = (y * width + x) * 4; sum += (data[i] + data[i + 1] + data[i + 2]) / 3; n++;
    }
    cells.push(n ? sum / n : 0);
  }
  const mean = cells.reduce((a, b) => a + b, 0) / cells.length;
  let hex = "";
  for (let i = 0; i < cells.length; i += 4) hex += ((cells[i] > mean ? 8 : 0) | (cells[i + 1] > mean ? 4 : 0) | (cells[i + 2] > mean ? 2 : 0) | (cells[i + 3] > mean ? 1 : 0)).toString(16);
  return hex;
}

/** Number of differing bits between two hashes from {@link averageHash}. */
export const hamming = (a: string, b: string): number => {
  let d = 0;
  for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
};
