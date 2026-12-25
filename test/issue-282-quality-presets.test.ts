// One table of quality presets for every backend, and a warning for a name that is not in it (#282).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { QUALITIES, constants } from "../src/index.ts";
import { QUALITY_PRESETS, Scene, Square, renderStill, resolveConfig } from "../src/node.ts";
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

test("renderStill counts its time at the preset's frame rate", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-quality-")), output = join(dir, "a.png");
  class S extends Scene {
    async construct() {
      await this.wait(0.4);
      this.add(new Square({ fillOpacity: 1, color: "#ffffff" }));
      await this.wait(0.6);
    }
  }
  try {
    await renderStill(S, { output, quality: "production", pixelWidth: 32, pixelHeight: 18, time: 0.5, verbose: false });
    const ctx = createCanvas(32, 18).getContext("2d");
    ctx.drawImage(await loadImage(output), 0, 0);
    assert.ok(ctx.getImageData(16, 9, 1, 1).data[0] > 200, "the square that is there from 0.4 s on");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
