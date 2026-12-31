// record({ audio: true }) in a real Chromium on a page that is too slow: a sound
// that was added ahead of time must start with its picture (#380).
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const RATE = 48000;
/** A 16-bit mono WAV: a tone of `hz` for `seconds`. */
function tone(seconds: number, hz: number, level = 20000): Buffer {
  const n = Math.round(RATE * seconds), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(level * Math.sin((2 * Math.PI * hz * i) / RATE)), 44 + i * 2);
  return b;
}

const html = `<!doctype html><button>go</button><script type="module">
import * as E from "/src/browser.ts";
const AT = [0.5, 1.5]; // scene times of the beeps
let music = false, slow = 0, drawn = [];
class S extends E.Scene { async construct() {
  if (music) this.addSound("/music.wav", { timeOffset: 0 });
  for (const time of AT) this.addSound("/beep.wav", { timeOffset: time });
  await this.wait(2);
} }
const proto = CanvasCaptureMediaStreamTrack.prototype, requestFrame = proto.requestFrame;
const fillRect = CanvasRenderingContext2D.prototype.fillRect;
proto.requestFrame = function () { drawn.push(performance.now()); return requestFrame.call(this); };
CanvasRenderingContext2D.prototype.fillRect = function (...a) { for (const until = performance.now() + slow; performance.now() < until;); return fillRect.apply(this, a); };
window.run = async (ms, withMusic) => {
  drawn = []; slow = ms; music = withMusic;
  const blob = await E.record(S, { audio: true, fps: 20, pixelWidth: 160, pixelHeight: 90 });
  const d = (await new OfflineAudioContext(1, 1, ${RATE}).decodeAudioData(await blob.arrayBuffer())).getChannelData(0);
  // The beeps are much louder than the music.
  const beeps = []; let from = -1, last = -1;
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.3) {
    if (last < 0 || i - last > ${RATE} * 0.1) { if (from >= 0) beeps.push([from / ${RATE}, (last - from) / ${RATE}]); from = i; }
    last = i;
  }
  if (from >= 0) beeps.push([from / ${RATE}, (last - from) / ${RATE}]);
  return { beeps, pictures: AT.map((t) => (drawn[Math.round(t * 20)] - drawn[0]) / 1000), frames: drawn.length };
};
window.ready = true;
</script>`;

test("a sound starts with its picture, however slow the page is", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  const server = await startSourceServer({
    "/": { body: html, type: "text/html" },
    "/beep.wav": { body: tone(0.3, 1000), type: "audio/wav" },
    "/music.wav": { body: tone(8, 200, 2000), type: "audio/wav" },
  });
  try {
    const page = await b.browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    await page.click("button"); // the browser plays sound only after a click
    for (const music of [false, true]) for (const ms of [0, 100, 200]) {
      const r = await page.evaluate(([m, s]: any) => (window as any).run(m, s), [ms, music]), what = `${ms} ms a frame${music ? ", with music" : ""}: ${JSON.stringify(r)}`;
      assert.equal(r.frames, 40, what);
      assert.equal(r.beeps.length, 2, what);
      r.beeps.forEach(([at, length]: number[], i: number) => {
        assert.ok(Math.abs(at - r.pictures[i]) < 0.15, what);
        assert.ok(Math.abs(length - 0.3) < 0.06, what);
      });
    }
  } finally { await b.close(); await server.close(); }
});
