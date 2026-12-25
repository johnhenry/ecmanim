// One table of quality presets for every backend, and a warning for a name that is not in it (#282).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { QUALITIES, constants } from "../src/index.ts";
import { QUALITY_PRESETS, Scene, Square, renderStill, resolveConfig, withConfig } from "../src/node.ts";
import { resolveGLDims } from "../src/node-gl.ts";
import { Player } from "../src/player.ts";

const size = ({ pixelWidth, pixelHeight, fps }: any) => ({ pixelWidth, pixelHeight, fps });

function warnings(run: () => void): string[] {
  const seen: string[] = [], warn = console.warn;
  console.warn = (...args: any[]) => { seen.push(args.join(" ")); };
  try { run(); } finally { console.warn = warn; }
  return seen;
}

test("every table is the same one", () => {
  assert.equal(QUALITIES, constants.QUALITIES);
  assert.equal(QUALITIES, QUALITY_PRESETS);
  assert.deepEqual(QUALITIES.production, { pixelWidth: 2560, pixelHeight: 1440, fps: 60 });
});

test("renderGL, the Player and resolveConfig know every preset", () => {
  const seen = warnings(() => {
    for (const [quality, want] of Object.entries(QUALITIES)) {
      assert.deepEqual(size(resolveGLDims({ quality } as any)), want, quality);
      assert.deepEqual(size(new Player({ quality })), want, quality);
      assert.deepEqual(size(resolveConfig({ quality })), want, quality);
    }
    assert.deepEqual(size(new Player()), QUALITIES.medium);
  });
  assert.deepEqual(seen, []);
});

test("the browser functions look a preset up in the same place", () => {
  const src = new URL("../src/", import.meta.url);
  const own = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && /QUALIT(Y_PRESETS|IES)\[|pixelWidth: 854/.test(readFileSync(new URL(f.split("\\").join("/"), src), "utf8")));
  assert.deepEqual(own.map((f) => f.split("\\").join("/")).sort(), ["core/constants.ts", "core/quality.ts"]);
});

test("an unknown name warns once and gives medium", () => {
  const seen = warnings(() => {
    for (const quality of ["hihg", "hihg", "constructor"]) assert.deepEqual(size(resolveGLDims({ quality } as any)), QUALITIES.medium);
    assert.deepEqual(size(new Player({ quality: "hihg" })), QUALITIES.medium);
  });
  assert.equal(seen.length, 2);
  assert.match(seen[0], /"hihg".*low, medium, high, fourk, production/);
  assert.match(seen[1], /"constructor"/);
});

// One square more every 0.2 s, so the number of lit columns tells the time of a picture.
class Clock extends Scene {
  async construct() {
    for (let i = 0; i < 10; i++) {
      this.add(new Square({ sideLength: 1, fillOpacity: 1, strokeWidth: 0, color: "#ffffff" }).shift([i * 1.2 - 5.4, 0, 0]));
      await this.wait(0.2);
    }
    this.clear();
  }
}
class Clock60 extends Clock { static calculateMetadata = () => ({ fps: 60 }); }

test("renderStill counts its time at the frame rate the render has", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-quality-"));
  const lit = async (scene: any, options: object) => {
    const still = await renderStill(scene, { pixelWidth: 142, pixelHeight: 80, verbose: false, ...options, output: join(dir, "a.png") }) as any;
    const ctx = createCanvas(142, 80).getContext("2d");
    ctx.drawImage(await loadImage(still.output), 0, 0);
    const row = ctx.getImageData(0, 40, 142, 1).data;
    return [Array.from({ length: 10 }, (_, i) => row[4 * Math.round(71 + (i * 1.2 - 5.4) * 10)]).filter((v) => v > 200).length, still.fps, still.frame];
  };
  try {
    // While the sixth is the newest, at any frame rate.
    const time = 1.1;
    assert.deepEqual(await lit(Clock, { time }), [6, 30, 33]);
    assert.deepEqual(await lit(Clock, { time, quality: "production" }), [6, 60, 66]);
    assert.deepEqual(await lit(Clock, { time, fps: 60 }), [6, 60, 66]);
    assert.deepEqual(await lit(Clock60, { time }), [6, 60, 66]);
    // options.fps, then the preset, then the scene, then the config.
    assert.deepEqual(await lit(Clock60, { time, quality: "low" }), [6, 15, 17]);
    assert.deepEqual(await lit(Clock60, { time, quality: "low", fps: 20 }), [6, 20, 22]);
    await withConfig({ fps: 60 }, async () => assert.deepEqual(await lit(Clock, { time }), [6, 60, 66]));
    await withConfig({ fps: 20 }, async () => assert.deepEqual(await lit(Clock60, { time }), [6, 60, 66]));
    // A frame number is a frame number at any rate, and wins over a time.
    assert.deepEqual(await lit(Clock60, { frame: 66, time: 0.1 }), [6, 60, 66]);
    assert.deepEqual(await lit(Clock, { time, fps: 29.97 }), [6, 29.97, 33]);
    // `stillTime`, the option of render(), means the same; `time` wins.
    assert.deepEqual(await lit(Clock60, { stillTime: time }), [6, 60, 66]);
    assert.deepEqual(await lit(Clock60, { stillTime: 0.1, time }), [6, 60, 66]);
    await assert.rejects(lit(Clock, { time: NaN }), /time of a still must be a number, got NaN/);
    await assert.rejects(lit(Clock, { frame: NaN }), /frame of a still must be a number, got NaN/);
    // The first and the last frame, and after the end what construct() leaves: here nothing.
    assert.deepEqual(await lit(Clock, {}), [1, 30, 0]);
    assert.deepEqual(await lit(Clock, { time: 1.96 }), [10, 30, 59]);
    assert.equal((await lit(Clock, { time: 2 }))[0], 0);
    assert.equal((await lit(Clock, { time: 9 }))[0], 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
