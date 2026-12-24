import { test } from "node:test";
import assert from "node:assert/strict";
import {
  webSpeechProvider, browserVoiceover, cancelWebSpeech, clearWebSpeechMeasurements, proportionalWordBoundaries,
} from "../src/voiceover/web-speech.ts";
import { getTTSProvider } from "../src/voiceover/providers.ts";
import type { TTSResult } from "../src/voiceover/providers.ts";
import { Scene } from "../src/scene/Scene.ts";

// A stand-in for speechSynthesis with a clock the test moves by hand.
function stubSpeech() {
  let clock = 0;
  const spoken: any[] = [];
  let cancelled = 0;
  class Utterance {
    text: string;
    lang = ""; rate = 1; pitch = 1; volume = 1; voice: any = null;
    onstart: any; onboundary: any; onend: any; onerror: any;
    constructor(text: string) { this.text = text; }
  }
  const synth = {
    speak(u: any) { spoken.push(u); },
    cancel() { cancelled++; },
    getVoices() { return [{ name: "Ada", voiceURI: "urn:ada" }, { name: "Bob", voiceURI: "urn:bob" }]; },
  };
  return {
    synth, Utterance, spoken,
    now: () => clock,
    advance(ms: number) { clock += ms; },
    get cancelled() { return cancelled; },
    opts(extra: object = {}) { return { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance, now: () => clock, ...extra }; },
  };
}

function freshScene() {
  const s = new Scene({ fps: 30 });
  s.frameHandler = async () => {};
  return s;
}

test("web-speech is registered, and reports unavailable where there is no speechSynthesis", async () => {
  assert.equal(getTTSProvider("web-speech"), webSpeechProvider);
  assert.equal(await webSpeechProvider.available(), false);
  await assert.rejects(() => webSpeechProvider.synthesize("hello"), /needs speechSynthesis/);
});

test("synthesize speaks at once and returns a file-less result with an estimated duration", async () => {
  clearWebSpeechMeasurements();
  const s = stubSpeech();
  const r = await webSpeechProvider.synthesize("one two three four five six seven eight nine ten eleven twelve thirteen", s.opts({ voice: "Bob", language: "en-GB", rate: 2 }));
  assert.equal(s.spoken.length, 1);
  assert.equal(s.spoken[0].text, "one two three four five six seven eight nine ten eleven twelve thirteen");
  assert.equal(s.spoken[0].voice.name, "Bob");
  assert.equal(s.spoken[0].lang, "en-GB");
  assert.equal(s.spoken[0].rate, 2);
  assert.equal(r.file, "");
  assert.equal(r.live, true);
  assert.equal(r.durationSource, "estimated");
  assert.equal(r.wordBoundaries, undefined);
  // 13 words at 2.6 words per second, twice as fast.
  assert.ok(Math.abs(r.durationSeconds - 13 / (2.6 * 2)) < 1e-9);
  // The result is still a TTSResult: `file` stays a string.
  const asBase: TTSResult = r;
  assert.equal(typeof asBase.file, "string");
  r.cancel();
});

test("boundary events are timed on the provider's own clock and reused by the next call", async () => {
  clearWebSpeechMeasurements();
  const s = stubSpeech();
  const text = "alpha beta gamma";
  const r = await webSpeechProvider.synthesize(text, s.opts());
  const u = s.spoken[0];
  s.advance(50); u.onstart();
  u.onboundary({ name: "word", charIndex: 0, charLength: 5, elapsedTime: 12345 });
  s.advance(400); u.onboundary({ name: "word", charIndex: 6 });            // no charLength: read to the next space
  s.advance(100); u.onboundary({ name: "sentence", charIndex: 0 });        // not a word: ignored
  s.advance(200); u.onboundary({ name: "word", charIndex: 11, charLength: 5 });
  s.advance(300); u.onend();
  const m = await r.finished;
  assert.equal(m.completed, true);
  assert.equal(m.boundarySource, "boundary-events");
  assert.equal(m.durationSeconds, 1.0);
  assert.deepEqual(m.wordBoundaries, [
    { word: "alpha", startMs: 0, endMs: 400 },
    { word: "beta", startMs: 400, endMs: 700 },
    { word: "gamma", startMs: 700, endMs: 1000 },
  ]);

  // Same text and settings again: the measured values come back up front.
  const again = await webSpeechProvider.synthesize(text, s.opts());
  assert.equal(again.durationSource, "measured");
  assert.equal(again.durationSeconds, 1.0);
  assert.deepEqual(again.wordBoundaries, m.wordBoundaries);
  // Another voice is another utterance: estimated again.
  const other = await webSpeechProvider.synthesize(text, s.opts({ voice: "Ada" }));
  assert.equal(other.durationSource, "estimated");
  cancelWebSpeech();
});

