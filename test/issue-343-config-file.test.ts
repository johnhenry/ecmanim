// What the config file says holds on the command line and in render(), and a given option wins over it (#343).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { render, renderStill, renderFrameAt, createFrameSeeker, withConfig, Scene, Square } from "../src/node.ts";
import { renderParallel } from "../src/node-parallel.ts";
import { fillFromConfig } from "../src/core/render_settings.ts";

const dir = mkdtempSync(join(tmpdir(), "ecm-343-"));
const root = fileURLToPath(new URL("..", import.meta.url));
const sceneFile = join(dir, "scene.ts");
writeFileSync(sceneFile, `
import { Scene, Square } from ${JSON.stringify(pathToFileURL(join(root, "src/node.ts")).href)};
export class A extends Scene {
  async construct() {
    this.add(new Square({ sideLength: 1, fillOpacity: 1 }));
    await this.wait(0.2);
    await this.wait(0.3);
    await this.wait(0.4);
    await this.wait(0.5);
  }
}
`);

const probe = (file: string) => {
  const [stream] = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=codec_name,pix_fmt,nb_read_frames", "-of", "json", file], { encoding: "utf8" })).streams;
  return { codec: stream.codec_name as string, pixels: stream.pix_fmt as string, frames: Number(stream.nb_read_frames) };
};
const corner = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 1 << 28 })[3];

