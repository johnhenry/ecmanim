// Browser painted-pixel comparison for text metrics (#201, epic #200).
//
// The same pinned font, the same strings and the same camera are measured and
// painted twice: once in Node (@napi-rs/canvas) and once in real Chromium (the
// repo's own sources loaded unbundled, painted by the Canvas-2D backend into a
// <canvas>). Each backend's painted ink bounds are compared with the measured
// ink, and the two backends' measurements are compared with each other.
//
// Skipped, with the reason printed, when there is no pinned font, no
// `@napi-rs/canvas` or no launchable Chromium. Set ECMANIM_REQUIRE_BROWSER=1
// (CI's browser job does) to turn a missing browser into a failure instead.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Text, MarkupText } from "../src/mobject/text/Text.ts";
import { MathTex, initMathTex } from "../src/mobject/mathtex.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { setDefaultFontSync } from "../src/mobject/vectorized_text.ts";
import { resolveFontPath } from "../src/node.ts";
import { measureText } from "../src/measure/index.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";
import { launchBrowser, startSourceServer } from "./_browser_util.ts";
import type { BrowserHandle, StaticServer } from "./_browser_util.ts";

const W = 960, H = 540, FRAME_H = 8;
const CASES: Array<{ name: string; text: string; kind: "text" | "markup" | "math"; fontSize: number; shift: [number, number] }> = [
  { name: "multiline", text: "Painted\nRight gjy 123", kind: "text", fontSize: 0.6, shift: [0.5, 0.3] },
  { name: "numbers", text: "0123456789 3.14159 -42%", kind: "text", fontSize: 0.5, shift: [-1, -1] },
  { name: "mixed-scripts", text: "Hello Привет Γειά café", kind: "text", fontSize: 0.5, shift: [0, 1.2] },
  { name: "math", text: "\\frac{a}{b} + x^2 = \\sqrt{2}", kind: "math", fontSize: 0.6, shift: [-1.5, 0.2] },
  { name: "markup", text: "<b>Bold</b> and <i>italic</i> 42", kind: "markup", fontSize: 0.45, shift: [0.2, -2] },
];

const PIN = JSON.parse(readFileSync(new URL("./fixtures/measure-browser-font.json", import.meta.url), "utf8"));
// The pinned font is found by its own name (or ECMANIM_PINNED_FONT=<path>), never as "whatever the machine's default sans is".
const fontPath: string | null = process.env.ECMANIM_PINNED_FONT || resolveFontPath(PIN.family);
const canvasMod = await loadNapiCanvas();
const requireBrowser = process.env.ECMANIM_REQUIRE_BROWSER === "1";

let browser: BrowserHandle | null = null;
let server: StaticServer | null = null;
let skipReason: string | false = false;
if (!fontPath) skipReason = `the pinned font (${PIN.family}) was not found: install it or set ECMANIM_PINNED_FONT=<path to ${PIN.file}>`;
else if (!fontPath.endsWith(PIN.file)) skipReason = `looked up "${PIN.family}" but got ${fontPath}, not ${PIN.file}: set ECMANIM_PINNED_FONT=<path to ${PIN.file}>`;
else if (!canvasMod) skipReason = "@napi-rs/canvas is not available";
else {
  browser = await launchBrowser();
  if (!browser.ok) { skipReason = `browser unavailable: ${browser.reason}`; browser = null; }
}
if (skipReason) {
  console.log(`# measure-browser: skipped: ${skipReason}`);
  if (requireBrowser) { console.error(`ECMANIM_REQUIRE_BROWSER=1 but ${skipReason}`); process.exitCode = 1; }
}

const fontBytes = fontPath ? readFileSync(fontPath) : null;
if (!skipReason && fontBytes) {
  const sha = createHash("sha256").update(fontBytes).digest("hex");
  const opentypeMod: any = await import("opentype.js");
  const ot = opentypeMod.default ?? opentypeMod;
  const parsed = ot.parse(fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength));
  const rev = parsed.tables?.head?.fontRevision;
  if (rev !== PIN.fontRevision) skipReason = `the pinned font is ${PIN.family} ${PIN.fontRevision}; ${fontPath} is revision ${rev}`;
  else console.log(`# measure-browser: font ${fontPath} revision ${rev} sha256 ${sha}${sha === PIN.sha256 ? "" : ` (pinned build is ${PIN.sha256})`}`);
}

before(async () => {
  if (skipReason) return;
  const html = `<!doctype html><meta charset="utf-8"><script type="importmap">${JSON.stringify({ imports: {
    "opentype.js": "/node_modules/opentype.js/dist/opentype.mjs",
    "fflate": "/node_modules/fflate/esm/browser.js",
  } })}</script><body style="margin:0"><canvas id="c" width="${W}" height="${H}"></canvas></body>`;
  server = await startSourceServer({ "/": { type: "text/html", body: html }, "/font.ttf": { type: "font/ttf", body: fontBytes! } });
});
after(async () => {
  if (browser && browser.ok) await browser.close();
  if (server) await server.close();
});