test("without boundary events the measurement spreads words by character position", async () => {
  clearWebSpeechMeasurements();
  const s = stubSpeech();
  const r = await webSpeechProvider.synthesize("ab cd", s.opts());
  s.spoken[0].onstart();
  s.advance(1000);
  s.spoken[0].onend();
  const m = await r.finished;
  assert.equal(m.boundarySource, "proportional");
  assert.deepEqual(m.wordBoundaries, proportionalWordBoundaries("ab cd", 1));
  assert.deepEqual(m.wordBoundaries, [
    { word: "ab", startMs: 0, endMs: 400 },
    { word: "cd", startMs: 600, endMs: 1000 },
  ]);
  // A proportional split is not passed off as word timings on the next call.
  const again = await webSpeechProvider.synthesize("ab cd", s.opts());
  assert.equal(again.durationSource, "measured");
  assert.equal(again.wordBoundaries, undefined);
  again.cancel();
});

test("cancel and errors settle `finished` as not completed and are not kept", async () => {
  clearWebSpeechMeasurements();
  const s = stubSpeech();
  const a = await webSpeechProvider.synthesize("to be cancelled", s.opts());
  a.cancel();
  assert.equal(s.cancelled, 1);
  assert.equal((await a.finished).completed, false);

  const b = await webSpeechProvider.synthesize("to fail", s.opts());
  s.spoken[1].onerror({ error: "synthesis-failed" });
  assert.equal((await b.finished).completed, false);

  const c = await webSpeechProvider.synthesize("to be cancelled", s.opts());
  assert.equal(c.durationSource, "estimated");
  cancelWebSpeech();
  assert.equal((await c.finished).completed, false);
});

test("browser voiceover(): speaks live, adds no sound to the scene, and advances scene time by the estimate", async () => {
  clearWebSpeechMeasurements();
  const s = stubSpeech();
  const g = globalThis as any;
  const had = { ss: g.speechSynthesis, u: g.SpeechSynthesisUtterance };
  g.speechSynthesis = s.synth;
  g.SpeechSynthesisUtterance = s.Utterance;
  try {
    assert.equal(await webSpeechProvider.available(), true);
    const scene = freshScene();
    let at = -1;
    const tracker = await browserVoiceover(scene, "one two <bookmark mark='m'/> three four", async (vt) => {
      await vt.waitUntilBookmark("m");
      at = scene.time;
    }, { now: s.now });
    assert.equal(s.spoken.length, 1);
    assert.equal(s.spoken[0].text, "one two  three four");
    assert.equal(scene.sounds.length, 0);
    assert.equal(tracker.timingSource, "proportional");
    const estimate = 4 / 2.6;
    assert.ok(Math.abs(tracker.duration - estimate) < 1e-9);
    assert.ok(Math.abs(scene.time - estimate) < 0.05, `scene.time=${scene.time}`);
    assert.ok(at > 0 && at < estimate);
    cancelWebSpeech();
  } finally {
    g.speechSynthesis = had.ss;
    g.SpeechSynthesisUtterance = had.u;
  }
});

test("browser voiceover() throws, and does not fall back to a Node provider, when its provider cannot run", async () => {
  const scene = freshScene();
  await assert.rejects(() => browserVoiceover(scene, "hello", async () => {}), /"web-speech" provider is not available here/);
  await assert.rejects(() => browserVoiceover(scene, "hello", async () => {}, { provider: "nope" }), /no provider "nope"/);
  assert.equal(scene.time, 0);
});

test("the browser entries export voiceover and the provider; ./node keeps its own voiceover", async () => {
  const browser: any = await import("../src/browser.ts");
  assert.equal(browser.voiceover, browserVoiceover);
  assert.equal(browser.webSpeechProvider, webSpeechProvider);
  const node: any = await import("../src/node.ts");
  assert.notEqual(node.voiceover, browserVoiceover);
  assert.equal(node.webSpeechProvider, undefined);
});
