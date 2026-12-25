// Transparent output keeps its alpha: 3D scenes, and the steps that encode the video again (#344).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyWatermark, render, Circle, Cube, Scene, Sphere, Square, Text, ThreeDCamera, ThreeDScene } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { ffmpegHasDrawtext } from "../src/core/watermark.ts";
import { backgroundAlpha } from "../src/core/background.ts";
import { ZBuffer } from "../src/renderer/zbuffer.ts";

const W = 160, H = 90, CLEAR = "rgba(0,0,0,0)";
const base = { pixelWidth: W, pixelHeight: H, fps: 10, verbose: false };
const ffmpeg = (...args: string[]): Buffer => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
/** All frames as straight-alpha RGBA. */
const rgba = (file: string) => ffmpeg(...(file.endsWith(".webm") ? ["-c:v", "libvpx-vp9"] : []), "-i", file, "-f", "rawvideo", "-pix_fmt", "rgba", "-");
const firstFrame = (data: Buffer) => data.subarray(0, W * H * 4);
const count = (data: Buffer, test: (r: number, g: number, b: number, a: number) => boolean) => {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (test(data[i], data[i + 1], data[i + 2], data[i + 3])) n++;
  return n;
};
/** The largest difference between `clear` put over a grey of `under` and `on`, which was drawn on that grey. */
function overDifference(clear: Buffer, on: Buffer, under: number): number {
  let most = 0;
  for (let i = 0; i < clear.length; i += 4) {
    const a = clear[i + 3] / 255;
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(clear[i + c] * a + under * (1 - a) - on[i + c]));
  }
  return most;
}

class Solids extends ThreeDScene {
  async construct() {
    this.setCameraOrientation({ phi: 1.1, theta: 0.7 });
    const label = new Text("3D").shift([-4, 2, 0]);
    this.addFixedInFrameMobjects(label);
    this.add(new Sphere({ radius: 1 }).shift([-2, 0, 0]), new Cube({ fillOpacity: 0.5 } as any).shift([1.5, 0, 0]), new Cube({ fillOpacity: 0.4 } as any).shift([2.2, 0.5, 0]));
    await this.wait(0.2);
  }
}

