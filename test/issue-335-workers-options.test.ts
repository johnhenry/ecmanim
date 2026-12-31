// renderParallel() and --workers give what a render without workers gives (#335).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "ecm-335-"));
process.env.WORKERS_TEST_DIR = dir; // read by the fixture, in the workers too
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", join(dir, "tone.wav"));
ffmpeg("-f", "lavfi", "-i", "sine=frequency=880:duration=1", join(dir, "voice.wav"));
ffmpeg("-f", "lavfi", "-i", "color=red:size=20x20", "-frames:v", "1", join(dir, "mark.png"));

const { render, ThreeDCamera, withConfig } = await import("../src/node.ts");
const { renderParallel } = await import("../src/node-parallel.ts");
const scenes: Record<string, any> = await import("./fixtures/workers-options-scene.ts");

const root = fileURLToPath(new URL("..", import.meta.url));
const module = join(root, "test/fixtures/workers-options-scene.ts");
const base = { pixelWidth: 160, pixelHeight: 90, fps: 10, verbose: false };

const md5 = (data: Buffer) => createHash("md5").update(data).digest("hex");
const pixels = (file: string, format = "gray") => md5(ffmpeg("-i", file, "-f", "rawvideo", "-pix_fmt", format, "-"));
const alpha = (file: string) => ffmpeg("-i", file, "-frames:v", "1", "-vf", "alphaextract", "-f", "rawvideo", "-pix_fmt", "gray", "-");
const samples = (file: string) => ffmpeg("-i", file, "-map", "0:a", "-f", "s16le", "-");
const probe = (file: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,duration:format=duration", "-of", "json", file], { encoding: "utf8" }));

let count = 0;
/** The same render without and with workers, each in a directory and with a cache of its own. */
async function both(name: string, options: any, ext = "mp4") {
  const run = async (parallel: boolean) => {
    const out = join(dir, `${++count}`, `v.${ext}`);
    mkdirSync(join(out, ".."));
    const opts = typeof options === "function" ? options() : options;
    const res: any = parallel
      ? await renderParallel(module, name, { ...opts, outPath: out, workers: 2 })
      : await render(scenes[name], { ...opts, output: out });
    return { res, file: (res.outPath ?? res.output) as string, folder: join(out, "..") };
  };
  return { one: await run(false), two: await run(true) };
}

test("workers and the options of render()", { timeout: 480_000 }, async (t) => {
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  await t.test("sound, voiceover and sections", async () => {
    const { one, two } = await both("Sounds", { ...base, saveSections: true });
    assert.equal(two.res.workers, 2);
    assert.equal(two.res.sounds, 2);
    assert.deepEqual(probe(two.file), probe(one.file));
    assert.deepEqual(probe(two.file).streams.map((s: any) => s.codec_type), ["video", "audio"]);
    const a = samples(one.file), b = samples(two.file);
    assert.ok(a.length > 44100 && a.some((v) => v !== 0));
    assert.equal(md5(b), md5(a));
    assert.equal(pixels(two.file), pixels(one.file));
    const list = readdirSync(join(one.folder, "sections")).sort();
    assert.deepEqual(readdirSync(join(two.folder, "sections")).sort(), list);
    assert.equal(list.length, 3);
    const index = (folder: string) => JSON.parse(readFileSync(join(folder, "sections", "v.json"), "utf8"));
    assert.deepEqual(index(two.folder), index(one.folder));
    for (const f of list.filter((x) => x.endsWith(".mp4"))) assert.deepEqual(probe(join(two.folder, "sections", f)), probe(join(one.folder, "sections", f)));
  });

  await t.test("a gif of a scene with sound: a note instead of an error", async () => {
    const notes: string[] = [];
    const warn = console.warn;
    console.warn = (...args: any[]) => { notes.push(args.join(" ")); };
    try {
      const { one, two } = await both("Sounds", { ...base, format: "gif" }, "gif");
      assert.equal(two.res.workers, 2);
      for (const { file, folder } of [one, two]) {
        assert.deepEqual(probe(file).streams.map((s: any) => s.codec_name), ["gif"]);
        assert.deepEqual(readdirSync(folder).filter((f) => f.includes("withaudio")), []);
      }
      assert.equal(pixels(two.file, "rgb24"), pixels(one.file, "rgb24"));
    } finally { console.warn = warn; }
    assert.equal(notes.filter((n) => /a gif has no sound/.test(n)).length, 2);
  });

  await t.test("sections from the config, and in the fallback to one worker", async () => {
    for (const workers of [1, 2]) {
      const out = join(dir, `config${workers}`, "v.mp4");
      await withConfig({ save_sections: true }, () => renderParallel(module, "Sounds", { ...base, outPath: out, workers }));
      assert.ok(existsSync(join(out, "../sections/v.json")));
    }
  });

  await t.test("transparent keeps the alpha channel and moves mp4 to mov", async () => {
    const { one, two } = await both("Sized", { ...base, transparent: true, background: "rgba(0,0,0,0)", timeline: true });
    assert.equal(two.res.workers, 2);
    assert.match(two.file, /\.mov$/);
    assert.deepEqual(probe(two.file), probe(one.file));
    const a = alpha(one.file), b = alpha(two.file);
    assert.ok(new Set(a).size > 1, "transparent and covered pixels");
    assert.equal(md5(b), md5(a));
    assert.deepEqual(readdirSync(two.folder).sort(), readdirSync(one.folder).sort());
  });

  await t.test("watermark", async () => {
    const watermark = { image: join(dir, "mark.png"), opacity: 1, margin: 5 };
    const { one, two } = await both("Sized", { ...base, watermark });
    assert.equal(two.res.workers, 2);
    assert.equal(pixels(two.file, "rgb24"), pixels(one.file, "rgb24"));
    const plain = await both("Sized", base);
    assert.notEqual(pixels(two.file, "rgb24"), pixels(plain.two.file, "rgb24"));
  });

  for (const [title, name, options] of [
    ["a 3D scene keeps its camera", "Solid", base],
    ["size and frame rate of calculateMetadata", "Sized", { verbose: false }],
    ["style", "Sized", { ...base, style: "light" }],
    ["aspectRatio", "Sized", { fps: 10, pixelHeight: 90, aspectRatio: "1:1", verbose: false }],
    ["camera options", "Sized", { ...base, camera: { zoom: 2 } }],
  ] as Array<[string, string, any]>) {
    await t.test(title, async () => {
      const { one, two } = await both(name, options);
      assert.equal(two.res.workers, 2);
      assert.deepEqual(probe(two.file), probe(one.file));
      assert.equal(pixels(two.file, "rgb24"), pixels(one.file, "rgb24"));
    });
  }

  for (const [title, name, options, ext] of [
    ["a ready-made Camera", "Solid", () => ({ ...base, camera: new ThreeDCamera({ pixelWidth: 160, pixelHeight: 90, phi: 1 }) }), "mp4"],
    ["saveLastFrame", "Sized", { ...base, saveLastFrame: true }, "png"],
    ["stillFrame", "Sized", { ...base, stillFrame: 5 }, "png"],
    ["an animation range", "Sized", { ...base, fromAnimationNumber: 1, uptoAnimationNumber: 2 }, "mp4"],
  ] as Array<[string, string, any, string]>) {
    await t.test(`${title} is rendered without workers`, async () => {
      const { one, two } = await both(name, options, ext);
      assert.equal(two.res.workers, 1);
      assert.equal(pixels(two.file, "rgb24"), pixels(one.file, "rgb24"));
    });
  }

  await t.test("the command line", async () => {
    const cli = (folder: string, scene: string, ...args: string[]) => {
      const res = spawnSync(process.execPath, [join(root, "bin/ecmanim.ts"), "render", module, scene, "-r", "160x90", "--fps", "10", "-o", join(dir, folder, "v.mp4"), ...args], { encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      return res;
    };
    const last = cli("cli1", "Sized", "-s", "--workers", "2");
    assert.match(last.stderr, /-s renders sequentially; --workers is ignored/);
    cli("cli2", "Sized", "-s");
    const png = (folder: string) => join(dir, folder, readdirSync(join(dir, folder)).find((f) => f.endsWith(".png"))!);
    assert.equal(pixels(png("cli1"), "rgba"), pixels(png("cli2"), "rgba"));
    assert.match(cli("cli3", "Sounds", "-t", "--save_sections", "--workers", "2").stdout, /2 workers/);
    const { streams } = probe(join(dir, "cli3", "v.mov"));
    assert.match(streams[0].pix_fmt, /^yuva444p/);
    assert.equal(streams[1].codec_type, "audio");
    assert.ok(existsSync(join(dir, "cli3", "sections", "v.json")));
    // Without the flag the config file decides.
    writeFileSync(join(dir, "c.json"), JSON.stringify({ save_sections: true }));
    cli("cli4", "Sounds", "-c", join(dir, "c.json"));
    assert.ok(existsSync(join(dir, "cli4", "sections", "v.json")));
  });
});
