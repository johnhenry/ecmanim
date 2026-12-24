import { test } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { parseBookmarks, voiceover } from "../src/voiceover/voiceover.ts";
import {
  registerTTSProvider, listTTSProviders, resolveTTSProvider, silentProvider,
} from "../src/voiceover/providers.ts";
import { Scene } from "../src/scene/Scene.ts";

function ffmpegAvailable() {
  try { execSync("ffmpeg -version", { stdio: "ignore" }); return true; } catch { return false; }
}

// A deterministic fake provider (no network / binaries) for orchestration tests.
registerTTSProvider({
  name: "fake",
  available: () => true,
  async synthesize(_text: string) {
    return { file: "/tmp/_mjs_fake_voice.wav", durationSeconds: 2.0 };
  },
});

function freshScene() {
  const s = new Scene({ fps: 30 });
  s.frameHandler = async () => {}; // no renderer needed
  return s;
}

test("parseBookmarks strips tags and records char positions", () => {
  const { clean, bookmarks } = parseBookmarks("First <bookmark mark='a'/> then <bookmark mark=\"b\"/> end.");
  assert.equal(clean, "First  then  end.");
  assert.equal(bookmarks.length, 2);
  assert.equal(bookmarks[0].name, "a");
  assert.equal(bookmarks[1].name, "b");
  assert.ok(bookmarks[0].charIndex < bookmarks[1].charIndex);
});

test("built-in providers are registered; silent is always available", async () => {
  const names = listTTSProviders();
  for (const n of ["silent", "system", "openai", "elevenlabs"]) assert.ok(names.includes(n));
  assert.equal(await silentProvider.available(), true);
  // With no keys/binaries preferred, resolves to silent.
  const p = await resolveTTSProvider("nonexistent");
  assert.ok(["silent", "system"].includes(p.name));
});

test("voiceover adds a sound, exposes duration, and advances scene time to the end", async () => {
  const scene = freshScene();
  let seenDuration = 0;
  const tracker = await voiceover(scene, "hello world", async (vt) => {
    seenDuration = vt.duration;
  }, { provider: "fake" });
  assert.equal(tracker.duration, 2.0);
  assert.equal(seenDuration, 2.0);
  assert.equal(scene.sounds.length, 1);
  assert.equal(scene.sounds[0].time, 0);
  // After the callback, remaining audio is waited out → time ~ duration.
  assert.ok(Math.abs(scene.time - 2.0) < 0.05, `scene.time=${scene.time}`);
});

test("waitUntilBookmark advances to the bookmark time (proportional without word timings)", async () => {
  const scene = freshScene();
  // "AAAA <bookmark/> BBBB" — bookmark ~ middle of the clean text.
  await voiceover(scene, "aaaa <bookmark mark='mid'/> bbbb", async (vt) => {
    assert.ok(Math.abs(scene.time - 0) < 0.05, "starts at 0");
    await vt.waitUntilBookmark("mid");
    const expected = vt.timeAtBookmark("mid");
    assert.ok(Math.abs(scene.time - expected) < 0.1, `at bookmark: ${scene.time} vs ${expected}`);
    assert.ok(expected > 0.5 && expected < 1.6, `mid bookmark ~1s of 2s clip: ${expected}`);
  }, { provider: "fake" });
});

test("silent provider synthesizes a real clip (skips without ffmpeg)", { skip: !ffmpegAvailable() }, async () => {
  const r = await silentProvider.synthesize("one two three four five");
  const { existsSync, statSync } = await import("node:fs");
  assert.ok(existsSync(r.file));
  assert.ok(statSync(r.file).size > 0);
  assert.ok(r.durationSeconds > 1 && r.durationSeconds < 5, `est duration ${r.durationSeconds}`);
});

test("tracker.timingSource reports proportional when the provider has no word timings", async () => {
  const scene = freshScene();
  const vt = await voiceover(scene, "hello <bookmark mark='x'/> world", async () => {}, { provider: "fake" });
  assert.equal(vt.timingSource, "proportional");
});

test("tracker.timingSource reports word-boundaries when the provider supplies them", async () => {
  registerTTSProvider({
    name: "fake-wb",
    available: () => true,
    synthesize: async (text) => ({
      file: "",
      durationSeconds: 2,
      wordBoundaries: text.split(/\s+/).map((w, i) => ({ word: w, startMs: i * 500, endMs: i * 500 + 400 })),
    }),
  });
  const scene = freshScene();
  const vt = await voiceover(scene, "hello <bookmark mark='x'/> world", async () => {}, { provider: "fake-wb" });
  assert.equal(vt.timingSource, "word-boundaries");
});

// ---- bookmark alignment against provider word timings (#174) -------------------------------------------------------

/** A provider that speaks exactly `words`, 1 s apart (word i starts at i seconds). */
function wordsProvider(name: string, words: string[]) {
  registerTTSProvider({
    name,
    available: () => true,
    synthesize: async () => ({
      file: "",
      durationSeconds: words.length,
      wordBoundaries: words.map((word, i) => ({ word, startMs: i * 1000, endMs: i * 1000 + 900 })),
    }),
  });
  return name;
}
async function bookmarkTimes(text: string, provider: string, names: string[]) {
  const vt = await voiceover(freshScene(), text, async () => {}, { provider });
  return names.map((n) => vt.timeAtBookmark(n));
}