test("a 3D frame put over white and over black is the scene drawn on white and on black", { timeout: 240_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-344-"));
  try {
    for (const superSample of [1, 3]) {
      const draw = async (background: string, name: string) => rgba(((await render(Solids, {
        ...base, background, stillFrame: 0, output: join(dir, `${name}${superSample}.png`),
        camera: new ThreeDCamera({ pixelWidth: W, pixelHeight: H, background, superSample } as any),
      })) as any).output);
      const clear = await draw(CLEAR, "clear"), white = await draw("#ffffff", "white"), black = await draw("#000000", "black");
      assert.ok(count(clear, (r, g, b, a) => a === 0) > W * H / 2, "most of the frame is empty");
      assert.ok(count(clear, (r, g, b, a) => a === 255) > 100, "the sphere is solid");
      assert.ok(count(clear, (r, g, b, a) => a > 60 && a < 200) > 100, "the cubes are half transparent");
      assert.equal(count(white, (r, g, b, a) => a !== 255) + count(black, (r, g, b, a) => a !== 255), 0);
      // 8-bit rounding, once per layer. A dark fringe on white would be far more.
      const onWhite = overDifference(clear, white, 255), onBlack = overDifference(clear, black, 0);
      assert.ok(onWhite <= 4 && onBlack <= 4, `superSample ${superSample}: white ${onWhite}, black ${onBlack}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The two steps that write pixels, as they were before alpha: an opaque frame has to stay the same to the bit.
class OpaqueBuffer extends ZBuffer {
  _blend(idx: number, r: number, g: number, b: number, a: number): void {
    const j = idx * 4, c = this.color, ia = 1 - a;
    if (a >= 0.999) { c[j] = r; c[j + 1] = g; c[j + 2] = b; } else {
      c[j] = r * a + c[j] * ia; c[j + 1] = g * a + c[j + 1] * ia; c[j + 2] = b * a + c[j + 2] * ia;
    }
    c[j + 3] = 255;
  }
  blitTo(ctx: any): void {
    const { logicalWidth: lw, logicalHeight: lh, superSample: s, color } = this, n = s * s;
    const img = ctx.createImageData(lw, lh);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let sy = 0; sy < s; sy++) for (let sx = 0; sx < s; sx++) sum += color[((y * s + sy) * this.width + x * s + sx) * 4 + c];
      img.data[(y * lw + x) * 4 + c] = sum / n;
    }
    ctx.putImageData(img, 0, 0);
  }
}

test("an opaque frame of the depth buffer stays the same to the bit", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const superSample of [1, 2, 3]) {
    const shapes = Array.from({ length: 60 }, () => ({
      points: Array.from({ length: 3 }, () => ({ x: random() * 60 - 5, y: random() * 60 - 5, z: random(), r: random() * 255, g: random() * 255, b: random() * 255 })),
      color: [random() * 255, random() * 255, random() * 255], alpha: random() < 0.3 ? 1 : random(),
    }));
    const [now, before] = [new ZBuffer(50, 50, superSample), new OpaqueBuffer(50, 50, superSample)].map((zb) => {
      let image: any;
      zb.clear(17, 34, 51);
      shapes.forEach(({ points: [a, b, c], color, alpha }, i) => {
        if (i % 3 === 0) zb.triangle(a, b, c, color, alpha);
        else if (i % 3 === 1) zb.triangleGouraud(a, b, c, alpha);
        else zb.line(a, b, 1, color, alpha);
      });
      zb.blitTo({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (img: any) => { image = img.data; } } as any);
      return Buffer.from(image);
    });
    assert.ok(now.equals(before), `superSample ${superSample}`);
  }
});

test("backgroundAlpha", () => {
  for (const [color, alpha] of [["#000000", 1], ["RED", 1], ["transparent", 0], [CLEAR, 0], ["#00000000", 0], ["rgba(1,2,3,0.5)", 0.5], [undefined, 1], ["nonsense", 1]] as Array<[any, number]>) {
    assert.equal(backgroundAlpha(color), alpha, String(color));
  }
});

class Flat extends Scene {
  async construct() {
    this.nextSection("only");
    const s = new Square({ fillOpacity: 1 } as any);
    this.add(s, new Circle({ fillOpacity: 0.8 } as any).shift([3, 0, 0]));
    await this.play(s.animate.shift([-1, 0, 0]), { runTime: 0.4 } as any);
  }
}

const covered = (data: Buffer) => count(data, (r, g, b, a) => a > 128);

test("watermark and section files keep the alpha", { timeout: 240_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-344-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mark = join(dir, "mark.png");
  ffmpeg("-f", "lavfi", "-i", "color=red:size=20x20", "-frames:v", "1", mark);
  const watermark = { image: mark, opacity: 1, margin: 5 };

  for (const [ext, options] of [["mov", { transparent: true }], ["webm", { format: "webm" }]] as Array<[string, any]>) {
    await t.test(ext, async () => {
      const opts = { ...base, ...options, background: CLEAR };
      const plain = rgba(((await render(Flat, { ...opts, output: join(dir, ext, "plain", `v.${ext}`) })) as any).output);
      assert.ok(covered(plain) > 0 && covered(plain) < plain.length / 8);

      const marked = rgba(((await render(Flat, { ...opts, watermark, saveSections: true, output: join(dir, ext, "marked", `v.${ext}`) })) as any).output);
      assert.equal(marked.length, plain.length);
      // The mark lies on the empty corner and is visible itself.
      const added = (covered(marked) - covered(plain)) / (plain.length / (W * H * 4));
      assert.ok(Math.abs(added - 400) <= 40, `${added} pixels per frame`);
      const corner = ((H - 15) * W + (W - 15)) * 4;
      assert.ok(marked[corner] > 200 && marked[corner + 1] < 60 && marked[corner + 3] > 240, String([...marked.subarray(corner, corner + 4)]));

      const section = rgba(join(dir, ext, "marked", "sections", `v_0000.${ext}`));
      assert.equal(section.length, plain.length);
      assert.ok(Math.abs(covered(section) - covered(plain)) <= covered(plain) * 0.02, "section");
    });
  }

  await t.test("with workers", async () => {
    const res = await renderParallel(fileURLToPath(new URL("./fixtures/workers-options-scene.ts", import.meta.url)), "Sized", { ...base, transparent: true, background: CLEAR, watermark, workers: 2, outPath: join(dir, "two", "v.mov") });
    assert.equal(res.workers, 2);
    const frame = firstFrame(rgba(res.outPath));
    assert.ok(count(frame, (r, g, b, a) => a < 10) > W * H / 2 && count(frame, (r, g, b, a) => a > 240) >= 300);
  });

  await t.test("a text watermark", { skip: !(await ffmpegHasDrawtext()) }, async () => {
    const file = join(dir, "mov", "plain", "v.mov");
    const before = covered(rgba(file));
    await applyWatermark(file, { text: "MARK", fontSize: 16, opacity: 1, margin: 5 }, { transparent: true });
    const after = rgba(file);
    assert.ok(covered(after) > before, "the text is visible on the empty background");
    assert.ok(covered(after) < after.length / 8);
  });

  await t.test("an opaque video is encoded as before", async () => {
    const codec = (file: string) => execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file], { encoding: "utf8" }).trim();
    const res: any = await render(Flat, { ...base, watermark, saveSections: true, output: join(dir, "opaque", "v.mp4") });
    assert.equal(codec(res.output), "h264");
    assert.equal(codec(join(dir, "opaque", "sections", "v_0000.mp4")), "h264");
  });
});
