// record() in a real Chromium that is slow: nothing may be lost at the end (#379),
// and the file has all frames and its right duration, also without sound (#382).
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const html = `<!doctype html><button>go</button><script type="module">
import * as E from "/src/browser.ts";
import { WebMFrameCounter } from "/src/recorder_drain.ts";
class S extends E.Scene { async construct() { const s = new E.Square({ color: "#ff0000", fillOpacity: 1 }); this.add(s); await this.wait(seconds); s.setFill("#0000ff", 1); } }
let drawn = [], slow = 0, noise = false, seconds = 1.5, once = 0, hiddenUntil = 0;
const proto = CanvasCaptureMediaStreamTrack.prototype, requestFrame = proto.requestFrame;
proto.requestFrame = function () {
  // Slow to draw, or a picture that is slow to encode.
  for (const until = performance.now() + (drawn.length === 40 ? once : slow); performance.now() < until;);
  if (noise) {
    const ctx = this.canvas.getContext("2d"), image = ctx.createImageData(this.canvas.width, this.canvas.height), px = new Uint32Array(image.data.buffer);
    let s = drawn.length + 1;
    for (let i = 0; i < px.length; i++) { s = (s * 1664525 + 1013904223) | 0; px[i] = s | 0xff000000; }
    ctx.putImageData(image, 0, 0);
  }
  drawn.push(performance.now());
  return requestFrame.call(this);
};
// While the recorder stands still, so does the file: that time is not missing at its end (#518).
let still = 0, stoodAt = 0;
const { pause, resume } = MediaRecorder.prototype;
MediaRecorder.prototype.pause = function () { stoodAt = performance.now(); return pause.call(this); };
MediaRecorder.prototype.resume = function () { still += performance.now() - stoodAt; return resume.call(this); };
// A tab in the background gets no animation frames.
const frameOf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (f) => (performance.now() < hiddenUntil ? setTimeout(() => frameOf(f), hiddenUntil - performance.now()) : frameOf(f));
window.run = async (audio, how, length = 1.5) => {
  seconds = length; once = how === "one slow frame" ? 1300 : 0;
  if (how === "hidden") setTimeout(() => { hiddenUntil = performance.now() + 3000; }, 1500);
  drawn = []; still = 0; slow = how === "slow to draw" ? 100 : how === "every frame very slow" ? 1200 : 0; noise = how === "slow to encode";
  const from = performance.now();
  const blob = await E.record(S, { audio, fps: 20, pixelWidth: noise ? 1920 : 320, pixelHeight: noise ? 1080 : 180 });
  const took = performance.now() - from;
  const file = new WebMFrameCounter().push(new Uint8Array(await blob.arrayBuffer()));
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("unplayable")); });
  const duration = v.duration, middle = duration / 2;
  await new Promise((r) => { v.onseeked = r; v.currentTime = middle; });
  const c = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext("2d");
  let px = [0, 0, 0, 0]; // empty until the browser has a picture to draw, which can be after "seeked"
  for (const until = performance.now() + 5000; !px[3] && performance.now() < until; await new Promise((r) => setTimeout(r, 20))) {
    c.drawImage(v, 0, 0);
    px = [...c.getImageData(v.videoWidth / 2, v.videoHeight / 2, 1, 1).data];
  }
  const seen = px.slice(0, 3).map((x) => (x > 200 ? 255 : x < 60 ? 0 : x));
  return { took, seen, drawn: drawn.length, span: (drawn.at(-1) - drawn[0] - still) / 1000, still: still / 1000, frames: file.frames, lastFrame: file.lastFrame / 1000, last: file.last / 1000, duration, sought: Math.abs(v.currentTime - middle) < 0.1 };
};
window.ready = true;
</script>`;

test("a recording on a slow page is whole and says how long it is", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  const server = await startSourceServer({ "/": { body: html, type: "text/html" } });
  try {
    const page = await b.browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    await page.click("button"); // the browser plays sound only after a click
    for (const audio of [true, false]) for (const how of ["", "slow to draw", "slow to encode"]) {
      const r = await page.evaluate(([a, h]: any) => (window as any).run(a, h), [audio, how]), what = `${audio ? "with sound" : "silent"} ${how}: ${JSON.stringify(r)}`;
      assert.equal(r.drawn, 30, what);
      // An encoder that cannot keep up drops frames on the way, at times the last one or two too.
      if (how !== "slow to encode") assert.ok(r.frames >= 30, what);
      assert.ok(r.lastFrame >= r.span - (how === "slow to encode" ? 0.3 : 0.06), what);
      assert.ok(r.duration >= r.last - 0.01 && r.duration <= r.last + 0.12, what);
      assert.ok(Math.abs(r.duration - r.span) < 0.35, what);
      assert.ok(r.sought, what);
    }
    // A gap in the recording is not an encoder that is behind: nothing is thrown away for it.
    for (const audio of [true, false]) for (const how of ["one slow frame", "hidden"]) {
      const r = await page.evaluate(([a, h]: any) => (window as any).run(a, h, 4), [audio, how]), what = `${audio ? "with sound" : "silent"} ${how}: ${JSON.stringify(r)}`;
      assert.equal(r.drawn, 80, what);
      assert.ok(r.frames >= (audio ? 79 : 76), what); // a busy machine loses one or two of a silent one
      assert.ok(r.span < (how === "hidden" ? 8 : 6.5), what);
      assert.ok(r.lastFrame >= r.span - 0.06 || audio, what); // with sound the clock stands still in the gap
    }
    // Nor is a page that takes more than a second for every frame.
    for (const audio of [true, false]) {
      const r = await page.evaluate((a: any) => (window as any).run(a, "every frame very slow", 0.5), audio), what = `${audio ? "with sound" : "silent"} every frame very slow: ${JSON.stringify(r)}`;
      assert.equal(r.drawn, 10, what);
      assert.ok(r.frames >= 9, what); // a busy machine loses one at times
    }
    // A silent scene of one frame is a file with that frame (#263).
    {
      const r = await page.evaluate(() => (window as any).run(false, "", 1 / 20)), what = `silent one frame: ${JSON.stringify(r)}`;
      assert.equal(r.drawn, 1, what);
      assert.ok(r.frames >= 1, what);
      assert.ok(r.duration >= 0.04 && r.duration < 0.5, what);
    }
    // With sound too, and at once (#411): such a scene is seen a moment longer.
    for (let i = 0; i < 5; i++) {
      const r = await page.evaluate(() => (window as any).run(true, "", 1 / 20)), what = `one frame with sound: ${JSON.stringify(r)}`;
      assert.ok(r.drawn >= 2 && r.drawn < 20 && r.frames >= 1, what);
      assert.ok(r.took < 4000, what);
      assert.ok(r.duration >= 0.04 && r.duration < 1, what);
      assert.deepEqual(r.seen, [255, 0, 0], what); // not what construct() does after the last frame
    }
  } finally { await b.close(); await server.close(); }
});
