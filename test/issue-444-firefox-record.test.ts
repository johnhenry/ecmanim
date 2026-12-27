// record() in Firefox, where requestFrame() is a method of the stream and not of
// the track (#444): every frame is asked for, and the file is as long as the scene.
// ECMANIM_REQUIRE_FIREFOX=1 (CI's Firefox job) turns a missing Firefox or sound output
// into a failure; ECMANIM_FIREFOX_WINDOW=1 opens one with a window.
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

const required = !!process.env.ECMANIM_REQUIRE_FIREFOX;

/** $ECMANIM_FIREFOX, the Firefox of this playwright-core, or null. */
async function launchFirefox(): Promise<any> {
  try {
    const { firefox } = await import("playwright-core") as any;
    const executablePath = process.env.ECMANIM_FIREFOX ?? firefox.executablePath();
    return existsSync(executablePath) ? await firefox.launch({ executablePath, headless: !process.env.ECMANIM_FIREFOX_WINDOW, firefoxUserPrefs: { "media.autoplay.default": 0, "media.autoplay.blocking_policy": 0 } }) : null;
  } catch (e) { if (required) throw e; return null; }
}

const html = `<!doctype html><button>go</button><script type="module">
import * as E from "/src/browser.ts";
import { WebMFrameCounter } from "/src/recorder_drain.ts";
class S extends E.Scene { async construct() { const s = new E.Square({ color: "#ff0000", fillOpacity: 1 }); this.add(s); await this.play(new E.Rotate(s, { runTime: 2 })); } }
window.run = async (audio) => {
  const blob = await E.record(S, { audio, fps: 20, pixelWidth: 320, pixelHeight: 180 });
  const file = new WebMFrameCounter().push(new Uint8Array(await blob.arrayBuffer()));
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(blob);
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error("unplayable")); });
  return { frames: file.frames, lastFrame: file.lastFrame, duration: v.duration };
};
window.ready = true;
</script>`;

test("a recording in Firefox has every frame and the length of the scene", async (t) => {
  const browser = await launchFirefox();
  if (!browser) { assert.ok(!required, "no Firefox"); t.skip("no Firefox for this playwright-core"); return; }
  const server = await startSourceServer({ "/": { body: html, type: "text/html" } });
  try {
    const page = await browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    await page.click("button");
    for (const audio of [false, true]) {
      const r = await page.evaluate((a: boolean) => (window as any).run(a), audio).catch((e: any) => ({ error: String(e.message) }));
      const what = `${audio ? "with sound" : "silent"}: ${JSON.stringify(r)}`;
      if (audio && !required && /did not start audio/.test(r.error ?? "")) { t.diagnostic("this machine has no audio output"); continue; }
      assert.ok(r.frames >= 38 && r.frames <= 42, what);
      assert.ok(r.duration > 1.8 && r.duration < 2.4, what);
    }
  } finally {
    await browser.close();
    await server.close();
  }
});
