// Formats that encode their cached segments differently do not share them (#356).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import * as scenes from "./fixtures/workers-options-scene.ts";

const module = fileURLToPath(new URL("./fixtures/workers-options-scene.ts", import.meta.url));
const base = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };
const run = (command: string, ...args: string[]) => execFileSync(command, ["-v", "error", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
const stream = (file: string) => run("ffprobe", "-select_streams", "v", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", file).trim();
const frames = (file: string) => run("ffmpeg", "-i", file, "-f", "framemd5", "-");
const kinds: Record<string, string> = { mp4: "h264,yuv420p", gif: "gif,bgra", webm: "vp9,yuv420p", mov: "prores,yuva444p" };

test("one folder, one scene, several formats", { timeout: 480_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-356-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const workers of [0, 2]) {
    const draw = async (folder: string, format: string) => {
      const file = join(dir, `${folder}${workers}`, `v.${format}`);
      if (!workers) return { file, reused: ((await render(scenes.Sized, { ...base, format, output: file })) as any).reusedPartials as number };
      const res = await renderParallel(module, "Sized", { ...base, format, workers, outPath: file });
      assert.equal(res.workers, workers);
      return { file, reused: res.reused };
    };
    const alone: Record<string, string> = {};
    for (const format of Object.keys(kinds)) alone[format] = frames((await draw(`alone-${format}`, format)).file);

    for (const order of [["gif", "mp4"], ["mp4", "gif"], ["gif", "webm", "mov", "mp4"], ["mp4", "mov", "webm", "gif"]]) {
      await t.test(`${order.join(", ")}${workers ? ", with workers" : ""}`, async () => {
        for (const format of order) {
          const { file } = await draw(order.join("-"), format);
          assert.ok(stream(file).startsWith(kinds[format]), `${format}: ${stream(file)}`);
          assert.equal(frames(file), alone[format], `${format} is the one rendered alone`);
        }
        // Each format still finds its own segments.
        for (const format of order) {
          const { file, reused } = await draw(order.join("-"), format);
          assert.ok(reused >= 4, `${format}: ${reused} segments from the cache`);
          assert.equal(frames(file), alone[format], `${format} from the cache`);
        }
        const partial = join(dir, `${order.join("-")}${workers}`, "partial");
        for (const file of readdirSync(partial)) if (/-gif/.test(file)) assert.match(stream(join(partial, file)), /yuv444p/);
      });
    }
  }
});
