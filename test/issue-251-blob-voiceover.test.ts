import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openaiBlobProvider, elevenLabsBlobProvider, registerTTSProvider, voiceover, Scene,
} from "../src/browser.ts";
import { mixSounds } from "../src/scene_audio.ts";
import { elevenLabsProvider, openaiProvider, readTimingSidecar } from "../src/voiceover/providers.ts";

const g = globalThis as any;
const saved = { fetch: g.fetch, Offline: g.OfflineAudioContext };
interface Call { url: string; headers: Record<string, string>; body: any }
let calls: Call[] = [];
let respond: (call: Call) => Response;

before(() => {
  g.OfflineAudioContext = class {
    async decodeAudioData(b: ArrayBuffer) { if (b.byteLength < 4) throw new Error("not audio"); return { duration: b.byteLength / 10 }; }
  };
  g.fetch = async (url: string, init: any = {}) => {
    const call = { url: String(url), headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    return respond(call);
  };
});
after(() => { g.fetch = saved.fetch; g.OfflineAudioContext = saved.Offline; });
const audio = (n = 20) => new Response(new Uint8Array(n));
const reset = (r: typeof respond = () => audio()) => { calls = []; respond = r; };

test("OpenAI: request, Blob URL, real duration", async () => {
  reset();
  const p = openaiBlobProvider({ apiKey: "test-key" });
  assert.equal(p.name, "openai");
  assert.equal(p.available(), true);
  const r = await p.synthesize("Hello.", { voice: "nova" });
  assert.deepEqual(calls, [{
    url: "https://api.openai.com/v1/audio/speech",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test-key" },
    body: { model: "gpt-4o-mini-tts", voice: "nova", input: "Hello." },
  }]);
  assert.match(r.file, /^blob:/);
  assert.equal(r.durationSeconds, 2);
  assert.equal(r.blob.size, 20);
  assert.equal(r.wordBoundaries, undefined);
  p.clear();
});

test("ElevenLabs: own route without a key, escaped voice, word timings on request", async () => {
  reset((c) => c.url.endsWith("/with-timestamps")
    ? Response.json({ audio_base64: btoa("0123456789"), alignment: { characters: [..."hi you"], character_start_times_seconds: [0, .1, .2, .3, .4, .5], character_end_times_seconds: [.1, .2, .3, .4, .5, .6] } })
    : audio());
  const p = elevenLabsBlobProvider({ baseUrl: "/api/el/", headers: { "x-session": "s" }, voice: "a/b?c" });
  await p.synthesize("hi you");
  assert.equal(calls[0].url, "/api/el/text-to-speech/a%2Fb%3Fc");
  assert.deepEqual(calls[0].headers, { "Content-Type": "application/json", "x-session": "s" });
  const r = await p.synthesize("hi you", { timestamps: true });
  assert.equal(calls[1].url, "/api/el/text-to-speech/a%2Fb%3Fc/with-timestamps");
  assert.deepEqual(r.wordBoundaries!.map((w) => w.word), ["hi", "you"]);
  assert.equal(r.durationSeconds, 1);
  assert.equal(await r.blob.text(), "0123456789");
  p.clear();
});

test("one request per text and settings, also for calls at the same time; a failure is not kept; clear() forgets", async () => {
  let fail = true;
  reset(() => (fail ? new Response("bad key test-key", { status: 401 }) : audio()));
  const p = openaiBlobProvider({ apiKey: async () => "test-key" });
  await assert.rejects(p.synthesize("a"), (e: Error) => /401/.test(e.message) && !/test-key/.test(e.message));
  fail = false;
  const [a, b] = await Promise.all([p.synthesize("a"), p.synthesize("a")]);
  assert.equal(a.file, b.file);
  assert.equal(calls.length, 2);
  await p.synthesize("a", { voice: "echo" });
  assert.equal(calls.length, 3);
  p.clear();
  assert.notEqual((await p.synthesize("a")).file, a.file);
  p.clear();
});

test("a voice id that would send the request to another path is refused, in a page and in Node", async (t) => {
  reset();
  const key = process.env.ELEVENLABS_API_KEY;
  t.after(() => { if (key === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = key; });
  process.env.ELEVENLABS_API_KEY = "test-key";
  const cacheDir = mkdtempSync(join(tmpdir(), "ecmanim-251-"));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  for (const p of [elevenLabsBlobProvider({ apiKey: "test-key" }), elevenLabsProvider]) for (const timestamps of [false, true]) {
    for (const voice of [".", "..", ""]) await assert.rejects(p.synthesize("a", { voice, timestamps, cacheDir }), /not a voice id/);
  }
  assert.equal(calls.length, 0);
  await elevenLabsProvider.synthesize("a", { voice: "../../x?y", cacheDir });
  assert.equal(calls[0].url, "https://api.elevenlabs.io/v1/text-to-speech/..%2F..%2Fx%3Fy");
});

test("the key is in no error: a key that is no header value, a response that quotes it", async (t) => {
  const saved = { o: process.env.OPENAI_API_KEY, e: process.env.ELEVENLABS_API_KEY };
  t.after(() => {
    if (saved.o === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved.o;
    if (saved.e === undefined) delete process.env.ELEVENLABS_API_KEY; else process.env.ELEVENLABS_API_KEY = saved.e;
  });
  const cacheDir = mkdtempSync(join(tmpdir(), "ecmanim-251-"));
  t.after(() => rmSync(cacheDir, { recursive: true, force: true }));
  const quiet = (re: RegExp) => (e: Error) => { assert.match(e.message, re); assert.doesNotMatch(String(e.stack) + String(e.cause), /k3y/); return true; };
  reset();
  for (const bad of ["k3y\nx", "k3y\u200b"]) {
    process.env.OPENAI_API_KEY = process.env.ELEVENLABS_API_KEY = bad.replace("\u200b", "\r\n x");
    for (const p of [openaiBlobProvider({ apiKey: bad }), elevenLabsBlobProvider({ apiKey: () => bad }), openaiBlobProvider({ baseUrl: "/x", headers: { "x-session": bad } }), openaiProvider, elevenLabsProvider]) {
      await assert.rejects(p.synthesize("a", { cacheDir }), quiet(/character that cannot be sent/));
    }
  }
  assert.equal(calls.length, 0);
  reset(() => new Response("k3y is not valid"));
  process.env.ELEVENLABS_API_KEY = "k3y";
  for (const p of [elevenLabsBlobProvider({ apiKey: "k3y" }), elevenLabsProvider]) {
    await assert.rejects(p.synthesize("a", { timestamps: true, cacheDir }), quiet(/ElevenLabs TTS failed: the response is not JSON/));
  }
});

test("clear() leaves a request under way alone, so its caller gets a URL that works", async () => {
  let answer = () => {};
  reset();
  const plain = g.fetch;
  g.fetch = async (...a: any[]) => { if (String(a[0]).startsWith("blob:")) return saved.fetch(a[0]); await new Promise<void>((r) => { answer = r; }); return plain(...a); };
  try {
    const p = openaiBlobProvider({ baseUrl: "/tts" });
    const pending = p.synthesize("a");
    await new Promise((r) => setTimeout(r, 5));
    p.clear();
    answer();
    const { file } = await pending;
    await new Promise((r) => setTimeout(r, 5));
    assert.equal((await (await g.fetch(file)).blob()).size, 20);
    assert.equal((await p.synthesize("a")).file, file);
    p.clear();
    await assert.rejects(g.fetch(file));
  } finally { g.fetch = plain; }
});

test("without a key or a route it is unavailable and sends nothing", async () => {
  reset();
  assert.equal(openaiBlobProvider().available(), false);
  await assert.rejects(openaiBlobProvider().synthesize("a"), /baseUrl.*apiKey/);
  assert.equal(calls.length, 0);
});

test("the browser voiceover() uses the provider and reports the wait", async (t) => {
  reset(() => audio());
  const plain = g.fetch;
  t.after(() => { g.fetch = plain; });
  g.fetch = async (...a: any[]) => { await new Promise((r) => setTimeout(r, 60)); return plain(...a); };
  registerTTSProvider(openaiBlobProvider({ name: "blob-test", baseUrl: "/tts" }));
  const scene = new Scene({ fps: 10 });
  scene.frameHandler = async () => {};
  let waited = 0;
  scene.onExternalWait = (ms) => { waited += ms; };
  await voiceover(scene, "one two", (vt) => { assert.equal(vt.duration, 2); }, { provider: "blob-test" });
  assert.equal(scene.sounds.length, 1);
  assert.match(scene.sounds[0].file, /^blob:/);
  assert.ok(waited >= 50, `reported ${waited} ms`);
  assert.ok(Math.abs(scene.time - 2) < 1e-6);
});

test("readTimingSidecar still returns null for a file that has none", async () => {
  assert.equal(await readTimingSidecar("/no/such/clip.mp3"), null);
});

test("mixSounds: nothing to mix is null; a sound that cannot be loaded is an error naming it", async () => {
  reset(() => new Response("", { status: 404 }));
  assert.equal(await mixSounds([], 2), null);
  assert.equal(await mixSounds([{ file: "late.mp3", time: 3 }], 2), null);
  await assert.rejects(mixSounds([{ file: "gone.mp3", time: 0 }], 2), /gone\.mp3.*404/);
});
