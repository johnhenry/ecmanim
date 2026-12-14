// The Studio correction panel in real Chromium (#208, epic #200): the dev-server harness page, unbundled sources,
// the panel mounted next to a <manim-player>, driven with real clicks. Skips (with the reason printed) when there
// is no launchable Chromium; ECMANIM_REQUIRE_BROWSER=1 (CI's browser job) turns that into a failure.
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
  if (!b.ok) { skipReason = `browser unavailable: ${b.reason}`; } else browser = b;
}
if (skipReason) {
  console.log(`# studio-corrections-browser: skipped: ${skipReason}`);
  if (requireBrowser) { console.error(`ECMANIM_REQUIRE_BROWSER=1 but ${skipReason}`); process.exitCode = 1; }
}

const SCENE = `
import { Scene, Text } from "/src/index.ts";
export class Overlapping extends Scene {
  async construct() {
    const a = new Text("Alpha", { fontSize: 0.5 }); a.name = "alpha";
    const b = new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]); b.name = "beta";
    const c = new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]); c.name = "gamma";
    this.add(a, b, c);
    await this.wait(0.2);
  }
}`;
const PROVIDER = `import { stackingSolver } from "/src/measure/index.ts"; export default stackingSolver({ gap: 0.2 });`;

function harness(provider: boolean): string {
  const html = buildStudioHarness({
    sceneModuleUrl: "/scene.js", sceneExport: "Overlapping", browserUrl: "/src/browser.ts", studioUrl: "/src/studio.ts",
    quality: "low", background: "#000000", interactive: false, corrections: true,
    ...(provider ? { correctionProviderUrl: "/provider.js" } : {}),
  });
  // the repo's own sources import opentype.js and fflate by bare name
  return html.replace('"imports":{', `"imports":{"opentype.js":"/node_modules/opentype.js/dist/opentype.mjs","fflate":"/node_modules/fflate/esm/browser.js",`);
}

before(async () => {
  if (skipReason) return;
  server = await startSourceServer({
    "/": { type: "text/html", body: harness(true) },
    "/no-provider": { type: "text/html", body: harness(false) },
    "/scene.js": { type: "text/javascript", body: SCENE },
    "/provider.js": { type: "text/javascript", body: PROVIDER },
  });
});
after(async () => {
  if (browser && browser.ok) await browser.close();
  if (server) await server.close();
});

async function open(path: string) {
  const page = await (browser as any).browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(e.message));
  await page.goto(server!.url + path);
  await page.waitForFunction(() => !!(window as any).__ecmanimCorrections, null, { timeout: 30000 });
  return { page, errors };
}

/** The bounding box of "accent green" pixels on the player's canvas, in canvas pixels. */
const GREEN_BBOX = () => {
  const el: any = document.getElementById("p");
  const c: HTMLCanvasElement = el.player.canvas;
  const ctx: any = c.getContext("2d");
  const { width: W, height: H } = c;
  const d = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    // green-dominant (antialiased white text is neutral grey)
    if (d[i + 1] - d[i] > 40 && d[i + 1] - d[i + 2] > 25) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  return maxX < 0 ? null : { minX, minY, maxX: maxX + 1, maxY: maxY + 1 };
};

