// Frames for a video without alpha are blended quickly and to the same bytes, and a gif says why it is opaque (#353).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { render } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { backgroundRgb } from "../src/core/background.ts";
import { flattenFrame } from "../src/renderer/raw_frames.ts";

/** One pixel after the other, as it was before the shortcuts. */
function plain(data: Uint8Array, background: string): void {
  const under = backgroundRgb(background);
  for (let i = 3; i < data.length; i += 4) {
    const a = data[i];
    if (a === 255) continue;
    for (let c = 0; c < 3; c++) data[i - 3 + c] = Math.round((data[i - 3 + c] * a + under[c] * (255 - a)) / 255);
    data[i] = 255;
  }
}

test("flattenFrame gives the bytes of the plain loop", () => {
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const alphas: Record<string, (i: number, n: number) => number> = {
    opaque: () => 255,
    empty: () => 0,
    mixed: () => (random() < 0.3 ? 255 : random() < 0.4 ? 0 : Math.floor(random() * 256)),
    "only the last pixel": (i, n) => (i === n - 1 ? 77 : 255),
    "only the first pixel": (i) => (i === 0 ? 0 : 255),
  };
  for (const [name, alpha] of Object.entries(alphas)) for (const background of ["#000000", "#ffffff", "rgba(12,200,99,0.25)", "transparent"]) {
    for (const n of [1, 7, 8, 9, 4000]) for (const offset of [0, 1, 4]) {
      const source = Uint8Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? alpha(i >> 2, n) : Math.floor(random() * 256)));
      // `offset` 1: a buffer that cannot be read a pixel at a time.
      const got = new Uint8Array(new ArrayBuffer(n * 4 + offset), offset);
      got.set(source);
      const want = source.slice();
      flattenFrame(got, background);
      plain(want, background);
      assert.deepEqual(Buffer.from(got), Buffer.from(want), `${name}, ${background}, ${n} pixels, offset ${offset}`);
    }
  }
});

test("frames with holes, and the warning", { timeout: 240_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-353-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "scenes.ts");
  writeFileSync(file, `
import { Scene, Square } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../src/node.ts", import.meta.url))).href)};
export class Hole extends Scene {
  async construct() {
    this.add(Object.assign(new Square({ sideLength: 2, fillOpacity: 1 }), { compositeOperation: "destination-out" }));
    await this.wait(0.2);
  }
}
export class Late extends Scene {
  async construct() {
    this.camera.background = "rgba(0,0,0,0)";
    this.add(new Square({ sideLength: 2, fillOpacity: 1 }));
    for (let i = 0; i < 4; i++) await this.wait(0.2 + i / 10);
  }
}
export class Plain extends Late {
  async construct() {
    this.add(new Square({ sideLength: 2, fillOpacity: 1 }));
    for (let i = 0; i < 4; i++) await this.wait(0.2 + i / 10);
  }
}
`);
  const scenes = await import(pathToFileURL(file).href);
  const base = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };

  await t.test("a hole cut in an opaque background shows the background", async () => {
    // The frame has alpha there, although its background is opaque.
    const still: any = await render(scenes.Hole, { ...base, background: "#2850c8", stillFrame: 0, output: join(dir, "hole.png") });
    const raw = execFileSync("ffmpeg", ["-v", "error", "-i", still.output, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
    assert.equal(raw[(45 * 160 + 80) * 4 + 3], 0);
    const res: any = await render(scenes.Hole, { ...base, background: "#2850c8", crf: 0, output: join(dir, "hole.mp4") });
    const data = execFileSync("ffmpeg", ["-v", "error", "-i", res.output, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
    const middle = (45 * 160 + 80) * 3;
    [0x28, 0x50, 0xc8].forEach((want, c) => assert.ok(Math.abs(data[middle + c] - want) <= 4, String([...data.subarray(middle, middle + 3)])));
  });

  let warnings: string[] = [];
  const warn = console.warn;
  const catching = async (run: () => Promise<any>) => {
    warnings = [];
    console.warn = (...args: any[]) => { warnings.push(args.join(" ")); };
    try { await run(); } finally { console.warn = warn; }
    return warnings.filter((w) => /became transparent/.test(w));
  };
  let n = 0;
  const out = (ext: string) => join(dir, String(++n), `v.${ext}`);

  await t.test("a gif whose background becomes transparent inside construct()", async () => {
    const text = "warning: the background became transparent inside construct(); give it to the render for a transparent gif.";
    const gif = { ...base, format: "gif" };
    const cached = out("gif");
    assert.deepEqual(await catching(() => render(scenes.Late, { ...gif, output: cached })), [text]);
    assert.deepEqual(await catching(() => render(scenes.Late, { ...gif, output: cached })), [text], "from the cache");
    assert.deepEqual(await catching(() => render(scenes.Late, { ...gif, disableCaching: true, output: out("gif") })), [text]);
    assert.deepEqual(await catching(async () => assert.equal((await renderParallel(file, "Late", { ...gif, workers: 2, outPath: out("gif") })).workers, 2)), [text]);
    // Nothing to say.
    assert.deepEqual(await catching(() => render(scenes.Late, { ...gif, background: "rgba(0,0,0,0)", output: out("gif") })), []);
    assert.deepEqual(await catching(() => render(scenes.Plain, { ...gif, output: out("gif") })), []);
    assert.deepEqual(await catching(() => render(scenes.Late, { ...base, format: "mp4", output: out("mp4") })), []);
  });
});
