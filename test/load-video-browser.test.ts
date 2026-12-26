// loadVideo() in a real Chromium: every frame of a clip is the frame of its time (#418).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const FPS = 10, FRAMES = 10;
const html = `<!doctype html><script type="module">
import { loadVideo } from "/src/video-browser.ts";
const c = new OffscreenCanvas(8, 8).getContext("2d", { willReadFrequently: true });
const grey = (picture) => { c.drawImage(picture, 0, 0, 8, 8); return c.getImageData(4, 4, 1, 1).data[0]; };
window.run = async (mode) => {
  // From memory, so that the clip can be sought without a server that knows ranges.
  const url = URL.createObjectURL(await (await fetch("/clip.webm")).blob());
  const mob = await loadVideo(url, { fps: ${FPS}, mode, height: 2 }), p = mob.provider;
  const out = { duration: p.duration, width: p.width, height: p.height, aspect: mob.aspect, first: grey(mob.image), kind: p.frameAt(0).constructor.name };
  if (mode === "live") return out;
  out.greys = Array.from({ length: ${FRAMES} }, (_, i) => grey(p.frameAt(i / ${FPS})));
  const first = mob.image;
  mob.seekTo(0.5);
  out.sought = grey(mob.image);
  out.swapped = mob.image !== first;
  mob.dispose();
  return out;
};
window.ready = true;
</script>`;

test("loadVideo: precapture and auto have every frame in its place, live has the element", async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "load-video-"));
  let server: Awaited<ReturnType<typeof startSourceServer>> | undefined;
  try {
    const clip = join(dir, "clip.webm");
    // Frame n is a plain grey that gets lighter with n.
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=black:s=96x64:r=${FPS}:d=${FRAMES / FPS},format=yuv420p,geq=lum='16+20*N':cb=128:cr=128`, "-c:v", "libvpx", "-b:v", "1M", clip]);
    server = await startSourceServer({ "/": { body: html, type: "text/html" }, "/clip.webm": { body: readFileSync(clip), type: "video/webm" } });
    const page = await b.browser.newPage();
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    for (const mode of ["precapture", "auto"]) {
      const r = await page.evaluate((m: string) => (window as any).run(m), mode), what = `${mode}: ${JSON.stringify(r)}`;
      assert.ok(Math.abs(r.duration - FRAMES / FPS) < 0.11, what);
      assert.deepEqual([r.width, r.height, r.aspect], [96, 64, 1.5], what);
      assert.equal(r.kind, "ImageBitmap", what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (20 * i * 255) / 219) < 8, `frame ${i} of ${what}`));
      assert.ok(r.swapped && Math.abs(r.sought - r.greys[5]) < 2 && r.first < 8, what);
    }
    assert.equal((await page.evaluate(() => (window as any).run("live"))).kind, "HTMLVideoElement");
  } finally {
    await b.close();
    await server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