interface Px { minX: number; minY: number; maxX: number; maxY: number }
/** Measured ink rectangle (world, Y-up) to canvas pixels (top-left, Y-down). */
function inkToPx(ink: { x: number; y: number; width: number; height: number }): Px {
  const fw = FRAME_H * W / H;
  return {
    minX: (ink.x / fw + 0.5) * W, maxX: ((ink.x + ink.width) / fw + 0.5) * W,
    minY: (0.5 - (ink.y + ink.height) / FRAME_H) * H, maxY: (0.5 - ink.y / FRAME_H) * H,
  };
}
function paintedBounds(data: Uint8ClampedArray | Buffer): Px | null {
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  return maxX < 0 ? null : { minX, minY, maxX: maxX + 1, maxY: maxY + 1 };
}
const build = (c: (typeof CASES)[number]) => {
  const t: any = c.kind === "markup" ? new MarkupText(c.text, { fontSize: c.fontSize })
    : c.kind === "math" ? new MathTex(c.text, { fontSize: c.fontSize }) : new Text(c.text, { fontSize: c.fontSize });
  t.shift([c.shift[0], c.shift[1], 0]);
  t.setColor?.("#ffffff");
  t.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  return t;
};

async function nodeRun() {
  const opentype = (await import("opentype.js")).default;
  const buf = fontBytes!.buffer.slice(fontBytes!.byteOffset, fontBytes!.byteOffset + fontBytes!.byteLength);
  const font: any = opentype.parse(buf);
  font._rawFontBytes = buf;
  setDefaultFontSync(font);
  const out: Record<string, any> = {};
  await initMathTex();
  for (const c of CASES) {
    const t = build(c);
    const m: any = measureText(t);
    const canvas = canvasMod.createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: FRAME_H, background: "#000000" });
    new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => canvasMod.createCanvas(w, h) }).renderScene([t]);
    out[c.name] = {
      ink: m.ink.ok ? m.ink.rect : null, provisional: m.provisional, lineCount: m.lineCount, source: m.source,
      painted: paintedBounds(ctx.getImageData(0, 0, W, H).data),
    };
  }
  return out;
}

/** Runs inside Chromium: the same sources, unbundled. */
async function browserRun(): Promise<Record<string, any>> {
  const page = await (browser as any).browser.newPage({ viewport: { width: W, height: H } });
  const errors: string[] = [];
  page.on("pageerror", (e: any) => errors.push(e.message));
  try {
    await page.goto(server!.url + "/");
    // MathTex needs MathJax, which the browser fetches from a CDN: it is compared in Node only.
    const result = await page.evaluate(async ({ cases, W, H, FRAME_H }: any) => {
      const lib: any = await import("/src/index.ts");
      const me: any = await import("/src/measure/index.ts");
      await lib.setDefaultFont("/font.ttf");
      const out: Record<string, any> = {};
      const canvas = document.getElementById("c") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      for (const c of cases) {
        const t: any = c.kind === "markup" ? new lib.MarkupText(c.text, { fontSize: c.fontSize })
          : c.kind === "math" ? new lib.MathTex(c.text, { fontSize: c.fontSize }) : new lib.Text(c.text, { fontSize: c.fontSize });
        t.shift([c.shift[0], c.shift[1], 0]);
        t.setColor?.("#ffffff");
        t.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
        const m: any = me.measureText(t);
        const camera = new lib.Camera({ pixelWidth: W, pixelHeight: H, frameHeight: FRAME_H, background: "#000000" });
        const mk = (w: number, h: number) => { const k = document.createElement("canvas"); k.width = w; k.height = h; return k; };
        new lib.CanvasRenderer(ctx, camera, { createCanvas: mk }).renderScene([t]);
        const data = ctx.getImageData(0, 0, W, H).data;
        let minX = W, minY = H, maxX = -1, maxY = -1;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
        }
        out[c.name] = {
          ink: m.ink.ok ? m.ink.rect : null, provisional: m.provisional, lineCount: m.lineCount, source: m.source,
          painted: maxX < 0 ? null : { minX, minY, maxX: maxX + 1, maxY: maxY + 1 },
        };
      }
      // Raster fallback text: the estimate versus what the browser's own font stack paints.
      ctx.clearRect(0, 0, W, H);
      const rt: any = new lib.RasterText("Raster fallback 123", { fontSize: 0.6 });
      rt.setColor("#ffffff");
      const rm: any = me.measureText(rt);
      const cam2 = new lib.Camera({ pixelWidth: W, pixelHeight: H, frameHeight: FRAME_H, background: "#000000" });
      new lib.CanvasRenderer(ctx, cam2, { createCanvas: (w: number, h: number) => { const k = document.createElement("canvas"); k.width = w; k.height = h; return k; } }).renderScene([rt]);
      const d2 = ctx.getImageData(0, 0, W, H).data;
      let a = W, b = H, c2 = -1, d = -1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (d2[(y * W + x) * 4] > 100) { if (x < a) a = x; if (x > c2) c2 = x; if (y < b) b = y; if (y > d) d = y; }
      }
      out["__raster"] = {
        provisional: rm.provisional, reasons: rm.provisionalReasons, source: rm.source,
        layout: rm.layout.ok ? rm.layout.rect : null, painted: c2 < 0 ? null : { minX: a, minY: b, maxX: c2 + 1, maxY: d + 1 },
      };
      return out;
    }, { cases: CASES.filter((c) => c.kind !== "math"), W, H, FRAME_H });
    assert.deepEqual(errors, [], "no page errors");
    return result;
  } finally { await page.close(); }
}

