// Values that end up inside an ffmpeg filter graph are data: they cannot add
// filters or options.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { filterNumber, filterValue } from "../src/core/ffmpeg_args.ts";
import { applyWatermark, ffmpegHasDrawtext, type WatermarkConfig } from "../src/core/watermark.ts";
import { concatPartials, extractFrames, ffmpegEncodeArgs } from "../src/renderer/ffmpeg.ts";
import { render } from "../src/node.ts";

const ffmpeg = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const drawtext = ffmpeg && await ffmpegHasDrawtext();
const noFfmpeg = ffmpeg ? false : "ffmpeg not available";
const noDrawtext = drawtext ? false : "ffmpeg has no drawtext";
const SIZE = 64 * 48;
const dir = mkdtempSync(join(tmpdir(), "ecmanim-filter-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

/** A lossless grey clip, and its first frame as grey pixels. */
function clip(name = `clip${n++}.mkv`, color = "black"): string {
  const file = join(dir, name);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=${color}:s=64x48:r=5:d=0.4`, "-c:v", "ffv1", "-pix_fmt", "yuv444p", file]);
  return file;
}
const grey = (file: string) =>
  execFileSync("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
async function marked(config: WatermarkConfig): Promise<Buffer> {
  const file = clip();
  await applyWatermark(file, { fontSize: 14, position: "top-left", margin: 4, opacity: 1, ...config });
  return grey(file);
}

test("filterValue and filterNumber", () => {
  assert.equal(filterValue("plain_Text-1.5@é"), "plain_Text-1.5@é");
  assert.equal(filterValue("a,b"), "a\\,b");
  assert.equal(filterValue("a:b"), "a\\\\:b");
  assert.equal(filterValue("'"), "\\\\\\'");
  assert.equal(filterNumber("x", "14"), 14);
  assert.equal(filterNumber("x", 0), 0);
  for (const bad of ["", " ", "1,negate", NaN, Infinity, {}, undefined]) {
    assert.throws(() => filterNumber("x", bad), /x must be a number/);
  }
});

test("watermark text is drawn as it is and cannot add filters or options", { skip: noDrawtext }, async () => {
  const seen = new Set<string>();
  for (const text of [
    "x',negate,drawtext=text='y", "a':fontsize=40:text='b", "a:fontsize=40", "it's", "a\\b", "\\'", "'", "[a];[b]", "a,b;c=d", "100%", "%{e:1+1}", "%{eif:3:d}", "%{metadata:x}", "%{x", "100%{", " a b ", "a\nb", "@é ü",
  ]) {
    const frame = await marked({ text });
    assert.equal(frame.length, SIZE);
    // ffmpeg reading the same text from a file, where nothing needs escaping.
    writeFileSync(join(dir, "text.txt"), text);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", clip(), "-vf", "drawtext=textfile=text.txt:expansion=none:fontcolor=white@1:fontsize=14:x=4:y=4:box=0", "want.mkv"], { cwd: dir });
    const want = grey(join(dir, "want.mkv"));
    assert.ok(frame.equals(want), `drawn as given: ${JSON.stringify(text)}`);
    assert.ok(frame.some((v) => v > 100), `something is drawn: ${JSON.stringify(text)}`);
    seen.add(frame.toString("base64"));
  }
  assert.ok(seen.size > 8);
});

test("only the harmless expansions of drawtext are left", { skip: noDrawtext, timeout: 60_000 }, async () => {
  const plain = async (text: string) => {
    writeFileSync(join(dir, "text.txt"), text);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", clip(), "-vf", "drawtext=textfile=text.txt:expansion=none:fontcolor=white@1:fontsize=14:x=4:y=4:box=0", "want.mkv"], { cwd: dir });
    return grey(join(dir, "want.mkv"));
  };
  for (const [text, want] of [["%{pict_type}", "I"], ["5% %{pict_type}", "5% I"], ["\\ %{pict_type} %{x", "\\ I %{x"], ["%{pict_type}%{e:while(1,1)}", "I%{e:while(1,1)}"], ["%{e:while(1,1)}", "%{e:while(1,1)}"]]) {
    assert.ok((await marked({ text })).equals(await plain(want)), text);
  }
});

test("watermark color cannot add filters or options", { skip: noDrawtext }, async () => {
  const plain = await marked({ text: "a" });
  assert.ok((await marked({ text: "a", color: "#ffffff" })).equals(plain));
  for (const color of ["white,negate,drawtext=text=b:fontcolor=white", "white:fontsize=40:fontcolor=white", "white'"]) {
    await assert.rejects(marked({ text: "a", color }), /watermark/, color);
  }
  assert.ok((await marked({ text: "a", fontSize: "14" as any })).equals(plain), "a number as text still works");
});

test("watermark opacity, margin and font size must be numbers", { skip: noFfmpeg }, async () => {
  const image = join(dir, "logo.png");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=white:s=8x8", "-frames:v", "1", image]);
  assert.ok((await marked({ image })).some((v) => v > 100), "an image watermark is still drawn");
  for (const bad of [{ opacity: "1[wm];[0:v]negate[x];[x]copy" }, { opacity: "1,negate" }, { fontSize: "14,negate" }, { margin: "4,negate" }, { margin: NaN }] as any[]) {
    await assert.rejects(marked({ image, ...bad }), /must be a number/, JSON.stringify(bad));
    await assert.rejects(marked({ text: "a", ...bad }), /must be a number/, JSON.stringify(bad));
  }
});

test("applyWatermark takes a relative file name that starts with -", { skip: noFfmpeg }, async () => {
  const image = join(dir, "dot.png");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=white:s=8x8", "-frames:v", "1", image]);
  const file = clip("-dash.mkv");
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    await applyWatermark(relative(process.cwd(), file) || "-dash.mkv", { image, opacity: 1 });
  } finally {
    process.chdir(cwd);
  }
  assert.ok(grey(file).some((v) => v > 100));
});

test("the gain and time of a sound cannot add filters", { skip: noFfmpeg }, async () => {
  const wav = join(dir, "tone.wav");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.3", wav]);
  const peak = (file: string) => {
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "s16le", "-ac", "1", "-"]);
    let max = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(i)));
    return max;
  };
  const go = (name: string, sound: any) =>
    render(async (scene: any) => { scene.addSound(wav, sound); await scene.wait(0.3); }, { output: join(dir, name), pixelWidth: 64, pixelHeight: 48, fps: 10, verbose: false } as any);
  await go("loud.mp4", { gain: 1 });
  await go("half.mp4", { gain: "0.5" });
  const loud = peak(join(dir, "loud.mp4")), half = peak(join(dir, "half.mp4"));
  assert.ok(half > loud * 0.35 && half < loud * 0.65, `gain is applied: ${half} of ${loud}`);
  await assert.rejects(go("gain.mp4", { gain: "1,volume=0" }), /sound gain must be a number/);
  await assert.rejects(go("time.mp4", { timeOffset: "0,volume=0" }), /sound time must be a number/);
});

test("fps and scale of a frame extraction or encode cannot add filters", { skip: noFfmpeg }, async () => {
  const src = clip();
  const out = join(dir, "frames");
  for (const bad of [{ fps: "5,negate" }, { fps: 5, scale: "32:-1,negate" }, { fps: 5, scale: [32, "24,negate"] }, { fps: 5, scale: ["32", "24:flags=area"] }] as any[]) {
    await assert.rejects(extractFrames(src, { dir: out, ...bad }), /(fps|scale) must be a number/, JSON.stringify(bad));
  }
  assert.equal((await extractFrames(src, { dir: out, fps: 5, scale: [32, -1] })).length, 2);
  assert.throws(() => ffmpegEncodeArgs({ fps: "5,negate", pixelWidth: 8, pixelHeight: 8, outPath: "x.gif", format: "gif" }), /fps must be a number/);
  assert.ok(ffmpegEncodeArgs({ fps: 5, pixelWidth: 8, pixelHeight: 8, outPath: "x.gif", format: "gif" }).includes("fps=5,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse"));
});

test("a partial's path cannot add lines to the concat list", { skip: noFfmpeg }, async () => {
  const good = clip("it's a clip.mkv", "white");
  const other = clip("other.mkv");
  await concatPartials([good, good], join(dir, "joined.mkv"), false);
  assert.ok(grey(join(dir, "joined.mkv")).some((v) => v > 100));
  await assert.rejects(concatPartials([`${good}'\nfile '${other}`], join(dir, "lines.mkv"), false), /line break/);
});
