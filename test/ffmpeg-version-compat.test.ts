// ffmpeg CLI compatibility across versions. ffmpeg 5.1 replaced `-vsync` with
// `-fps_mode`, and ffmpeg 9.0 rejects `-vsync` outright
// ("Unrecognized option 'vsync'"), which broke extractFrames() -- and with it
// loadVideo()/loadMedia() -- on ffmpeg 9. These tests pin the version parsing
// and drive extractFrames() against two fake `ffmpeg` binaries: one that
// reports 9.1 and rejects `-vsync`, one that reports 4.4 and rejects
// `-fps_mode`. Neither needs a real ffmpeg, so they run everywhere but Windows.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, delimiter } from "node:path";
import { pathToFileURL } from "node:url";

import {
  parseFfmpegVersion,
  versionHasFpsMode,
  passthroughSyncArgs,
} from "../src/renderer/ffmpeg.ts";

test("parseFfmpegVersion reads release builds and returns null for git snapshots", () => {
  assert.deepEqual(parseFfmpegVersion("ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers"), [9, 1]);
  assert.deepEqual(parseFfmpegVersion("ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023"), [6, 1]);
  assert.deepEqual(parseFfmpegVersion("ffmpeg version n7.1 Copyright"), [7, 1]);
  assert.deepEqual(parseFfmpegVersion("ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/"), [7, 0]);
  assert.deepEqual(parseFfmpegVersion("ffmpeg version 4.4.2 Copyright"), [4, 4]);
  assert.equal(parseFfmpegVersion("ffmpeg version N-118000-g1234abcd Copyright"), null);
  assert.equal(parseFfmpegVersion("ffmpeg version 2025-01-01-git-e30369bc1c-full_build-www.gyan.dev"), null);
  assert.equal(parseFfmpegVersion(""), null);
});

test("versionHasFpsMode: 5.1 and later (and unknown snapshots) use -fps_mode", () => {
  assert.equal(versionHasFpsMode([4, 4]), false);
  assert.equal(versionHasFpsMode([5, 0]), false);
  assert.equal(versionHasFpsMode([5, 1]), true);
  assert.equal(versionHasFpsMode([6, 1]), true);
  assert.equal(versionHasFpsMode([9, 1]), true);
  assert.equal(versionHasFpsMode([10, 0]), true);
  assert.equal(versionHasFpsMode(null), true);
});

test("passthroughSyncArgs spells pass-through for each era", () => {
  assert.deepEqual(passthroughSyncArgs(true), ["-fps_mode", "passthrough"]);
  assert.deepEqual(passthroughSyncArgs(false), ["-vsync", "0"]);
});

// --- extractFrames() against fake ffmpeg binaries ----------------------------

const posix = process.platform !== "win32";
const ffmpegModule = pathToFileURL(resolve(import.meta.dirname, "../src/renderer/ffmpeg.ts")).href;

// A POSIX-sh stand-in for ffmpeg: answers `-version` with `versionLine`,
// logs every other invocation's argv, exits 8 (as real ffmpeg does) on the
// option it doesn't know, and otherwise writes one frame for the output pattern.
function fakeFfmpeg(dir: string, versionLine: string, rejects: string): void {
  const script = `#!/bin/sh
for a in "$@"; do
  if [ "$a" = "-version" ]; then echo "${versionLine}"; exit 0; fi
done
echo "$@" >> "$FAKE_FFMPEG_LOG"
for a in "$@"; do
  if [ "$a" = "${rejects}" ]; then echo "Unrecognized option '${rejects.slice(1)}'." >&2; exit 8; fi
done
for last; do :; done
: > "$(printf "$last" 1)"
exit 0
`;
  const p = join(dir, "ffmpeg");
  writeFileSync(p, script);
  chmodSync(p, 0o755);
}

// Run extractFrames() in a fresh Node process (the version probe is cached
// per process) with the fake ffmpeg first on PATH. Returns the exit status,
// the logged ffmpeg argv lines and the child's output.
function runExtract(versionLine: string, rejects: string) {
  const root = mkdtempSync(join(tmpdir(), "ecmanim-ffver-"));
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    fakeFfmpeg(bin, versionLine, rejects);
    const log = join(root, "argv.log");
    writeFileSync(log, "");
    const code =
      `const { extractFrames } = await import(${JSON.stringify(ffmpegModule)});` +
      `const files = await extractFrames("in.mp4", { fps: 10, dir: ${JSON.stringify(join(root, "out"))} });` +
      `console.log(files.length);`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      env: { ...process.env, PATH: bin + delimiter + (process.env.PATH ?? ""), FAKE_FFMPEG_LOG: log },
      encoding: "utf8",
    });
    return { status: r.status, argv: readFileSync(log, "utf8").trim().split("\n"), stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("extractFrames on ffmpeg 9 passes -fps_mode, never -vsync", { skip: !posix && "needs a POSIX shell" }, () => {
  const r = runExtract("ffmpeg version 9.1 Copyright (c) 2000-2026 the FFmpeg developers", "-vsync");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "1");
  assert.equal(r.argv.length, 1);
  assert.match(r.argv[0], /-fps_mode passthrough/);
  assert.doesNotMatch(r.argv[0], /-vsync/);
});

test("extractFrames on ffmpeg 4.4 keeps -vsync 0", { skip: !posix && "needs a POSIX shell" }, () => {
  const r = runExtract("ffmpeg version 4.4.2 Copyright (c) 2000-2021 the FFmpeg developers", "-fps_mode");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "1");
  assert.match(r.argv[0], /-vsync 0/);
  assert.doesNotMatch(r.argv[0], /-fps_mode/);
});
