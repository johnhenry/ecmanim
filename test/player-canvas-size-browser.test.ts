// #215 in real Chromium: <manim-player> (what Studio mounts) sizes its display canvas from the quality preset unless
// the host sets an explicit width/height. Skips with a printed reason when no browser launches;
// ECMANIM_REQUIRE_BROWSER=1 turns that into a failure.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { buildStudioHarness } from "../src/studio.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import type { BrowserHandle, StaticServer } from "./_browser_util.ts";

const requireBrowser = process.env.ECMANIM_REQUIRE_BROWSER === "1";
let browser: BrowserHandle | null = null;
let server: StaticServer | null = null;
let skipReason: string | false = false;
{
  const b = await launchBrowser();
  if (!b.ok) skipReason = `browser unavailable: ${b.reason}`; else browser = b;
}
if (skipReason) {
  console.log(`# player-canvas-size-browser: skipped: ${skipReason}`);
  if (requireBrowser) { console.error(`ECMANIM_REQUIRE_BROWSER=1 but ${skipReason}`); process.exitCode = 1; }
}

const IMPORTS = `"opentype.js":"/node_modules/opentype.js/dist/opentype.mjs","fflate":"/node_modules/fflate/esm/browser.js"`;
const SCENE = `import { Scene, Circle } from "/src/index.ts"; export class S extends Scene { async construct() { this.add(new Circle()); await this.wait(0.1); } }`;
const studio = (quality: string) => buildStudioHarness({
  sceneModuleUrl: "/scene.js", sceneExport: "S", browserUrl: "/src/browser.ts", studioUrl: "/src/studio.ts",
  quality, background: "#000000", interactive: false,
}).replace('"imports":{', `"imports":{${IMPORTS},`);
const explicit = `<!doctype html><script type="importmap">{"imports":{${IMPORTS}}}</script><body>
<manim-player id="p" quality="high" width="320" height="180"></manim-player>
<script type="module">import { defineManimPlayer } from "/src/browser.ts"; defineManimPlayer();</script></body>`;

before(async () => {
  if (skipReason) return;
  server = await startSourceServer({
    "/low": { type: "text/html", body: studio("low") },
    "/medium": { type: "text/html", body: studio("medium") },
    "/explicit": { type: "text/html", body: explicit },
    "/scene.js": { type: "text/javascript", body: SCENE },
  });
});
after(async () => {
  if (browser && browser.ok) await browser.close();
  if (server) await server.close();
});

async function canvasSize(path: string): Promise<{ w: number; h: number; pw: number; ph: number }> {
  const page = await (browser as any).browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(e.message));
  try {
    await page.goto(server!.url + path);
    await page.waitForFunction(() => { const el: any = document.getElementById("p"); return !!el?.player?.canvas; }, null, { timeout: 30000 });
    const r = await page.evaluate(() => { const p = (document.getElementById("p") as any).player; return { w: p.canvas.width, h: p.canvas.height, pw: p.pixelWidth, ph: p.pixelHeight }; });
    assert.deepEqual(errors, [], "no page errors");
    return r;
  } finally { await page.close(); }
}

test("Studio's player canvas takes the quality preset resolution (low = 854x480, not the 300x150 default)", { skip: skipReason }, async () => {
  assert.deepEqual(await canvasSize("/low"), { w: 854, h: 480, pw: 854, ph: 480 });
  assert.deepEqual(await canvasSize("/medium"), { w: 1280, h: 720, pw: 1280, ph: 720 });
});

test("an explicit width/height on <manim-player> wins over the preset", { skip: skipReason }, async () => {
  assert.deepEqual(await canvasSize("/explicit"), { w: 320, h: 180, pw: 320, ph: 180 });
});

test("a second Player on the same canvas takes its own quality, not the size the first one wrote (#215)", { skip: skipReason }, async () => {
  const page = await (browser as any).browser.newPage({ viewport: { width: 400, height: 300 } });
  try {
    await page.goto(server!.url + "/explicit");
    const r = await page.evaluate(async () => {
      const { Player } = await import("/src/player.ts" as any);
      const canvas = document.createElement("canvas"); // a fresh 300x150
      const size = (p: any) => [p.pixelWidth, p.pixelHeight, canvas.width, canvas.height];
      const a = new Player({ canvas, quality: "low" });
      const first = size(a);
      const b = new Player({ canvas, quality: "high" });
      const second = size(b);
      canvas.setAttribute("width", "640"); canvas.setAttribute("height", "360"); // the host decides
      const c = new Player({ canvas, quality: "high" });
      return { first, second, third: size(c) };
    });
    assert.deepEqual(r.first, [854, 480, 854, 480]);
    assert.deepEqual(r.second, [1920, 1080, 1920, 1080]);
    assert.deepEqual(r.third, [640, 360, 640, 360], "a size the host sets afterwards wins");
  } finally { await page.close(); }
});
