// loadVideo() in a real Chromium: every frame of a clip is the frame of its time (#418, #435).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const html = `<!doctype html><script type="importmap">{"imports":{"mp4box":"/node_modules/mp4box/dist/mp4box.all.mjs"}}</script><script type="module">
import { loadVideo } from "/src/video-browser.ts";
const c = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true });
const grey = (picture) => { c.clearRect(0, 0, 8, 8); c.drawImage(picture, 0, 0, 8, 8); const p = c.getImageData(4, 4, 1, 1).data; return p[3] ? p[0] : -1; };
// "busy": a video can only be drawn once its frame was shown. "hidden": no frame is ever said to be shown.
let page = "", shown = false;
const proto = OffscreenCanvasRenderingContext2D.prototype, draw = proto.drawImage;
proto.drawImage = function (picture, ...rest) {
  if (page === "busy" && picture instanceof HTMLVideoElement) { if (!shown) return; shown = false; this.clearRect(0, 0, 1e4, 1e4); }
  return draw.call(this, picture, ...rest);
};
const request = HTMLVideoElement.prototype.requestVideoFrameCallback;
HTMLVideoElement.prototype.requestVideoFrameCallback = function (f) { return page === "hidden" ? 0 : request.call(this, (...a) => { shown = true; f(...a); }); };
window.run = async (mode, fps, clip, how = "") => {
  page = how; shown = false;
  // From memory, so that the clip can be sought without a server that knows ranges.
  const url = URL.createObjectURL(await (await fetch(clip)).blob());
  const mob = await loadVideo(url, { fps, mode, height: 2 }), p = mob.provider;
  const out = { duration: p.duration, width: p.width, height: p.height, aspect: mob.aspect, first: grey(mob.image), kind: p.frameAt(0).constructor.name };
  if (mode === "live") return out;
  out.greys = Array.from({ length: fps }, (_, i) => grey(p.frameAt(i / fps)));
  const first = mob.image;
  mob.seekTo(0.5);
  out.sought = grey(mob.image);
  out.swapped = mob.image !== first;
  mob.dispose();
  return out;
};
window.ready = true;
</script>`;

test("loadVideo: every frame is in its place, and live has the element", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "load-video-"));
  let server: Awaited<ReturnType<typeof startSourceServer>> | undefined;
  try {
    // One second in which frame n is a plain grey that gets lighter with n.
    const step = (fps: number) => (fps === 10 ? 20 : 7);
    const files: Record<string, { body: Buffer; type: string }> = {};
    for (const fps of [10, 30]) for (const [ext, codec] of [["webm", "libvpx"], ["mp4", "libvpx-vp9"]]) {
      const clip = join(dir, `${fps}.${ext}`);
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=black:s=96x64:r=${fps}:d=1,format=yuv420p,geq=lum='16+${step(fps)}*N':cb=128:cr=128`, "-c:v", codec, "-b:v", "1M", clip]);
      files[`/${fps}.${ext}`] = { body: readFileSync(clip), type: `video/${ext}` };
    }
    server = await startSourceServer({ "/": { body: html, type: "text/html" }, ...files });
    const page = await b.browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    const run = (mode: string, fps: number, clip: string) => page.evaluate(([m, f, c]: any) => (window as any).run(m, f, c), [mode, fps, clip]);
    for (const fps of [10, 30]) for (const [mode, ext] of [["precapture", "webm"], ["auto", "webm"], ["precapture", "mp4"], ["webcodecs", "mp4"]]) {
      const r = await run(mode, fps, `/${fps}.${ext}`), what = `${mode} ${fps} ${ext}: ${JSON.stringify(r)}`;
      assert.ok(Math.abs(r.duration - 1) < 0.11, what);
      assert.deepEqual([r.width, r.height, r.aspect], [96, 64, 1.5], what);
      assert.equal(r.kind, "ImageBitmap", what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (step(fps) * i * 255) / 219) < 4, `frame ${i} of ${what}`));
      assert.ok(r.swapped && r.sought === r.greys[fps / 2] && r.first < 4, what);
    }
    for (const how of ["busy", "hidden"]) {
      const from = performance.now();
      const r = await page.evaluate((h: string) => (window as any).run("precapture", 10, "/10.webm", h), how), what = `${how}: ${JSON.stringify(r)}`;
      if (how === "busy") r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (20 * i * 255) / 219) < 4, `frame ${i} of ${what}`));
      else assert.ok(r.greys.length === 10 && performance.now() - from < 8000, what); // it ends, after a few tries
    }
    assert.equal((await run("live", 10, "/10.webm")).kind, "HTMLVideoElement");
  } finally {
    await b.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
