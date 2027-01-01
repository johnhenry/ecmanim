// The voiceover providers hand caller-supplied strings (voice, text, cache
// path) to external programs. None of them may reach a shell. The programs are
// stand-ins on a private PATH that record their arguments, so this runs the
// same with or without say / espeak-ng / ffmpeg installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemProvider, silentProvider, audioDurationSeconds } from "../src/voiceover/providers.ts";

type Call = { bin: string; args: string[] };

/** Run `fn` with only the named stand-in programs on PATH; returns their calls (probes such as --version left out). */
async function withFakeBins(bins: string[], fn: (dir: string) => Promise<void>): Promise<Call[]> {
  const dir = mkdtempSync(join(tmpdir(), "ecm-voice-shell-"));
  const binDir = join(dir, "bin");
  const log = join(dir, "calls.jsonl");
  mkdirSync(binDir);
  writeFileSync(log, "");
  for (const bin of bins) {
    writeFileSync(join(binDir, bin), `#!${process.execPath}
const fs = require("node:fs");
const bin = ${JSON.stringify(bin)}, args = process.argv.slice(2);
if (args[0] === "-?" || args[0] === "--version") process.exit(bin === "say" ? 1 : 0);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ bin, args }) + "\\n");
const out = bin === "ffmpeg" ? args.at(-1) : bin === "ffprobe" ? null : args[args.indexOf(bin === "say" ? "-o" : "-w") + 1];
if (out) fs.writeFileSync(out, "audio");
if (bin === "ffprobe") console.log("1.5");
`, { mode: 0o755 });
  }
  const oldPath = process.env.PATH;
  process.env.PATH = binDir;
  try {
    await fn(dir);
    return readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } finally {
    process.env.PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Strings that create `marker` if a shell ever parses them, bare or inside double quotes. */
const hostile = (marker: string) => [`x"; : > "${marker}"; echo "`, `$(: > "${marker}")`, `\`: > "${marker}"\``, `x; : > ${marker}`];

const posix = { skip: process.platform === "win32" && "the speech programs here are POSIX shell scripts" };

test("system provider (say): a hostile voice name is one argument and runs nothing", posix, async () => {
  let voices: string[] = [];
  const calls = await withFakeBins(["say", "ffmpeg", "ffprobe"], async (dir) => {
    const marker = join(dir, "pwned");
    voices = hostile(marker);
    for (const voice of voices) {
      const r = await systemProvider.synthesize("hello there", { voice, cacheDir: join(dir, "cache") });
      assert.equal(existsSync(marker), false, `ran a command from the voice name: ${voice}`);
      assert.equal(r.durationSeconds, 1.5);
      assert.ok(existsSync(r.file));
    }
  });
  const says = calls.filter((c) => c.bin === "say");
  assert.deepEqual(says.map((c) => c.args[c.args.indexOf("-v") + 1]), voices);
  for (const c of says) assert.deepEqual(c.args.slice(-2), ["--", "hello there"]);
});

for (const [bin, bins] of [["say", ["say", "ffmpeg", "ffprobe"]], ["espeak-ng", ["espeak-ng", "ffprobe"]], ["espeak", ["espeak", "ffprobe"]]] as const) {
  test(`system provider (${bin}): narration reaches the program unchanged, also when it starts with "-"`, posix, async () => {
    let texts: string[] = [];
    const calls = await withFakeBins([...bins], async (dir) => {
      const marker = join(dir, "pwned");
      texts = [...hostile(marker), "-f /etc/hosts", `costs $5, a \\ and "quotes"`];
      for (const text of texts) await systemProvider.synthesize(text, { cacheDir: join(dir, "cache") });
      assert.equal(existsSync(marker), false, "ran a command from the text");
    });
    assert.deepEqual(calls.filter((c) => c.bin === bin).map((c) => c.args.slice(-2)), texts.map((t) => ["--", t]));
  });
}

test("a hostile cache directory runs nothing (system, silent, audioDurationSeconds)", posix, async () => {
  await withFakeBins(["say", "ffmpeg", "ffprobe"], async (dir) => {
    // A path cannot hold "/" in one segment, so the marker is relative to the working directory.
    const name = `ecm-voice-pwned-${process.pid}`;
    const cacheDir = join(dir, `$(: > ${name})`);
    try {
      const a = await systemProvider.synthesize("one two", { cacheDir });
      const b = await silentProvider.synthesize("one two", { cacheDir });
      assert.ok(existsSync(a.file) && existsSync(b.file));
      assert.equal(await audioDurationSeconds(a.file), 1.5);
      assert.equal(existsSync(name), false, "ran a command from the cache path");
    } finally { rmSync(name, { force: true }); }
  });
});

test("system provider: available() is false when no speech program is on PATH", posix, async () => {
  await withFakeBins(["ffmpeg"], async () => { assert.equal(await systemProvider.available(), false); });
  await withFakeBins(["say"], async () => { assert.equal(await systemProvider.available(), true); }); // its probe exits non-zero
  await withFakeBins(["espeak"], async () => { assert.equal(await systemProvider.available(), true); });
});
