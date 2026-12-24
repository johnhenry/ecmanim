// Voice clip cache (#175): word-timing JSON beside a clip, opt-in readable
// names, hand-recording override, and ElevenLabs /with-timestamps (stubbed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { voiceover } from "../src/voiceover/voiceover.ts";
import {
  registerTTSProvider, silentProvider, elevenLabsProvider, openaiProvider,
  readTimingSidecar, writeTimingSidecar, timingSidecarPath, wordsFromCharacterTimings,
} from "../src/voiceover/providers.ts";
import { Scene } from "../src/scene/Scene.ts";

const has = (bin: string) => { try { execSync(`${bin} -version`, { stdio: "ignore" }); return true; } catch { return false; } };
const FFMPEG = has("ffmpeg") && has("ffprobe");
const freshDir = (n: string) => mkdtempSync(join(tmpdir(), `ecm-voice-${n}-`));
const freshScene = () => { const s = new Scene({ fps: 30 }); s.frameHandler = async () => {}; return s; };
const hashName = (provider: string, text: string) => createHash("sha1").update(provider + "|" + text).digest("hex").slice(0, 16);
const tone = (file: string, seconds: number) => execSync(`ffmpeg -v error -f lavfi -i sine=frequency=440:sample_rate=22050 -t ${seconds} -y "${file}"`, { stdio: "ignore" });

const WORDS = [
  { word: "First", startMs: 0, endMs: 300 },
  { word: "then", startMs: 900, endMs: 1100 },
  { word: "second", startMs: 1500, endMs: 1900 },
];

// --- slice 1: the timing JSON ------------------------------------------------

