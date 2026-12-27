// record() in Firefox, where requestFrame() is a method of the stream and not of
// the track (#444): every frame is asked for, and the file is as long as the scene.
// ECMANIM_REQUIRE_FIREFOX=1 (CI's Firefox job) turns a missing Firefox or
// sound output into a failure, and with ECMANIM_FIREFOX_WINDOW=1, which opens one with a window, missing WebGL too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import { streamOf } from "../src/recorder_drain.ts";

test("a frame is asked for where the browser has the method", () => {
  const canvas = (onTrack: boolean, onStream: boolean) => {
    const asked: string[] = [];
    const track = onTrack ? { requestFrame() { assert.equal(this, track); asked.push("track"); } } : {};
    const stream = { getVideoTracks: () => [track], ...(onStream ? { requestFrame() { assert.equal(this, stream); asked.push("stream"); } } : {}) };
    const s = streamOf({ captureStream: (fps: number) => { assert.equal(fps, 0); return stream; } });
    s.capture();
    return [asked, s.whole];
  };
  assert.deepEqual(canvas(true, false), [["track"], false]);
  assert.deepEqual(canvas(false, true), [["stream"], true]);
  assert.deepEqual(canvas(true, true), [["track"], false]);
  assert.deepEqual(canvas(false, false), [[], false]);
});

const required = !!process.env.ECMANIM_REQUIRE_FIREFOX, windowed = !!process.env.ECMANIM_FIREFOX_WINDOW;

/** $ECMANIM_FIREFOX, the Firefox of this playwright-core, or null. */
async function launchFirefox(): Promise<any> {
  try {
    const { firefox } = await import("playwright-core") as any;
    const executablePath = process.env.ECMANIM_FIREFOX ?? firefox.executablePath();
    return existsSync(executablePath) ? await firefox.launch({ executablePath, headless: !windowed, firefoxUserPrefs: { "media.autoplay.default": 0, "media.autoplay.blocking_policy": 0, "webgl.force-enabled": true } }) : null;
  } catch (e) { if (required) throw e; return null; }
}

const RATE = 48000;
/** A tone of 0.2 s, as a WAV file. */
function beep(): Buffer {
  const n = RATE / 5, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(20000 * Math.sin((2 * Math.PI * 1000 * i) / RATE)), 44 + i * 2);
  return b;
}

const html = (entry: string) => `<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<button>go</button><script type="module">
import * as E from "/src/${entry}.ts";
import { WebMFrameCounter } from "/src/recorder_drain.ts";
class S extends E.Scene {
  async construct() {
    const s = new E.Square({ color: "#ff0000", fillOpacity: 1 });
    this.add(s);
    await this.play(new E.Rotate(s, { runTime: 1 }));
    this.addSound("/beep.wav");
    await this.play(new E.Rotate(s, { runTime: 1 }));
  }
}
// construct() takes a while before its first frame.
class Late extends S { async construct() { await new Promise((r) => setTimeout(r, 1500)); await S.prototype.construct.call(this); } }
window.run = async (audio, late) => {
  const blob = await E.record(late ? Late : S, { audio, fps: 20, pixelWidth: 320, pixelHeight: 180 });
  const bytes = await blob.arrayBuffer(), file = new WebMFrameCounter().push(new Uint8Array(bytes.slice(0)));
  const v = document.createElement("video");
  v.muted = true; v.preload = "auto"; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("unplayable")); });
  const g = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext("2d");
  let first = [0, 0, 0, 0]; // empty until the browser has a picture to draw
  for (const until = performance.now() + 5000; !first[3] && performance.now() < until; await new Promise((r) => setTimeout(r, 20))) {
    g.drawImage(v, 0, 0);
    first = [...g.getImageData(v.videoWidth / 2, v.videoHeight / 2, 1, 1).data];
  }
  let onset = null;
  if (audio) onset = (await new OfflineAudioContext(1, 1, ${RATE}).decodeAudioData(bytes)).getChannelData(0).findIndex((x) => Math.abs(x) > 0.1) / ${RATE};
  return { frames: file.frames, lastFrame: file.lastFrame, duration: v.duration, first, onset };
};
window.ready = true;
</script>`;

/** Every recording of the two pages: the frames, the length, the first picture and the sound. */
async function check(t: any, browser: any, skip: (error: string) => boolean, longest = (_path: string) => 2.5): Promise<void> {
  const server = await startSourceServer({
    "/beep.wav": { body: beep(), type: "audio/wav" },
    "/": { body: html("browser"), type: "text/html" }, "/three": { body: html("browser-three"), type: "text/html" },
  });
  try {
    for (const path of ["/", "/three"]) {
      const page = await browser.newPage();
      await page.goto(server.url + path);
      await page.waitForFunction("window.ready");
      await page.click("button");
      for (const [audio, late] of [[false, false], [false, true], [true, false]]) {
        let r: any;
        // A machine that is busy for a moment records late, and the file is longer: up to three tries.
        for (let i = 0; i < 3 && !(r?.error || r?.duration < longest(path)); i++) r = await page.evaluate(([a, l]: boolean[]) => (window as any).run(a, l), [audio, late]).catch((e: any) => ({ error: String(e.message) }));
        const what = `${path} ${audio ? "with sound" : "silent"}${late ? ", late" : ""}: ${JSON.stringify(r)}`;
        t.diagnostic(what.slice(0, 300));
        if (skip(r.error ?? "")) continue;
        // Software WebGL falls behind at times, and the browser leaves frames out.
        assert.ok(r.frames >= (path === "/three" ? 30 : 38) && r.frames <= 44, what);
        assert.ok(r.duration > 1.8 && r.duration < longest(path), what);
        assert.ok(r.first[0] > 200 && r.first[1] < 60, what);
        if (audio) assert.ok(r.onset > 0.7 && r.onset < 1.3 + Math.max(0, r.duration - 2.5), what); // later when the frames before it took longer
      }
      await page.close();
    }
  } finally {
    await server.close();
  }
}

test("a recording in Firefox has every frame, the length of the scene, and its sound", { timeout: 120_000 }, async (t) => {
  const browser = await launchFirefox();
  if (!browser) { assert.ok(!required, "no Firefox"); t.skip("no Firefox for this playwright-core"); return; }
  try {
    // Without $ECMANIM_REQUIRE_FIREFOX there may be no sound output, and a headless Firefox often has no WebGL.
    await check(t, browser, (e) => (!required && /did not start audio/.test(e)) || (!(required && windowed) && /WebGL/.test(e)));
  } finally { await browser.close(); }
});

test("the same in Chromium", { timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  // Software WebGL on a busy machine draws fewer than 20 frames a second, and the file is as long as they took.
  try { await check(t, b.browser, () => false, (path) => (path === "/three" ? 6 : 2.5)); } finally { await b.close(); }
});
