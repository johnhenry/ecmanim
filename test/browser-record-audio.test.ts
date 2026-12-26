// record() / recordMp4() with `audio: true` in a real Chromium: a beep that a
// stub speech service returns must be in the file, at its scene time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const RATE = 48000;
/** A 16-bit mono WAV: a 1 kHz tone of `seconds`. */
function beep(seconds: number): Buffer {
  const n = Math.round(RATE * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(20000 * Math.sin((2 * Math.PI * 1000 * i) / RATE)), 44 + i * 2);
  return b;
}

const page_html = (entry: string) => `<!doctype html><script type="importmap">{"imports":{
  "mp4-muxer":"/node_modules/mp4-muxer/build/mp4-muxer.mjs","three":"/node_modules/three/build/three.module.js"}}</script>
<button>go</button><script type="module">
import * as E from "/src/${entry}.ts";
const provider = E.openaiBlobProvider({ baseUrl: "/tts" });
E.registerTTSProvider(provider);
class S extends E.Scene {
  async construct() {
    await this.wait(0.5);
    await E.voiceover(this, "beep", async () => {
      this.add(new E.Square({ sideLength: 4, fillOpacity: 1, color: "#FFFFFF" }));
      await this.wait(0.5);
    }, { provider: "openai" });
    await this.wait(0.5);
  }
}
// construct() blocks the page for longer than the second beep lasts.
class Busy extends E.Scene {
  async construct() {
    const beep = () => E.voiceover(this, "beep", () => {}, { provider: "openai" });
    await beep();
    for (const until = performance.now() + 800; performance.now() < until;);
    await beep();
  }
}
const drawn = []; // when each frame of the scene was captured
const ticks = []; // when the page could draw, whatever the recorder does
requestAnimationFrame(function tick() { ticks.push(performance.now()); requestAnimationFrame(tick); });
const track = window.CanvasCaptureMediaStreamTrack?.prototype;
if (track) { const requestFrame = track.requestFrame; track.requestFrame = function () { drawn.push(performance.now()); return requestFrame.call(this); }; }
window.run = async (how, options, busy = false) => {
  provider.clear(); // ask the slow service again
  drawn.length = ticks.length = 0;
  const blob = await E[how](busy ? Busy : S, { pixelWidth: 160, pixelHeight: 90, fps: 20, ...options });
  const bytes = await blob.arrayBuffer();
  let onset = null, length = null, sound = null, loud = 0;
  try {
    const a = await new OfflineAudioContext(1, 1, ${RATE}).decodeAudioData(bytes.slice(0));
    const d = a.getChannelData(0);
    let first = -1, last = -1;
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.1) { if (first < 0) first = i; last = i; loud++; }
    sound = a.duration; onset = first / ${RATE}; length = (last - first) / ${RATE};
  } catch {}
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("unplayable")); });
  if (v.duration === Infinity) { await new Promise((r) => { v.ondurationchange = r; v.currentTime = 1e9; }); }
  return { type: blob.type, size: blob.size, video: v.duration, drawn: [...drawn], ticks: [...ticks], sound, onset, length, loud: loud / ${RATE} };
};
window.ready = true;
</script>`;

const near = (a: number, b: number, eps: number, what: string) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a}, expected ${b} within ${eps}`);

test("recordings with audio: true carry the narration at its scene time; without it they are silent", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  const server = await startSourceServer({
    "/2d.html": { body: page_html("browser"), type: "text/html" },
    "/gl.html": { body: page_html("browser-three"), type: "text/html" },
  });
  try {
    for (const entry of ["2d", "gl"]) {
      const page = await b.browser.newPage();
      await page.route("**/tts/audio/speech", async (route: any) => {
        await new Promise((r) => setTimeout(r, 400)); // a slow service must not shift anything
        await route.fulfill({ contentType: "audio/wav", body: beep(0.5) });
      });
      await page.goto(`${server.url}/${entry}.html`);
      await page.waitForFunction("window.ready === true");
      await page.click("button");
      const run = (how: string, options: object) => page.evaluate(([h, o]: any) => (window as any).run(h, o), [how, options]);

      const mp4 = await run("recordMp4", { audio: true });
      assert.match(mp4.type, /^video\/mp4; codecs="[^"]+, (mp4a\.40\.2|opus)"$/);
      near(mp4.onset, 0.5, 0.06, `${entry} mp4 onset`);
      near(mp4.length, 0.5, 0.06, `${entry} mp4 beep length`);
      near(mp4.video, 1.5, 0.1, `${entry} mp4 duration`);

      const webm = await run("record", { audio: true });
      assert.equal(webm.type, "video/webm");
      // Real time: the slow service is left out, a short lead before the sound is not.
      near(webm.onset, 0.65, 0.2, `${entry} webm onset`);
      near(webm.length, 0.5, 0.15, `${entry} webm beep length`);
      // Frames 10 to 29 come after the wait for the service. A machine that cannot draw 20 a second makes the file longer (#357).
      assert.equal(webm.drawn.length, 30);
      const late = Math.max(0, (webm.drawn[29] - webm.drawn[10]) / 1000 - 19 / 20);
      // Only as late as the page itself was slow: the rest would be the recorder's fault.
      const ticks = webm.ticks.filter((at: number) => at >= webm.drawn[10] && at <= webm.drawn[29]);
      const slow = ticks.reduce((sum: number, at: number, i: number) => sum + (i > 0 ? Math.max(0, at - ticks[i - 1] - 50) / 1000 : 0), 0);
      assert.ok(late <= slow + 0.2, `${entry} webm: ${late.toFixed(2)} s late, the page only ${slow.toFixed(2)} s`);
      // The recorder pauses when a frame takes very long, so not all of it has to be in the file.
      assert.ok(webm.sound >= 1.35 && webm.sound <= 1.95 + late, `${entry} webm duration: ${webm.sound}, expected 1.65 within 0.3, and up to ${late.toFixed(2)} longer`);

      const busy = await page.evaluate(() => (window as any).run("record", { audio: true }, true));
      near(busy.loud, 2 * mp4.loud, 0.15, `${entry} webm: both beeps are whole after a blocked page`);

      const silent = await run("recordMp4", {});
      assert.equal(silent.sound, null, `${entry}: no audio track by default`);
      await page.close();
    }
  } finally {
    await server.close();
    await b.close();
  }
});