let count = 0;
/** `ecmanim render` in a folder of its own; gives the files it wrote. */
function attempt(config: Record<string, any> | null, ...args: string[]) {
  const cwd = join(dir, `cli${++count}`);
  mkdirSync(cwd);
  if (config) writeFileSync(join(cwd, "c.json"), JSON.stringify(config));
  const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", sceneFile, "A", "-r", "64x36", "--fps", "10", ...(config ? ["-c", "c.json"] : []), ...args], { cwd, encoding: "utf8" });
  const files = (readdirSync(cwd, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).filter((f) => /\.\w+$/.test(f) && !/partial|c\.json/.test(f)).sort();
  return { files, path: (file: string) => join(cwd, file), text: res.stdout + res.stderr, status: res.status };
}
function cli(config: Record<string, any> | null, ...args: string[]) {
  const run = attempt(config, ...args);
  assert.equal(run.status, 0, run.text);
  return run;
}

test("the config file and the command line", { timeout: 480_000 }, async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  await t.test("without a config file nothing changes", () => {
    const run = cli(null);
    assert.deepEqual(run.files, ["media/A.mp4"]);
    assert.deepEqual(probe(run.path("media/A.mp4")), { codec: "h264", pixels: "yuv420p", frames: 14 });
  });

  await t.test("transparent", () => {
    for (const workers of [[], ["--workers", "2"]]) {
      const run = cli({ transparent: true }, ...workers);
      assert.deepEqual(run.files, ["media/A.mov"]);
      assert.match(probe(run.path("media/A.mov")).pixels, /^yuva444p/);
    }
    // mp4 has no alpha channel: asked for, it is what is written.
    const given = cli({ transparent: true }, "--format", "mp4");
    assert.deepEqual(given.files, ["media/A.mp4"]);
    assert.equal(probe(given.path("media/A.mp4")).pixels, "yuv420p");
    assert.deepEqual(cli({ transparent: false }, "-t").files, ["media/A.mov"]);
  });

  await t.test("format", () => {
    for (const workers of [[], ["--workers", "2"]]) {
      const run = cli({ format: "gif" }, ...workers);
      assert.deepEqual(run.files, ["media/A.gif"]);
      assert.equal(probe(run.path("media/A.gif")).codec, "gif");
    }
    const given = cli({ format: "gif" }, "-f", "webm");
    assert.deepEqual(given.files, ["media/A.webm"]);
    assert.equal(probe(given.path("media/A.webm")).codec, "vp9");
    assert.deepEqual(cli({ format: "gif" }, "-s").files, ["media/A.png"]);
  });

  await t.test("save_last_frame", () => {
    assert.deepEqual(cli({ save_last_frame: true }).files, ["media/A.png"]);
    assert.match(cli({ saveLastFrame: true }, "--workers", "2").text, /-s renders sequentially/);
    assert.deepEqual(cli({ save_last_frame: true }, "-f", "gif").files, ["media/A.gif"]);
    assert.deepEqual(cli({ save_last_frame: false }, "-s").files, ["media/A.png"]);
  });

  await t.test("all three", () => {
    const run = cli({ transparent: true, save_last_frame: true, format: "gif" });
    assert.deepEqual(run.files, ["media/A.png"]);
  });

  await t.test("from_animation_number and upto_animation_number", () => {
    const frames = (config: any, ...args: string[]) => probe(cli(config, ...args).path("media/A.mp4")).frames;
    assert.equal(frames({ from_animation_number: 2 }), 9);
    assert.equal(frames({ upto_animation_number: 1 }), 5);
    assert.equal(frames({ from_animation_number: 1, upto_animation_number: 2 }, "--workers", "2"), 7);
    // -n replaces both ends.
    assert.equal(frames({ from_animation_number: 1, upto_animation_number: 1 }, "-n", "2,"), 9);
    assert.equal(frames({ from_animation_number: 1, upto_animation_number: 1 }, "-n", ",0"), 2);
  });

  await t.test("output_dir", () => {
    assert.deepEqual(cli({ output_dir: "out/videos" }).files, ["out/videos/A.mp4"]);
    assert.deepEqual(cli({ output_dir: "out" }, "-o", "here/B.mp4").files, ["here/B.mp4"]);
  });

  await t.test("renderer", () => {
    assert.match(cli({ renderer: "webgl" }).text, /WebGL renderer runs in the browser/);
    assert.doesNotMatch(cli({ renderer: "webgl" }, "--renderer", "canvas").text, /WebGL/);
  });

  await t.test("-s -t writes one .png (#342)", () => {
    const run = cli(null, "-s", "-t", "--bg", "#00000000");
    assert.deepEqual(run.files, ["media/A.png"]);
    assert.equal(corner(run.path("media/A.png")), 0);
    assert.deepEqual(cli(null, "-s", "-t", "-o", "B.png").files, ["B.png"]);
  });

  class A extends Scene {
    async construct() {
      this.add(new Square({ sideLength: 1, fillOpacity: 1 }));
      for (const length of [0.2, 0.3, 0.4, 0.5]) await this.wait(length);
    }
  }

  const base = { pixelWidth: 64, pixelHeight: 36, fps: 10, verbose: false };
  const clear = { background: "#00000000" };
  const into = (name: string) => join(dir, `api${++count}`, name);

  await t.test("a value that cannot be used is an error that names the key; null is not set", async () => {
    const bad: Array<[string, any[], RegExp]> = [
      ["format", [5, "", true], /format must be the name of a format/],
      ["transparent", ["false", 0], /transparent must be true or false/],
      ["save_last_frame", ["true", 1], /save_last_frame must be true or false/],
      ["from_animation_number", ["abc", "1", -1, 1.5, NaN], /from_animation_number must be a whole number from 0,/],
      ["upto_animation_number", ["abc", -2, 0.5], /upto_animation_number must be a whole number from 0, or -1 for the end/],
      ["output_dir", [7, false], /output_dir must be the path of a folder/],
      ["renderer", ["cairo", 1], /renderer must be "canvas" or "webgl"/],
    ];
    for (const [key, values, message] of bad) {
      const cliOnly = key === "output_dir" || key === "renderer";
      for (const value of cliOnly ? [] : values) {
        await withConfig({ [key]: value }, () => assert.rejects(render(A, { output: join(dir, "bad", "v.mp4") }), (e: any) => e instanceof TypeError && message.test(e.message), `${key} ${value}`));
      }
      if (!cliOnly) await withConfig({ [key]: values[0] }, () => assert.rejects(renderParallel(sceneFile, "A", { output: join(dir, "bad", "v.mp4") }), message));
      // On the command line: one line, no stack, nothing written.
      const run = attempt({ [key]: values[0] });
      assert.equal(run.status, 1);
      assert.match(run.text, message);
      assert.match(run.text, /^render: config: .*\n$/);
      assert.deepEqual(run.files, []);
    }
    assert.equal(existsSync(join(dir, "bad")), false);
    const unset = cli(Object.fromEntries(bad.map(([key]) => [key, null])));
    assert.deepEqual(unset.files, ["media/A.mp4"]);
    assert.equal(probe(unset.path("media/A.mp4")).frames, 14);
  });

  await t.test("a value that is not used is not checked", async () => {
    const wrong = { format: 5, transparent: "false", save_last_frame: "true", from_animation_number: "abc", upto_animation_number: "abc", output_dir: 7, renderer: "cairo" };
    // What render() never uses.
    await withConfig({ output_dir: 7, renderer: "cairo" }, async () => {
      assert.ok(existsSync((await render(A, { ...base, output: into("v.mp4") })).output));
      assert.ok(existsSync((await renderParallel(sceneFile, "A", { ...base, workers: 2, outPath: into("v.mp4") })).outPath));
    });
    // What an option overrides.
    await withConfig(wrong, async () => {
      const range = { fromAnimationNumber: null, uptoAnimationNumber: null };
      assert.ok(existsSync((await render(A, { ...base, ...range, format: "mp4", output: into("v.mp4") })).output));
      assert.ok(existsSync((await renderParallel(sceneFile, "A", { ...base, ...range, workers: 2, format: "webm", transparent: false, outPath: into("v.webm") })).outPath));
    });
    // One picture of the whole scene: no format, last frame or range.
    await withConfig({ ...wrong, transparent: false }, async () => {
      assert.ok(existsSync((await renderStill(A, { ...base, output: into("s.png"), frame: 0 })).output));
      assert.equal((await renderFrameAt(A, 0.1, base)).frame, 0);
      assert.equal((await createFrameSeeker(A, base)).frameCount, 14);
    });
    const run = cli(wrong, "-f", "mp4", "-n", "0,", "-o", "B.mp4", "--renderer", "canvas");
    assert.deepEqual(run.files, ["B.mp4"]);
    assert.deepEqual(cli({ renderer: "cairo" }, "--renderer", "canvas").files, ["media/A.mp4"]);
  });

  await t.test("upto_animation_number -1 is the end", () => {
    const run = cli({ from_animation_number: 1, upto_animation_number: -1 });
    assert.equal(probe(run.path("media/A.mp4")).frames, 12);
  });

  await t.test("a note when the format of the file does not fit -o", () => {
    const note = /note: the format is gif, from the config file, not mp4 as in A\.mp4/;
    assert.match(cli({ format: "gif" }, "-o", "A.mp4").text, note);
    assert.doesNotMatch(cli({ format: "png" }).text, /from the config file/);
    assert.doesNotMatch(cli({ format: "gif" }, "-o", "A.GIF").text, /from the config file/);
    for (const args of [["-o", "A.gif"], ["-o", "A.mp4", "-f", "mp4"], ["-o", "A.mp4", "-s"], []]) {
      assert.doesNotMatch(cli({ format: "gif" }, ...args).text, /from the config file/, args.join(" "));
    }
  });

  await t.test("render() and renderParallel()", async () => {
    const runs: Array<(options: any, output: string) => Promise<string>> = [
      async (options, output) => (await render(A, { ...base, ...options, output })).output,
      async (options, output) => (await renderParallel(sceneFile, "A", { ...base, workers: 2, ...options, output })).outPath,
    ];
    for (const run of runs) {
      await withConfig({ transparent: true }, async () => {
        const file = await run(clear, into("v.mp4"));
        assert.match(file, /v\.mov$/);
        assert.equal(corner(file), 0);
        assert.match(await run({ transparent: false }, into("v.mp4")), /v\.mp4$/);
        assert.equal(probe(await run({ format: "mp4" }, into("v.mp4"))).pixels, "yuv420p");
      });
      await withConfig({ format: "webm" }, async () => {
        assert.equal(probe(await run({}, into("v.webm"))).codec, "vp9");
        assert.equal(probe(await run({ format: "mp4" }, into("v.mp4"))).codec, "h264");
      });
      await withConfig({ save_last_frame: true }, async () => {
        assert.match(await run({}, into("v.mp4")), /v\.png$/);
        assert.match(await run({ saveLastFrame: false }, into("v.mp4")), /v\.mp4$/);
        assert.match(await run({ format: "mp4" }, into("v.mp4")), /v\.mp4$/);
      });
      await withConfig({ from_animation_number: 1, upto_animation_number: 2 }, async () => {
        assert.equal(probe(await run({}, into("v.mp4"))).frames, 7);
        assert.equal(probe(await run({ fromAnimationNumber: null }, into("v.mp4"))).frames, 14);
        assert.equal(probe(await run({ fromAnimationNumber: 3 }, into("v.mp4"))).frames, 5);
      });
    }
  });

  await t.test("a still", async () => {
    const still = async (name: string) => (await renderStill(A, { ...base, transparent: true, output: into(name), frame: 0 })).output;
    assert.match(await still("still.png"), /[\\/]still\.png$/);
    assert.match((await render(A, { ...base, transparent: true, saveLastFrame: true, output: into("last.png") })).output, /[\\/]last\.png$/);
    // One frame of the whole scene, whatever the range and the format in the config are.
    await withConfig({ from_animation_number: 2, save_last_frame: true, format: "svg", transparent: true }, async () => {
      const res: any = await renderStill(A, { ...base, ...clear, output: into("s.png"), frame: 0 });
      assert.equal(res.frame, 0);
      assert.match(res.output, /[\\/]s\.png$/);
      assert.equal(corner(res.output), 0);
      assert.equal(existsSync(res.output), true);
      await renderFrameAt(A, 0.1, base);
    });
  });

  await t.test("fillFromConfig leaves given values alone", () => {
    const given = { format: "gif", transparent: true, saveLastFrame: true, fromAnimationNumber: 1, uptoAnimationNumber: null, other: 1 };
    withConfig({ format: "webm", transparent: false, save_last_frame: false, upto_animation_number: 5 }, () => {
      assert.deepEqual(fillFromConfig(given), given);
    });
  });
});