test("the harness mounts the panel; diagnostics, detail, pin, exclude, accept, undo, reset all work with real clicks", { skip: skipReason }, async () => {
  const { page, errors } = await open("/");
  try {
    const panel = page.locator("[data-ecmanim=correction-panel]");
    await panel.waitFor();
    assert.equal(await panel.locator("li").count(), 3, "three overlapping pairs are diagnosed");
    // select -> detail view with bounds, anchors, policies and proposals
    await panel.locator("li").first().click();
    assert.ok(await panel.locator("[data-detail]").count());
    assert.ok(await panel.locator("[data-bounds]").count() >= 1);
    assert.ok(await panel.locator("[data-anchor=center]").count() >= 1);
    assert.match(await panel.locator("[data-policies]").innerText(), /provider installed/);
    assert.ok(await panel.locator("[data-proposal]").count() >= 2, "proposed positions listed");
    // pin and exclude toggle per object
    const first = panel.locator("[data-object]").first();
    const id = await first.getAttribute("data-object");
    await first.locator("[data-action=pin]").click();
    assert.equal(await page.evaluate((i: string) => (window as any).__ecmanimCorrections.session.isPinned(i), id!), true);
    assert.equal(await panel.locator(`[data-object="${id}"] [data-action=pin]`).innerText(), "Unpin");
    await panel.locator(`[data-object="${id}"] [data-action=exclude]`).click();
    assert.equal(await page.evaluate((i: string) => (window as any).__ecmanimCorrections.session.isExcluded(i), id!), true);
    assert.equal(await page.evaluate((i: string) => (window as any).__ecmanimCorrections.session.isPinned(i), id!), false, "excluding unpins");
    await panel.locator(`[data-object="${id}"] [data-action=exclude]`).click(); // reinclude
    assert.equal(await page.evaluate((i: string) => (window as any).__ecmanimCorrections.session.isExcluded(i), id!), false);
    // accept all compatible, then the diagnostics are gone
    const centers = () => page.evaluate(() => (window as any).__ecmanimCorrections.session.report && ((document.getElementById("p") as any).player.liveMobjects.map((m: any) => m.getCenter().map((v: number) => Math.round(v * 1e6) / 1e6))));
    const before = await centers();
    await panel.locator("button[data-action=accept-all-compatible]").click();
    assert.equal(await panel.locator("li").count(), 0);
    assert.notDeepEqual(await centers(), before, "the live mobjects moved");
    // undo restores them exactly, reset is one undoable step
    await panel.locator("button[data-action=undo]").click();
    assert.deepEqual(await centers(), before);
    assert.equal(await panel.locator("li").count(), 3);
    await panel.locator("button[data-action=accept-all-compatible]").click();
    await panel.locator("button[data-action=reset]").click();
    assert.deepEqual(await centers(), before, "reset returns the authored positions");
    await panel.locator("button[data-action=undo]").click(); // undo the reset
    assert.equal(await panel.locator("li").count(), 0, "the correction is back");
    // a failed action shows its reason and category
    await panel.locator("button[data-action=reset]").click();
    await panel.locator("button[data-action=reset]").click();
    assert.equal(await panel.locator("[data-error]").getAttribute("data-error"), "nothing-to-reset");
    assert.equal(await panel.locator("[data-error]").getAttribute("data-category"), "missing");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test("with no provider the panel still inspects and says so", { skip: skipReason }, async () => {
  const { page, errors } = await open("/no-provider");
  try {
    const panel = page.locator("[data-ecmanim=correction-panel]");
    assert.match(await panel.innerText(), /no correction provider installed/);
    assert.equal(await panel.locator("li").count(), 3);
    await panel.locator("li").first().click();
    assert.equal(await panel.locator("[data-proposal]").count(), 0);
    await panel.locator("button[data-action=accept]").click();
    assert.equal(await panel.locator("[data-error]").getAttribute("data-error"), "no-provider");
    assert.equal(await panel.locator("[data-error]").getAttribute("data-category"), "failed");
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test("the overlay is drawn on the frame in the right place under a panned and zoomed camera, and its toggles redraw it", { skip: skipReason }, async () => {
  const { page, errors } = await open("/");
  try {
    const panel = page.locator("[data-ecmanim=correction-panel]");
    // pan and zoom the player's camera, then measure again through it
    await page.evaluate(() => {
      const el: any = document.getElementById("p");
      const cam = el.player.camera;
      cam.frameCenter = [1.2, 0.6, 0];
      cam.zoom = 0.7; // 2D: zoom < 1 zooms in
      (window as any).__ecmanimCorrections.session.refresh();
    });
    await panel.locator("button[data-action=refresh]").click();
    await panel.locator("li").first().click();
    // only the proposed outlines: drop authored and arrows with the panel's own checkboxes
    await panel.locator("[data-toggle=authored]").uncheck();
    await panel.locator("[data-toggle=arrows]").uncheck();
    const proposed = await page.evaluate(GREEN_BBOX);
    assert.ok(proposed, "green proposed outlines are drawn on the frame");
    await panel.locator("[data-toggle=proposed]").uncheck();
    assert.equal(await page.evaluate(GREEN_BBOX), null, "toggling proposed off removes them");
    await panel.locator("[data-toggle=proposed]").check();
    assert.deepEqual(await page.evaluate(GREEN_BBOX), proposed, "and on again redraws the same outlines");
    // after accepting, the texts' own footprints (measured through the same camera) are where the outlines were
    const ids = await page.evaluate(() => (window as any).__ecmanimCorrections.session.proposals.map((p: any) => p.id));
    await panel.locator("button[data-action=accept]").click();
    const truth = await page.evaluate(async (want: string[]) => {
      const me: any = await import("/src/measure/index.ts");
      const el: any = document.getElementById("p");
      const cam = el.player.camera;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const m of el.player.liveMobjects) {
        if (!want.includes(me.mobjectId(m))) continue;
        const e = me.measureBounds(m, { camera: cam }).projected.envelope;
        minX = Math.min(minX, e.x); minY = Math.min(minY, e.y); maxX = Math.max(maxX, e.x + e.width); maxY = Math.max(maxY, e.y + e.height);
      }
      return { minX, minY, maxX, maxY };
    }, ids);
    // the player canvas may be a different size than the camera's pixel grid: compare in camera pixels
    const scale = await page.evaluate(() => { const el: any = document.getElementById("p"); return el.player.canvas.width / el.player.camera.pixelWidth; });
    for (const k of ["minX", "minY", "maxX", "maxY"] as const) {
      assert.ok(Math.abs(proposed![k] - truth[k] * scale) <= 4, `${k}: outline ${proposed![k]} vs moved text ${truth[k] * scale}`);
    }
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