test("timing JSON: write, read back, and reject what does not belong to the clip", async () => {
  const dir = freshDir("sidecar");
  try {
    const clip = join(dir, "abc.mp3");
    assert.equal(timingSidecarPath(clip), join(dir, "abc.json"));
    assert.equal(await readTimingSidecar(clip), null, "none yet");
    assert.equal(await writeTimingSidecar(clip, { durationSeconds: 2, wordBoundaries: WORDS }), join(dir, "abc.json"));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "abc.json"), "utf8")), { version: 1, file: "abc.mp3", durationSeconds: 2, wordBoundaries: WORDS });
    assert.deepEqual(await readTimingSidecar(clip), { version: 1, file: "abc.mp3", durationSeconds: 2, wordBoundaries: WORDS });
    // The same JSON does not describe another audio file with that name.
    assert.equal(await readTimingSidecar(join(dir, "abc.wav")), null);
    // A hand-written one without `file` applies to any extension.
    writeFileSync(join(dir, "abc.json"), JSON.stringify({ version: 1, wordBoundaries: WORDS }));
    assert.deepEqual((await readTimingSidecar(join(dir, "abc.wav")))!.wordBoundaries, WORDS);
    // Unknown versions and malformed words are ignored, not half-read.
    writeFileSync(join(dir, "abc.json"), JSON.stringify({ version: 2, wordBoundaries: WORDS }));
    assert.equal(await readTimingSidecar(clip), null);
    writeFileSync(join(dir, "abc.json"), JSON.stringify({ version: 1, wordBoundaries: [{ word: "x" }] }));
    assert.equal(await readTimingSidecar(clip), null);
    writeFileSync(join(dir, "abc.json"), "not json");
    assert.equal(await readTimingSidecar(clip), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("voiceover(): a custom provider's word timings are kept beside the clip and come back on a cache hit", async () => {
  const dir = freshDir("custom");
  try {
    let calls = 0;
    registerTTSProvider({
      name: "timed-once",
      available: () => true,
      async synthesize(_text, opts = {}) {
        const file = join(opts.cacheDir!, "clip.wav");
        // The first call "synthesizes" and has timings; later calls are cache hits without them.
        return ++calls === 1 ? { file, durationSeconds: 2, wordBoundaries: WORDS } : { file, durationSeconds: 2 };
      },
    });
    const text = "First <bookmark mark='a'/> then <bookmark mark='b'/> second";
    const first = await voiceover(freshScene(), text, () => {}, { provider: "timed-once", cacheDir: dir });
    assert.equal(first.timingSource, "word-boundaries");
    assert.ok(existsSync(join(dir, "clip.json")), "the timings were written beside the clip");

    const again = await voiceover(freshScene(), text, () => {}, { provider: "timed-once", cacheDir: dir });
    assert.equal(calls, 2);
    assert.equal(again.timingSource, "word-boundaries", "the cache hit still has word timings");
    assert.equal(again.timeAtBookmark("a"), 0.9);
    assert.equal(again.timeAtBookmark("b"), 1.5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("voiceover(): nothing is written beside a clip outside the cache directory, and no JSON means proportional timing as before", async () => {
  const cache = freshDir("cache"), elsewhere = freshDir("elsewhere");
  try {
    registerTTSProvider({
      name: "elsewhere",
      available: () => true,
      async synthesize() { return { file: join(elsewhere, "mine.wav"), durationSeconds: 2, wordBoundaries: WORDS }; },
    });
    registerTTSProvider({
      name: "plain",
      available: () => true,
      async synthesize() { return { file: join(elsewhere, "plain.wav"), durationSeconds: 2 }; },
    });
    await voiceover(freshScene(), "First then second", () => {}, { provider: "elsewhere", cacheDir: cache });
    assert.deepEqual(readdirSync(elsewhere), [], "the provider's own directory is left alone");
    assert.deepEqual(readdirSync(cache), []);
    const t = await voiceover(freshScene(), "ab <bookmark mark='m'/> cd", () => {}, { provider: "plain", cacheDir: cache });
    assert.equal(t.timingSource, "proportional");
    assert.ok(Math.abs(t.timeAtBookmark("m") - (3 / 6) * 2) < 1e-9);
  } finally { rmSync(cache, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }); }
});

// --- slice 2: readable names (opt-in) ----------------------------------------

test("readableNames: off by default (plain hash name); on, new clips are <slug>-<hash> and old clips still hit", async () => {
  const dir = freshDir("names");
  try {
    const text = "Hello, World! It's a 3.14 day";
    const hash = hashName("silent", text);
    const plain = await silentProvider.synthesize(text, { cacheDir: dir });
    assert.equal(basename(plain.file), `${hash}.wav`, "the default name is unchanged");
    // The clip already cached under the hash name is used, not synthesized again under a new name.
    const kept = await silentProvider.synthesize(text, { cacheDir: dir, readableNames: true });
    assert.equal(kept.file, plain.file);

    const fresh = freshDir("names2");
    try {
      const named = await silentProvider.synthesize(text, { cacheDir: fresh, readableNames: true });
      assert.equal(basename(named.file), `hello-world-it-s-a-3-14-day-${hash}.wav`);
      assert.equal(named.durationSeconds, plain.durationSeconds);
      const long = await silentProvider.synthesize("word ".repeat(40).trim(), { cacheDir: fresh, readableNames: true });
      assert.match(basename(long.file), /^word(-word){7}-[0-9a-f]{16}\.wav$/, "the slug is cut at 40 characters on a word boundary");
      const symbols = await silentProvider.synthesize("?!", { cacheDir: fresh, readableNames: true });
      assert.match(basename(symbols.file), /^[0-9a-f]{16}\.wav$/, "no letters or digits: the plain hash name");
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- slice 3: recording override ---------------------------------------------

test("a hand recording with the clip's name wins over synthesis; duration comes from ffprobe", { skip: !FFMPEG }, async () => {
  const dir = freshDir("rec");
  try {
    const text = "one two three four five six seven eight";
    const synthesized = await silentProvider.synthesize(text, { cacheDir: dir });
    assert.equal(synthesized.recorded, undefined);
    const stem = basename(synthesized.file, ".wav");
    tone(join(dir, `${stem}.mp3`), 1.5);

    const rec = await silentProvider.synthesize(text, { cacheDir: dir });
    assert.equal(rec.file, join(dir, `${stem}.mp3`));
    assert.equal(rec.recorded, true);
    assert.ok(Math.abs(rec.durationSeconds - 1.5) < 0.1, `ffprobe duration ${rec.durationSeconds}`);
    assert.notEqual(rec.durationSeconds, synthesized.durationSeconds);
    assert.equal(rec.wordBoundaries, undefined);

    // In a scene: the recording is the sound, timing is proportional over its real length.
    const scene = freshScene();
    const t = await voiceover(scene, "one two three four <bookmark mark='half'/>five six seven eight", () => {}, { provider: "silent", cacheDir: dir });
    assert.equal(scene.sounds[0].file, rec.file);
    assert.equal(t.duration, rec.durationSeconds);
    assert.equal(t.timingSource, "proportional");

    // A timing JSON for the recording wins over the proportional estimate.
    writeFileSync(join(dir, `${stem}.json`), JSON.stringify({ version: 1, file: `${stem}.mp3`, wordBoundaries: [
      { word: "one", startMs: 0, endMs: 100 }, { word: "two", startMs: 100, endMs: 200 }, { word: "three", startMs: 200, endMs: 300 },
      { word: "four", startMs: 300, endMs: 400 }, { word: "five", startMs: 1234, endMs: 1300 }, { word: "six", startMs: 1300, endMs: 1350 },
      { word: "seven", startMs: 1350, endMs: 1400 }, { word: "eight", startMs: 1400, endMs: 1500 },
    ] }));
    const timed = await voiceover(freshScene(), "one two three four <bookmark mark='half'/>five six seven eight", () => {}, { provider: "silent", cacheDir: dir });
    assert.equal(timed.timingSource, "word-boundaries");
    assert.equal(timed.timeAtBookmark("half"), 1.234);
    assert.equal((await silentProvider.synthesize(text, { cacheDir: dir })).wordBoundaries!.length, 8);

    // Removing the recording gives the synthesized clip back.
    rmSync(join(dir, `${stem}.mp3`));
    assert.equal((await silentProvider.synthesize(text, { cacheDir: dir })).file, synthesized.file);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a recording stands in for a network provider with no key and no request", { skip: !FFMPEG }, async () => {
  const dir = freshDir("nokey");
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => { requests++; throw new Error("no network in tests"); }) as any;
  try {
    const text = "Committed narration";
    const hash = createHash("sha1").update("openai|" + text).digest("hex").slice(0, 16);
    tone(join(dir, `committed-narration-${hash}.wav`), 0.8); // the readable name works too
    const r = await openaiProvider.synthesize(text, { cacheDir: dir });
    assert.equal(r.recorded, true);
    assert.equal(basename(r.file), `committed-narration-${hash}.wav`);
    assert.ok(Math.abs(r.durationSeconds - 0.8) < 0.1);
    assert.equal(requests, 0);
    // A stray .aiff (the system provider's intermediate file on macOS) is not a recording.
    const other = "Another line";
    const h2 = createHash("sha1").update("system|" + other).digest("hex").slice(0, 16);
    copyFileSync(r.file, join(dir, `${h2}.aiff`));
    copyFileSync(r.file, join(dir, `${h2}.wav`));
    const { systemProvider } = await import("../src/voiceover/providers.ts");
    assert.equal(basename((await systemProvider.synthesize(other, { cacheDir: dir })).file), `${h2}.wav`);
  } finally { globalThis.fetch = realFetch; rmSync(dir, { recursive: true, force: true }); }
});

// --- slice 4: ElevenLabs /with-timestamps (stubbed fetch, no paid call) -------

test("wordsFromCharacterTimings groups characters into words at whitespace", () => {
  const chars = [..."Hi, you  all"];
  const starts = chars.map((_, i) => i * 0.1);
  const ends = chars.map((_, i) => i * 0.1 + 0.1);
  assert.deepEqual(wordsFromCharacterTimings({ characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends }), [
    { word: "Hi,", startMs: 0, endMs: 300 },
    { word: "you", startMs: 400, endMs: 700 },
    { word: "all", startMs: 900, endMs: 1200 },
  ]);
  assert.deepEqual(wordsFromCharacterTimings(null), []);
  assert.deepEqual(wordsFromCharacterTimings({ characters: [" "] }), []);
});

function stubElevenLabs(text: string) {
  const calls: Array<{ url: string; body: any; key: string }> = [];
  const chars = [...text];
  const fake = async (url: any, init: any) => {
    calls.push({ url: String(url), body: JSON.parse(init.body), key: init.headers["xi-api-key"] });
    if (String(url).endsWith("/with-timestamps")) {
      return new Response(JSON.stringify({
        audio_base64: Buffer.from("FAKE-MP3-WITH-TIMINGS").toString("base64"),
        alignment: {
          characters: chars,
          character_start_times_seconds: chars.map((_, i) => i * 0.1),
          character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1),
        },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response(Buffer.from("FAKE-MP3-PLAIN"), { status: 200 });
  };
  return { calls, fake };
}

test("ElevenLabs: the plain endpoint by default (no timings); timestamps: true uses /with-timestamps and caches the timings", async () => {
  const dir = freshDir("el");
  const realFetch = globalThis.fetch, realKey = process.env.ELEVENLABS_API_KEY;
  const text = "First then second";
  const { calls, fake } = stubElevenLabs(text);
  globalThis.fetch = fake as any;
  process.env.ELEVENLABS_API_KEY = "test-key-not-real";
  try {
    // Default: exactly the request made before, and no word timings.
    const plain = await elevenLabsProvider.synthesize(text, { cacheDir: dir });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM");
    assert.deepEqual(calls[0].body, { text, model_id: "eleven_multilingual_v2" });
    assert.equal(plain.wordBoundaries, undefined);
    assert.equal(readFileSync(plain.file, "utf8"), "FAKE-MP3-PLAIN");
    assert.equal(existsSync(timingSidecarPath(plain.file)), false);
    assert.equal(basename(plain.file), `${hashName("elevenlabs", text)}.mp3`);

    // Opt in: the clip is cached but has no timings yet, so one request to /with-timestamps.
    const timed = await elevenLabsProvider.synthesize(text, { cacheDir: dir, timestamps: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "https://api.elevenlabs.io/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM/with-timestamps");
    assert.deepEqual(calls[1].body, { text, model_id: "eleven_multilingual_v2" });
    assert.equal(calls[1].key, "test-key-not-real");
    assert.equal(timed.file, plain.file, "same clip file");
    assert.equal(readFileSync(timed.file, "utf8"), "FAKE-MP3-WITH-TIMINGS");
    assert.deepEqual(timed.wordBoundaries, [
      { word: "First", startMs: 0, endMs: 500 },
      { word: "then", startMs: 600, endMs: 1000 },
      { word: "second", startMs: 1100, endMs: 1700 },
    ]);
    assert.ok(timed.durationSeconds > 0, "falls back to the last word's end when ffprobe cannot read the clip");
    // The API key is not in the timing JSON or the file name.
    assert.equal(readFileSync(timingSidecarPath(timed.file), "utf8").includes("test-key-not-real"), false);

    // A cache hit: no request, timings from the JSON.
    const hit = await elevenLabsProvider.synthesize(text, { cacheDir: dir, timestamps: true });
    assert.equal(calls.length, 2);
    assert.deepEqual(hit.wordBoundaries, timed.wordBoundaries);

    // In a scene the bookmarks are word-exact.
    const t = await voiceover(freshScene(), "First <bookmark mark='a'/>then <bookmark mark='b'/>second", () => {}, { provider: "elevenlabs", cacheDir: dir, timestamps: true });
    assert.equal(calls.length, 2);
    assert.equal(t.timingSource, "word-boundaries");
    assert.equal(t.timeAtBookmark("a"), 0.6);
    assert.equal(t.timeAtBookmark("b"), 1.1);

    // A voice and model are passed through and keyed apart.
    await elevenLabsProvider.synthesize(text, { cacheDir: dir, timestamps: true, voice: "VOICE9", model: "eleven_turbo_v2" });
    assert.equal(calls[2].url, "https://api.elevenlabs.io/v1/text-to-speech/VOICE9/with-timestamps");
    assert.equal(calls[2].body.model_id, "eleven_turbo_v2");
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = realKey;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ElevenLabs timestamps: an HTTP error or a response without audio fails clearly and writes nothing", async () => {
  const dir = freshDir("elerr");
  const realFetch = globalThis.fetch, realKey = process.env.ELEVENLABS_API_KEY;
  process.env.ELEVENLABS_API_KEY = "test-key-not-real";
  try {
    globalThis.fetch = (async () => new Response("nope", { status: 401 })) as any;
    await assert.rejects(elevenLabsProvider.synthesize("Hello there", { cacheDir: dir, timestamps: true }), /ElevenLabs TTS failed: 401/);
    globalThis.fetch = (async () => new Response("{}", { status: 200 })) as any;
    await assert.rejects(elevenLabsProvider.synthesize("Hello there", { cacheDir: dir, timestamps: true }), /no audio_base64/);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = realKey;
    rmSync(dir, { recursive: true, force: true });
  }
});