const TOL = 3; // px: antialiasing and the >100 threshold
function assertInk(label: string, ink: any, painted: Px | null) {
  assert.ok(painted, `${label}: something was painted`);
  const e = inkToPx(ink);
  assert.ok(Math.abs(painted!.minX - e.minX) <= TOL, `${label} minX ${painted!.minX} vs ${e.minX}`);
  assert.ok(Math.abs(painted!.maxX - e.maxX) <= TOL, `${label} maxX ${painted!.maxX} vs ${e.maxX}`);
  assert.ok(Math.abs(painted!.minY - e.minY) <= TOL, `${label} minY ${painted!.minY} vs ${e.minY}`);
  assert.ok(Math.abs(painted!.maxY - e.maxY) <= TOL, `${label} maxY ${painted!.maxY} vs ${e.maxY}`);
}

test("measured ink matches painted pixels in Node and in Chromium, and the two backends agree", { skip: skipReason }, async () => {
  const node = await nodeRun();
  const web = await browserRun();
  for (const c of CASES) {
    const n = node[c.name], w = web[c.name];
    if (c.kind === "math") {
      // MathTex: outlines only, no font baseline, so the report is provisional; its ink still matches the paint.
      assert.equal(n.provisional, true, "MathTex is provisional (no typographic metrics)");
      assertInk(`node/${c.name}`, n.ink, n.painted);
      assert.equal(w, undefined, "not run in the browser (MathJax comes from a CDN there)");
      continue;
    }
    assert.equal(n.provisional, false, `${c.name}: Node measurement is not provisional`);
    assert.equal(w.provisional, false, `${c.name}: browser measurement is not provisional`);
    assert.equal(n.source, "vector-glyphs");
    assert.equal(w.source, "vector-glyphs");
    assertInk(`node/${c.name}`, n.ink, n.painted);
    assertInk(`browser/${c.name}`, w.ink, w.painted);
    // Same font, same shaping: the measurements themselves agree across backends.
    for (const k of ["x", "y", "width", "height"]) {
      assert.ok(Math.abs(n.ink[k] - w.ink[k]) < 1e-6, `${c.name}: ink.${k} ${n.ink[k]} vs ${w.ink[k]}`);
    }
    assert.equal(n.lineCount, w.lineCount);
    // Painted ink agrees between the two rasterisers within antialiasing.
    for (const k of ["minX", "minY", "maxX", "maxY"] as const) {
      assert.ok(Math.abs(n.painted[k] - w.painted[k]) <= TOL, `${c.name}: painted ${k} ${n.painted[k]} vs ${w.painted[k]}`);
    }
  }
});

test("repeated reads in the browser are identical", { skip: skipReason }, async () => {
  const a = await browserRun(), b = await browserRun();
  for (const c of CASES.filter((k) => k.kind !== "math")) assert.deepEqual(a[c.name].ink, b[c.name].ink);
});

test("raster fallback text is reported provisional, and its estimate is the right order of magnitude in the browser", { skip: skipReason }, async () => {
  const r = (await browserRun())["__raster"];
  assert.equal(r.provisional, true);
  assert.ok(r.reasons.length > 0, "provisional with reasons");
  assert.ok(r.painted, "the browser painted the fallback text");
  const fw = FRAME_H * W / H;
  const estW = (r.layout.width / fw) * W, estH = (r.layout.height / FRAME_H) * H;
  const paintedW = r.painted.maxX - r.painted.minX, paintedH = r.painted.maxY - r.painted.minY;
  // An estimate, not a promise: it must not be wildly off, and the report says it is provisional.
  assert.ok(paintedW > 0.4 * estW && paintedW < 2.0 * estW, `width: painted ${paintedW}px vs estimate ${estW}px`);
  assert.ok(paintedH > 0.2 * estH && paintedH < 2.0 * estH, `height: painted ${paintedH}px vs estimate ${estH}px`);
});
