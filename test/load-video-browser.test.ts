// loadVideo() in a real Chromium: every frame of a clip is the frame of its time (#418, #435, #439).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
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
  out.greys = Array.from({ length: Math.round(p.duration * fps) }, (_, i) => grey(p.frameAt(i / fps)));
  const first = mob.image;
  mob.seekTo(0.5);
  out.sought = grey(mob.image);
  out.swapped = mob.image !== first;
  mob.dispose();
  return out;
};
// Straight from the server, which does not answer range requests: Chromium cannot seek that (#459).
window.direct = async (clip, how) => {
  page = "";
  const made = URL.createObjectURL, revoked = URL.revokeObjectURL;
  let copies = 0;
  URL.createObjectURL = (b) => (copies++, made.call(URL, b)); URL.revokeObjectURL = (u) => (copies--, revoked.call(URL, u));
  const v = document.createElement("video");
  if (how === "element") v.src = clip;
  try {
    const p = (await loadVideo(how === "element" ? v : clip, { fps: 10, mode: how === "live" ? "live" : "precapture" })).provider;
    return { copies, greys: how === "live" ? [] : Array.from({ length: p.frameCount }, (_, i) => grey(p.frameAt(i / 10))) };
  } catch (e) { return { copies, error: e.message }; } finally { URL.createObjectURL = made; URL.revokeObjectURL = revoked; }
};
// What loadVideo() says when \`meddle\` does something to the video while it is read.
window.fail = async (meddle) => {
  page = "";
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(await (await fetch("/30.webm")).blob());
  let n = 0;
  v.addEventListener("seeking", () => { if (++n === 5) { if (meddle === "removed") { v.removeAttribute("src"); v.load(); } else v.src = URL.createObjectURL(new Blob(["no video"])); } });
  return Promise.race([loadVideo(v, { fps: 30, mode: "precapture" }).then(() => "read", (e) => e.message), new Promise((r) => setTimeout(() => r("never"), 5000))]);
};
// The same while it waits for the metadata, or before that (#439).
window.wait = async (how) => {
  page = "";
  const v = document.createElement("video"), clip = URL.createObjectURL(await (await fetch("/10.webm")).blob());
  const source = (src) => { const s = document.createElement("source"); s.src = src; v.append(s); };
  if (how === "children" || how === "second child") { if (how === "second child") source("/nothing.webm"); source(clip); }
  else if (how === "bad children") { source("/nothing.webm"); source("/nothing-2.webm"); }
  else if (how === "slow" || /while/.test(how)) v.src = "/slow.webm";
  else if (how === "not loaded yet") { v.preload = "none"; v.src = clip; }
  else if (how === "loading") { v.src = clip; await new Promise((r) => v.onloadstart = r); }
  else if (how === "loaded") { v.src = clip; await new Promise((r) => v.onloadeddata = r); }
  else if (how === "bad") v.src = "/nothing.webm";
  const read = loadVideo(v, { fps: 10, mode: "precapture" }).then((m) => "read " + m.provider.frameCount, (e) => e.message);
  if (how === "set in the same turn") v.src = clip;
  const meddle = () => { if (/removed/.test(how)) { v.removeAttribute("src"); v.load(); } else if (/replaced/.test(how)) v.src = clip; };
  if (/at once/.test(how)) meddle(); else if (/while/.test(how)) setTimeout(meddle, 200);
  return Promise.race([read, new Promise((r) => setTimeout(() => r("never"), 5000))]);
};
// What a source without an end gives, when the page waits half a second for it, not 30 (#462).
window.endless = async (what) => {
  page = "";
  const wait = window.setTimeout;
  window.setTimeout = (f, ms, ...a) => wait(f, ms === 30_000 ? 500 : ms, ...a);
  const v = document.createElement("video"), c = document.createElement("canvas");
  let timer;
  if (what === "camera") {
    c.width = 96; c.height = 64;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, 96, 64);
    timer = setInterval(() => x.fillRect(0, 0, 96, 64), 20);
    v.srcObject = c.captureStream();
  }
  const read = loadVideo(what === "camera" ? v : "/endless.webm", { fps: 10, mode: "precapture" }).then((m) => m.provider.frameCount, (e) => e.message);
  try { return await Promise.race([read, new Promise((r) => wait(() => r("never"), 8000))]); } finally { window.setTimeout = wait; clearInterval(timer); }
};
// An element whose file does not say how long it is, but whose end was seen already.
// With "late" the browser tells the frame of the seek before after "seeked" (#521).
window.seen = async (clip, fps, late) => {
  page = "";
  const v = document.createElement("video");
  v.muted = true; v.src = URL.createObjectURL(await (await fetch(clip)).blob());
  await new Promise((r) => v.onloadeddata = r);
  const before = v.duration;
  await new Promise((r) => { v.onseeked = r; v.currentTime = 1e9; });
  const known = v.duration, listen = v.requestVideoFrameCallback.bind(v);
  let call = 0; // the first waits for the picture of the start, as the last one is shown already
  v.requestVideoFrameCallback = (f) => late && ++call === 2 ? (queueMicrotask(() => f(0, { mediaTime: 0 })), 0) : listen(f);
  const p = (await loadVideo(v, { fps, mode: "precapture" })).provider;
  return { before: String(before), known, greys: Array.from({ length: p.frameCount }, (_, i) => grey(p.frameAt(i / fps))) };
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
  let stream: Server | undefined;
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
    // Clips that do not begin with the time 0 of their pictures (#437).
    const plain = join(dir, "10.mp4");
    for (const [name, args] of Object.entries({
      cut: ["-ss", "0.4", "-i", plain, "-c", "copy"], // an edit list that leaves out the first four
      behind: ["-f", "lavfi", "-i", "sine=d=1.5", "-itsoffset", "0.5", "-i", plain, "-c:v", "copy", "-c:a", "libopus"], // after the sound
      alone: ["-itsoffset", "0.5", "-i", plain, "-c", "copy"], // as late, but there is nothing before
    })) {
      const clip = join(dir, `${name}.mp4`);
      execFileSync("ffmpeg", ["-v", "error", ...args, clip]);
      files[`/${name}.mp4`] = { body: readFileSync(clip), type: "video/mp4" };
    }
    for (const [name, length] of [["short", "0.3"], ["one", "0.1"]]) {
      execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, "10.webm"), "-t", length, "-c", "copy", join(dir, `${name}.webm`)]);
      files[`/${name}.webm`] = { body: readFileSync(join(dir, `${name}.webm`)), type: "video/webm" };
    }
    // Without a length, as from a live recording (#462).
    for (const fps of [10, 30]) files[`/live-${fps}.webm`] = { body: execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, `${fps}.webm`), "-c", "copy", "-map_metadata", "-1", "-map_metadata:s:v", "-1", "-live", "1", "-f", "webm", "pipe:1"]), type: "video/webm" };
    const damaged = Buffer.from(files["/30.webm"].body);
    for (let i = damaged.length >> 1; i < damaged.length; i++) damaged[i] = (i * 73) & 255;
    files["/damaged.webm"] = { body: damaged, type: "video/webm" };
    server = await startSourceServer({ "/": { body: html, type: "text/html" }, ...files });
    const page = await b.browser.newPage();
    await page.route("**/slow.webm", () => {}); // it never answers
    // It begins, with as much as Chromium wants to see first, and does not end.
    const begin = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=4", "-c:v", "libvpx", "-b:v", "2M", "-f", "webm", "pipe:1"], { maxBuffer: 1 << 26 });
    stream = createServer((_req, res) => { res.writeHead(200, { "content-type": "video/webm", "access-control-allow-origin": "*" }); res.write(begin); });
    await new Promise<void>((ok) => stream!.listen(0, "127.0.0.1", ok));
    await page.route("**/endless.webm", (route: any) => route.fulfill({ status: 302, headers: { location: `http://127.0.0.1:${(stream!.address() as any).port}/` } }));
    await page.goto(server.url);
    await page.waitForFunction("window.ready");
    const run = (mode: string, fps: number, clip: string) => page.evaluate(([m, f, c]: any) => (window as any).run(m, f, c), [mode, fps, clip]);
    for (const fps of [10, 30]) for (const [mode, ext] of [["precapture", "webm"], ["auto", "webm"], ["precapture", "mp4"], ["webcodecs", "mp4"]]) {
      const r = await run(mode, fps, `/${fps}.${ext}`), what = `${mode} ${fps} ${ext}: ${JSON.stringify(r)}`;
      assert.ok(Math.abs(r.duration - 1) < 0.11, what);
      assert.deepEqual([r.width, r.height, r.aspect], [96, 64, 1.5], what);
      assert.equal(r.kind, "ImageBitmap", what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (step(fps) * i * 255) / 219) < 4, `frame ${i} of ${what}`));
      assert.equal(r.greys.length, fps, what);
      assert.ok(r.swapped && r.sought === r.greys[fps / 2] && r.first < 4, what);
    }
    for (const [clip, frames] of [["cut", [4, 5, 6, 7, 8, 9]], ["behind", [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]], ["alone", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]]] as [string, number[]][]) {
      // Alone, Chromium's element shows the first frame for the 0.5 s and leaves out the end.
      for (const mode of clip === "alone" ? ["webcodecs"] : ["precapture", "webcodecs"]) {
        const r = await run(mode, 10, `/${clip}.mp4`);
        assert.deepEqual(r.greys.map((g: number) => Math.round((g * 219) / 255 / step(10))), frames, `${mode} ${clip}: ${JSON.stringify(r)}`);
      }
    }
    for (const how of ["busy", "hidden"]) {
      const from = performance.now();
      const r = await page.evaluate((h: string) => (window as any).run("precapture", 10, "/10.webm", h), how), what = `${how}: ${JSON.stringify(r)}`;
      if (how === "busy") r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (20 * i * 255) / 219) < 4, `frame ${i} of ${what}`));
      else assert.ok(r.greys.length === 10 && performance.now() - from < 8000, what); // it ends, after a few tries
    }
    for (const meddle of ["removed", "replaced"]) assert.match(await page.evaluate((m: string) => (window as any).fail(m), meddle), /cannot read the video at 0\.\d\d s/, meddle);
    const direct = (clip: string, how = "") => page.evaluate(([c, h]: string[]) => (window as any).direct(c, h), [clip, how]);
    for (const clip of ["/10.webm", "/short.webm"]) {
      const r = await direct(clip), what = JSON.stringify(r);
      assert.equal(r.greys?.length, clip === "/short.webm" ? 3 : 10, what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (20 * i * 255) / 219) < 4, `frame ${i} of ${clip}: ${what}`));
      assert.equal(r.copies, 0, "the copy is given back");
    }
    // From memory, as run() does, and straight from the server.
    for (const fps of [10, 30]) {
      const said = await page.evaluate((clip: string) => new Promise((ok) => {
        const v = document.createElement("video");
        v.onloadedmetadata = () => ok(String(v.duration));
        v.src = clip;
      }), `/live-${fps}.webm`);
      // Or, when Chromium has read all of the small file by then, the start of the last frame. Not the length, 1 s.
      assert.ok(said === "Infinity" || Number(said) < 0.98, `Chromium says ${said} for live-${fps}.webm`);
    }
    for (const fps of [10, 30]) for (const mode of ["precapture", "auto"]) {
      const r = await run(mode, fps, `/live-${fps}.webm`), what = `${mode} live-${fps}: ${JSON.stringify(r)}`;
      assert.equal(r.greys.length, fps, what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (step(fps) * i * 255) / 219) < 4, `frame ${i} of ${what}`));
    }
    for (const fps of [10, 30]) for (const late of [true, false]) {
      const r = await page.evaluate(([c, f, l]: any) => (window as any).seen(c, f, l), [`/live-${fps}.webm`, fps, late]), what = `seen live-${fps}${late ? ", a frame told late" : ""}: ${JSON.stringify(r)}`;
      assert.ok(r.before === "Infinity" && r.known < 1, what);
      assert.equal(r.greys.length, fps, what);
      r.greys.forEach((g: number, i: number) => assert.ok(Math.abs(g - (step(fps) * i * 255) / 219) < 4, `frame ${i} of ${what}`));
      const whole = await page.evaluate(([c, f]: any) => (window as any).seen(c, f), [`/${fps}.webm`, fps]);
      assert.equal(whole.greys.length, fps, `a length that the file gives: ${JSON.stringify(whole)}`);
    }
    const slower = await run("precapture", 10, "/live-30.webm");
    assert.equal(slower.greys.length, 10, "every third frame, and none after the end");
    const live = await direct("/live-10.webm");
    assert.deepEqual([live.greys?.length, live.copies, live.greys?.map((g: number) => Math.round((g * 219) / 255 / 20))], [10, 0, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]], JSON.stringify(live));
    assert.match((await direct("/live-10.webm", "element")).error, /its server does not answer range requests/);
    const endless = (what: string) => page.evaluate((w: string) => (window as any).endless(w), what);
    assert.equal(await endless("camera"), 1, "one picture");
    assert.match(String(await endless("stream")), /does not say how long it is, and its end did not come within 30 s/);
    assert.match((await direct("/10.webm", "element")).error, /its server does not answer range requests/);
    assert.deepEqual(await direct("/one.webm", "element"), { copies: 0, greys: [0] }, "one frame needs no seeking");
    assert.deepEqual(await direct("/one.webm"), { copies: 0, greys: [0] });
    assert.deepEqual(await direct("/10.webm", "live"), { copies: 0, greys: [] });
    const wait = (how: string) => page.evaluate((h: string) => (window as any).wait(h), how);
    for (const how of ["children", "second child", "not loaded yet", "loading", "loaded", "set in the same turn"]) assert.equal(await wait(how), "read 10", how);
    assert.match(await wait("nothing"), /the video has no source/);
    assert.match(await wait("removed at once while it waits"), /the video has no source/);
    for (const how of ["removed while it waits", "replaced while it waits"]) assert.match(await wait(how), /its source was removed or replaced/, how);
    for (const how of ["bad", "bad children"]) assert.match(await wait(how), /failed to load video metadata/, how);
    // A file whose second half is noise: an error, or the frames that could be read, but an end.
    assert.notEqual(await page.evaluate(() => Promise.race([(window as any).run("precapture", 30, "/damaged.webm").then(() => "read", (e: any) => e.message), new Promise((r) => setTimeout(() => r("never"), 20_000))])), "never");
    assert.equal((await run("live", 10, "/10.webm")).kind, "HTMLVideoElement");
  } finally {
    await b.close();
    await server?.close();
    stream?.close();
    stream?.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  }
});