test("bookmarks align on letters and digits: whitespace-separated words keep their word's start", async () => {
  const p = wordsProvider("wb-plain", ["one", "two", "three", "four"]);
  assert.deepEqual(
    await bookmarkTimes("<bookmark mark='a'/>one two <bookmark mark='b'/>three <bookmark mark='c'/>four<bookmark mark='d'/>", p, ["a", "b", "c", "d"]),
    // d follows the last word: it fires when that word ends.
    [0, 2, 3, 3.9],
  );
});

test("a bookmark after the last word fires at that word's end (#174)", async () => {
  const p = wordsProvider("wb-trailing", ["one", "two"]);
  assert.deepEqual(await bookmarkTimes("one two<bookmark mark='x'/>.", p, ["x"]), [1.9], "before closing punctuation");
  assert.deepEqual(await bookmarkTimes("one two <bookmark mark='x'/>", p, ["x"]), [1.9], "after a space");
  // Not after the last word: still that word's start, also when the provider spells it differently.
  assert.deepEqual(await bookmarkTimes("one <bookmark mark='x'/>two", p, ["x"]), [1]);
  assert.deepEqual(await bookmarkTimes("one <bookmark mark='x'/>2", p, ["x"]), [1]);

  const fake = (name: string, wordBoundaries: any[]) => {
    registerTTSProvider({ name, available: () => true, synthesize: async () => ({ file: "", durationSeconds: 2.5, wordBoundaries }) });
    return name;
  };
  const noEnd = fake("wb-no-end", [{ word: "one", startMs: 0 }, { word: "two", startMs: 1000 }]);
  assert.deepEqual(await bookmarkTimes("one two<bookmark mark='x'/>", noEnd, ["x"]), [2.5], "without endMs: the clip's end");
  // Words without text are counted, not aligned.
  const noText = fake("wb-no-text", [{ word: "", startMs: 0, endMs: 900 }, { word: "", startMs: 1000, endMs: 1900 }]);
  assert.deepEqual(
    await bookmarkTimes("one <bookmark mark='x'/>two<bookmark mark='y'/>", noText, ["x", "y"]),
    [1, 1.9],
  );
});

test("bookmarks align on letters and digits: free-standing punctuation is not a word", async () => {
  // The script has 7 whitespace tokens, the provider speaks 5 words.
  const p = wordsProvider("wb-punct", ["Well", "this", "side", "is", "a"]);
  assert.deepEqual(
    await bookmarkTimes("Well , <bookmark mark='x'/>this side - <bookmark mark='y'/>is <bookmark mark='z'/>a", p, ["x", "y", "z"]),
    [1, 3, 4],
  );
});

test("bookmarks align on letters and digits: a number the provider splits differently", async () => {
  const p = wordsProvider("wb-number", ["Pi", "is", "3", "14", "about"]);
  assert.deepEqual(
    await bookmarkTimes("Pi is 3.14 <bookmark mark='x'/>about", p, ["x"]),
    [4],
  );
});

test("bookmarks align on letters and digits: text without spaces (CJK)", async () => {
  const p = wordsProvider("wb-cjk", ["这", "一边", "是", "甲"]);
  assert.deepEqual(
    await bookmarkTimes("这一边<bookmark mark='x'/>是<bookmark mark='y'/>甲", p, ["x", "y"]),
    [2, 3],
  );
});

test("bookmarks stay aligned around a word the provider spells differently from the script", async () => {
  // "3" is spoken as "three" and "&" as "and"; the words around them still line up.
  const p = wordsProvider("wb-spelled", ["take", "three", "steps", "and", "stop", "here"]);
  assert.deepEqual(
    await bookmarkTimes("take 3 <bookmark mark='x'/>steps & <bookmark mark='y'/>stop <bookmark mark='z'/>here", p, ["x", "y", "z"]),
    [2, 4, 5],
  );
});

// ---- clip cache key (#175) ----------------------------------------------------------------------------------------

test("the clip cache keys on the settings that change the audio, and keeps the old name when none is set", async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join, basename } = await import("node:path");
  const { createHash } = await import("node:crypto");
  const cacheDir = mkdtempSync(join(tmpdir(), "ecmanim-voice-key-"));
  try {
    const text = "one two three four five six";
    const plain = await silentProvider.synthesize(text, { cacheDir });
    const slow = await silentProvider.synthesize(text, { cacheDir, speed: 1 });
    // A slower clip is a different clip: before, both calls shared one file, so whichever ran first was replayed.
    assert.notEqual(slow.file, plain.file);
    assert.ok(slow.durationSeconds > plain.durationSeconds);
    assert.equal((await silentProvider.synthesize(text, { cacheDir, speed: 1 })).file, slow.file, "same settings, same file");
    // No setting given: the name is the one earlier releases wrote, so existing caches still hit.
    assert.equal(basename(plain.file), createHash("sha1").update("silent|" + text).digest("hex").slice(0, 16) + ".wav");
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
