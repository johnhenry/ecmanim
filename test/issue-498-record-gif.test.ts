// recordGif() keeps transparency, and writes an opaque scene as it did before (#498).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as gifenc from "gifenc";
import { recordGif } from "../src/browser.ts";
import { Circle } from "../src/mobject/geometry.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";

const lib: any = (gifenc as any).GIFEncoder ? gifenc : (gifenc as any).default;
const size = { pixelWidth: 80, pixelHeight: 45, fps: 12 };
const dot = () => new Circle({ radius: 2, fillOpacity: 1, color: "#ff8900" });
const scene = async (s: any) => { s.add(dot()); await s.wait(0.25); };

/** What each frame says about itself: what happens to it when it is over, and whether it has a clear entry. */
function controls(bytes: Uint8Array): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < bytes.length - 8; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) out.push([bytes[i + 3] >> 2 & 7, bytes[i + 3] & 1]);
  return out;
}

test("recordGif() with a clear background, and with an opaque one", async (t) => {
  const mod = await loadNapiCanvas();
  if (!mod) return t.skip("@napi-rs/canvas unavailable");
  const record = async (options: any) => new Uint8Array(await (await recordGif(scene, { ...size, ...options, canvas: mod.createCanvas(8, 8) as any })).arrayBuffer());

  assert.deepEqual(controls(await record({ background: "rgba(0,0,0,0)" })), [[2, 1], [2, 1], [2, 1]]);

  // The opaque one, byte for byte as it was written before.
  const ctx: any = mod.createCanvas(80, 45).getContext("2d"), gif = lib.GIFEncoder();
  new CanvasRenderer(ctx, new Camera({ pixelWidth: 80, pixelHeight: 45, background: "#102030" })).renderScene([dot()]);
  const data = ctx.getImageData(0, 0, 80, 45).data;
  for (let i = 0; i < 3; i++) {
    const palette = lib.quantize(data, 256);
    gif.writeFrame(lib.applyPalette(data, palette), 80, 45, { palette, delay: Math.round(1000 / 12) });
  }
  gif.finish();
  assert.deepEqual(await record({ background: "#102030" }), new Uint8Array(gif.bytes()));
});

test("the browser entries import no package at load time: a page without a bundler cannot resolve one", () => {
  for (const entry of ["browser.ts", "browser-three.ts"]) {
    const seen = new Set<string>(), packages: string[] = [];
    const visit = (url: URL): void => {
      if (seen.has(url.href)) return;
      seen.add(url.href);
      const js = stripTypeScriptTypes(readFileSync(url, "utf8"));
      for (const m of js.matchAll(/^(?:import|export)\b(?:[^;"'`()=]*?\bfrom)?\s*["']([^"']+)["']/gm)) {
        if (m[1].startsWith(".")) visit(new URL(m[1], url));
        else packages.push(`${m[1]} in ${url.pathname.split("/src/")[1]}`);
      }
    };
    visit(new URL(`../src/${entry}`, import.meta.url));
    assert.ok(seen.size > 50, `${entry}: ${seen.size} files`);
    assert.deepEqual(packages, [], entry);
  }
});

test("recordGif() on a page without a bundler: with gifenc in the import map, and what it says without", { timeout: 60_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    return t.skip(b.reason);
  }
  const page = (map: string) => ({ type: "text/html", body: `<!doctype html>${map}<script type="module">
import { recordGif, Circle } from "/src/browser.ts";
window.run = async () => new TextDecoder("latin1").decode(await (await recordGif(async (s) => { s.add(new Circle()); await s.wait(0.25); }, { pixelWidth: 80, pixelHeight: 45, fps: 12 })).arrayBuffer());
</script>` });
  const server = await startSourceServer({
    "/": page(""),
    "/mapped": page('<script type="importmap">{"imports":{"gifenc":"/node_modules/gifenc/dist/gifenc.esm.js"}}</script>'),
  });
  try {
    const run = async (path: string) => {
      const p = await b.browser.newPage();
      await p.goto(server.url + path);
      await p.waitForFunction("window.run");
      return p.evaluate(() => (window as any).run()).catch((e: any) => String(e.message));
    };
    assert.match(await run("/mapped"), /^GIF89a/);
    assert.match(await run("/"), /needs the "gifenc" package.*import map/);
  } finally {
    await server.close();
    await b.close();
  }
});
