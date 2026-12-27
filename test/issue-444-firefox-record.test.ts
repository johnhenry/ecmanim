// record() in Firefox, where requestFrame() is a method of the stream and not of
// the track (#444): every frame is asked for, and the file is as long as the scene.
// ECMANIM_REQUIRE_FIREFOX=1 (CI's Firefox job) turns a missing Firefox or
// sound output into a failure, and with ECMANIM_FIREFOX_WINDOW=1, which opens one with a window, missing WebGL too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { startSourceServer } from "./_browser_util.ts";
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
window.run = async (audio) => {
  const blob = await E.record(S, { audio, fps: 20, pixelWidth: 320, pixelHeight: 180 });
  const bytes = await blob.arrayBuffer(), file = new WebMFrameCounter().push(new Uint8Array(bytes.slice(0)));
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("unplayable")); });
  let onset = null;
  if (audio) onset = (await new OfflineAudioContext(1, 1, ${RATE}).decodeAudioData(bytes)).getChannelData(0).findIndex((x) => Math.abs(x) > 0.1) / ${RATE};
  return { frames: file.frames, lastFrame: file.lastFrame, duration: v.duration, onset };
};
window.ready = true;
</script>`;

test("a recording in Firefox has every frame, the length of the scene, and its sound", { timeout: 120_000 }, async (t) => {
  const browser = await launchFirefox();
  if (!browser) { assert.ok(!required, "no Firefox"); t.skip("no Firefox for this playwright-core"); return; }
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
      for (const audio of [false, true]) {
        const r = await page.evaluate((a: boolean) => (window as any).run(a), audio).catch((e: any) => ({ error: String(e.message) }));
        const what = `${path} ${audio ? "with sound" : "silent"}: ${JSON.stringify(r)}`;
        t.diagnostic(what.slice(0, 300));
        if (!required && /did not start audio/.test(r.error ?? "")) continue; // no sound output here
        if (!(required && windowed) && /WebGL/.test(r.error ?? "")) continue; // a headless Firefox often has none
        assert.ok(r.frames >= 38 && r.frames <= 44, what);
        assert.ok(r.duration > 1.8 && r.duration < 2.5, what);
        if (audio) assert.ok(Math.abs(r.onset - 1) < 0.3, what);
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});
