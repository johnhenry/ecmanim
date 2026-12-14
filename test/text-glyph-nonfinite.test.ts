// #214: a glyph outline with non-finite points (opentype.js `toPathData` rounding bug) dropped the glyph and the
// tail of the line from paint while measureText still covered the whole line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Text } from "../src/mobject/text/Text.ts";
import { VMobject } from "../src/mobject/VMobject.ts";
import { setDefaultFontSync } from "../src/mobject/vectorized_text.ts";
import { buildGlyphRun, glyphPathData } from "../src/mobject/text_shaping.ts";
import { parsePathToSubpaths } from "../src/mobject/svg_path.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { measureText } from "../src/measure/index.ts";
import { resolveFontPath, loadVectorFont } from "../src/node.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const otMod: any = await import("opentype.js");
const ot: any = otMod.default ?? otMod;

/** A glyph path whose coordinates sit within float noise of an integer, as pen-x accumulation produces. */
function noisyPath(): any {
  const p = new ot.Path();
  p.moveTo(180.60000000000002, -8.9);
  p.quadraticCurveTo(191.00000000000003, -6.4, 195.8, -6.4);
  p.quadraticCurveTo(205.4, -6.4, 209.65, -1.7000000000000002);
  p.lineTo(171.60000000000002, -50.00000000000001);
  p.close();
  return p;
}
const finite = (m: any) => m.points.every((p: number[]) => p.every((v) => Number.isFinite(v)));

test("opentype.js toPathData really does emit NaN for these coordinates (the premise of #214)", () => {
  assert.match(noisyPath().toPathData(3), /NaN/);
});

test("glyphPathData never emits a non-finite token and keeps every coordinate", () => {
  const d = glyphPathData(noisyPath());
  assert.doesNotMatch(d, /NaN|Infinity|undefined/);
  const subs = parsePathToSubpaths(d);
  const flat = subs.flat();
  assert.ok(flat.every((pt) => pt.every(Number.isFinite)));
  assert.ok(flat.some((pt) => Math.abs(pt[0] - 195.8) < 1e-9 && Math.abs(pt[1] + 6.4) < 1e-9), "the curve that held the NaN control point still ends at 195.8, -6.4");
  assert.match(d, /191 -6\.4/, "and its control point is 191, -6.4");
});

test("glyphPathData leaves a clean path exactly as opentype.js wrote it", () => {
  const p = new ot.Path();
  p.moveTo(10, 20); p.lineTo(30.5, 40.25); p.close();
  assert.equal(glyphPathData(p), p.toPathData(3));
});

test("a run built from such glyphs is all finite (stub font, no system font needed)", () => {
  const font: any = {
    unitsPerEm: 1000,
    charToGlyph: () => ({ advanceWidth: 600, getPath: () => noisyPath() }),
    getKerningValue: () => 0,
  };
  const { entries } = buildGlyphRun("0123", { font, scaleToWorld: 0.014 });
  assert.equal(entries.length, 4);
  for (const e of entries) { assert.ok(e.mob.points.length > 0); assert.ok(finite(e.mob), "no NaN in a glyph"); }
});

test("measureText reports non-finite glyph geometry as provisional instead of covering it silently", async () => {
  await loadVectorFont();
  const t: any = new Text("Hello", { fontSize: 0.5 });
  assert.equal(measureText(t).provisional, false);
  t.chars.submobjects[2].points[3][0] = NaN; // a broken outline, as #214 produced
  const m = measureText(t);
  assert.equal(m.provisional, true);
  assert.ok(m.provisionalReasons.includes("non-finite-geometry"));
});

// The real reproduction needs Noto Sans (the font on a NixOS box with noto-fonts); other machines skip it.
const noto = (() => {
  const env = process.env.ECMANIM_TEST_NOTO_SANS;
  if (env) return env;
  const p = resolveFontPath("Noto Sans");
  return p && p.endsWith("NotoSans.ttf") ? p : null;
})();

test("Noto Sans digits: every glyph of the #214 line is finite, and measured ink equals painted ink", { skip: noto ? false : "Noto Sans is not installed (set ECMANIM_TEST_NOTO_SANS=<NotoSans.ttf>)" }, async () => {
  const b = readFileSync(noto!);
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  const font: any = ot.parse(buf);
  font._rawFontBytes = buf;
  setDefaultFontSync(font);
  const t: any = new Text("0123456789 3.14159 -42%", { fontSize: 0.5 });
  assert.equal(t.submobjects.length, 23);
  t.submobjects.forEach((g: VMobject, i: number) => assert.ok(finite(g), `glyph ${i} has only finite points`));
  const m: any = measureText(t);
  assert.equal(m.provisional, false);
  const canvasMod = await loadNapiCanvas();
  if (!canvasMod) return;
  const W = 960, H = 540;
  const canvas = canvasMod.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: 8, background: "#000000" });
  t.setColor("#ffffff");
  t.setStyle({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => canvasMod.createCanvas(w, h) }).renderScene([t]);
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, maxX = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  const fw = 8 * W / H;
  const ink = m.ink.rect;
  const expMin = (ink.x / fw + 0.5) * W, expMax = ((ink.x + ink.width) / fw + 0.5) * W;
  assert.ok(Math.abs(minX - expMin) <= 3 && Math.abs(maxX + 1 - expMax) <= 3, `painted ${minX}..${maxX + 1}px vs measured ${expMin}..${expMax}px (the whole line, not "012 456789 3.141")`);
});
