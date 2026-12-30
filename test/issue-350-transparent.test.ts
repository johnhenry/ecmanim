// `-t` alone gives a transparent background, and a given one is kept, as in Manim CE (#350).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, renderStill, withConfig } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { Sized } from "./fixtures/workers-options-scene.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const module = join(root, "test/fixtures/workers-options-scene.ts");
const base = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };

test("a transparent render", { timeout: 300_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-350-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let count = 0;
  const into = (name: string) => join(dir, String(++count), name);
  /** The first frame as RGBA. */
  const frame = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 28 });
  const corner = (file: string) => [...frame(file).subarray(0, 4)];
  const solid = (file: string) => frame(file).some((v, i) => i % 4 === 3 && v > 100); // the square is there
  const still = async (options: any) => (await renderStill(Sized, { ...base, ...options, frame: 0, output: into("s.png") })).output;

  await t.test("without a background: clear, and the drawing is not", async () => {
    const file = await still({ transparent: true });
    assert.equal(corner(file)[3], 0);
    assert.ok(solid(file));
    assert.equal(corner(await still({}))[3], 255, "not asked for: opaque, as before");
    assert.equal(corner(await still({ transparent: false }))[3], 255);
  });

  await t.test("a given background is kept", async () => {
    assert.deepEqual(corner(await still({ transparent: true, background: "#ff0000" })), [255, 0, 0, 255]);
    assert.equal(corner(await still({ transparent: true, background: "#000000" }))[3], 255);
    assert.equal(corner(await still({ transparent: true, camera: { background: "#00ff00" } }))[1], 255, "also that of a camera");
  });

  await t.test("the background of the config file and of a style becomes clear", async () => {
    await withConfig({ background: "#ff0000" }, async () => {
      assert.equal(corner(await still({ transparent: true }))[3], 0);
      assert.deepEqual(corner(await still({})), [255, 0, 0, 255]);
    });
    await withConfig({ transparent: true }, async () => assert.equal(corner(await still({}))[3], 0));
    await withConfig({ background: "rgba(255, 0, 0, 0.5)" }, async () => {
      assert.ok(Math.abs(corner(await still({ transparent: true }))[3] - 128) <= 1, "partly clear already: as it is");
    });
    assert.equal(corner(await still({ transparent: true, style: "light" }))[3], 0);
  });

  await t.test("videos, with and without workers", async () => {
    for (const format of ["mov", "webm", "gif", "apng"]) {
      const file = (await render(Sized, { ...base, transparent: true, format, output: into(`v.${format}`) }) as any).output;
      if (format !== "webm") assert.equal(corner(file)[3], 0, format); // ffmpeg's own VP9 decoder leaves the alpha out
    }
    const res = await renderParallel(module, "Sized", { ...base, transparent: true, output: into("v.mp4"), workers: 2 });
    assert.equal(res.workers, 2);
    assert.match(res.outPath, /\.mov$/);
    assert.equal(corner(res.outPath)[3], 0);
    const red = await renderParallel(module, "Sized", { ...base, transparent: true, background: "#ff0000", output: into("v.mp4"), workers: 2 });
    assert.ok(corner(red.outPath)[3] > 250 && corner(red.outPath)[0] > 240);
  });

  await t.test("a gif without ffmpeg is clear at the same places as with it", async () => {
    const gif = async (options: any) => frame((await render(Sized, { ...base, format: "gif", ...options, output: into("v.gif") }) as any).output);
    for (const options of [{ transparent: true }, { background: "rgba(0,0,0,0)" }]) {
      const js = await gif({ ...options, encoder: "js" }), other = await gif(options);
      assert.equal(js[3], 0);
      assert.ok(js.some((v, i) => i % 4 === 3 && v === 255));
      let differ = 0;
      for (let i = 3; i < js.length; i += 4) if (js[i] !== other[i]) differ++;
      assert.equal(differ, 0);
    }
  });

  await t.test("svg: no background, or the given one", async () => {
    const svg = async (options: any) => {
      const { output } = await render(Sized, { ...base, transparent: true, format: "svg", ...options, output: into("v.svg") }) as any;
      const folder = readdirSync(output).sort();
      return readFileSync(join(output, folder[0]), "utf8");
    };
    const plain = await svg({}), red = await svg({ background: "#ff0000" });
    const rects = (s: string) => (s.match(/<rect/g) ?? []).length;
    assert.equal(rects(red), rects(plain) + 1);
  });

  await t.test("the command line", () => {
    const cli = (...args: string[]) => {
      const file = into("A.png"), res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", module, "Sized", "-s", "-r", "160x90", ...args, "-o", file], { encoding: "utf8" });
      assert.equal(res.status, 0, res.stdout + res.stderr);
      return corner(file);
    };
    assert.equal(cli("-t")[3], 0);
    assert.deepEqual(cli("-t", "--bg", "#ff0000"), [255, 0, 0, 255]);
    assert.equal(cli()[3], 255);
  });
});
