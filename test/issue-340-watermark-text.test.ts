// #340: a text watermark is drawn as it is written, whatever it contains.
// Every text is compared with ffmpeg's own drawtext, given the text in the
// other way ffmpeg has: escaped character by character.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyWatermark, ffmpegHasDrawtext } from "../src/core/watermark.ts";

const canDraw = await ffmpegHasDrawtext();
const run = (...args: string[]): Buffer => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: ["ignore", "pipe", "pipe"] });
const frames = (file: string): string => run("-i", file, "-f", "rawvideo", "-pix_fmt", "gray", "-").toString("base64");
const STYLE = "fontcolor=white@0.6:fontsize=36:x=10:y=10:box=0";
// A temporary folder of our own: other tests make watermarks at the same time.
process.env.TMPDIR = mkdtempSync(join(tmpdir(), "ecmanim-340-"));
test.after(() => rmSync(process.env.TMPDIR!, { recursive: true, force: true }));
const leftovers = (): number => readdirSync(tmpdir()).filter((n) => n.startsWith("ecmanim-watermark-")).length;

test("text watermarks with ' : \\ % , ; [ ] and new lines", { skip: canDraw ? false : "this ffmpeg has no drawtext", timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim it's [a], b-"));
  try {
    const clip = join(dir, "clip.mp4");
    run("-f", "lavfi", "-i", "color=black:s=480x100:r=5:d=0.4", "-pix_fmt", "yuv420p", clip);
    const ours = async (text: string): Promise<string> => {
      const file = join(dir, "ours.mp4");
      copyFileSync(clip, file);
      await applyWatermark(file, { text, position: "top-left", margin: 10 });
      return frames(file);
    };
    const direct = (filter: string): string => {
      const file = join(dir, "direct.mp4");
      run("-i", clip, "-vf", filter, "-c:a", "copy", file);
      return frames(file);
    };
    const escaped = (text: string): string => text.replace(/[\\':]/g, "\\$&").replace(/[\\',;[\]]/g, "\\$&");

    const before = leftovers();
    for (const text of ["it's: x", "it's", "a:b", "a\\b", "100% ok", "50%", "a, b; [c]=d", "\"q\" #1 @me", "one\ntwo", "é ü 漢"]) {
      assert.equal(await ours(text), direct(`drawtext=text=${escaped(text)}:expansion=none:${STYLE}`), text);
    }
    assert.equal(leftovers(), before, "the file with the text is removed");
    assert.notEqual(await ours("it's"), await ours("its"));

    // As before for a text without any of these, and for ffmpeg's own expansion.
    assert.equal(await ours("Hello 1"), direct(`drawtext=text='Hello 1':${STYLE}`));
    assert.equal(await ours("t %{pts}"), direct(`drawtext=text='t %{pts}':${STYLE}`));
    assert.notEqual(await ours("t %{pts}"), await ours("t %{n}"));

    // Escapes inside %{...} are ffmpeg's; a % or \\ outside is itself.
    const empty = frames(clip);
    assert.notEqual(await ours("%{localtime:%H\\:%M}"), empty);
    assert.equal(await ours("%{localtime:%Y\\:%m}"), await ours(`${new Date().getFullYear()}:${String(new Date().getMonth() + 1).padStart(2, "0")}`));
    assert.notEqual(await ours("50% at %{pts}"), empty);
    assert.equal(await ours("50% a\\b at %{localtime:%Y}"), await ours(`50% a\\b at ${new Date().getFullYear()}`));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a relative path still works, and the text file is removed after an error", { skip: canDraw ? false : "this ffmpeg has no drawtext" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-wm-rel-")), cwd = process.cwd();
  try {
    process.chdir(dir);
    run("-f", "lavfi", "-i", "color=black:s=160x60:r=5:d=0.4", "-pix_fmt", "yuv420p", "v.mp4");
    const old = readFileSync("v.mp4");
    await applyWatermark("v.mp4", { text: "x'y" });
    assert.notDeepEqual(readFileSync("v.mp4"), old);
    const before = leftovers();
    await assert.rejects(applyWatermark("missing.mp4", { text: "x" }), /watermark ffmpeg exited/);
    assert.equal(leftovers(), before);
  } finally { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }); }
});
