import { test } from "node:test";
import assert from "node:assert/strict";
import { Text, MarkupText } from "../src/mobject/text/Text.ts";
import { CanvasRenderer, Camera } from "../src/renderer/CanvasRenderer.ts";
import { getDefaultFont, setDefaultFontSync, registerNodeFontAutoLoader } from "../src/mobject/vectorized_text.ts";
import { resolveFontPath, loadVectorFont } from "../src/node.ts";
import { Circle } from "../src/mobject/geometry.ts";
import type { RectResult } from "../src/measure/index.ts";
import { measureText, textMeasurementKey, isTextMeasurementStale, getFontReadiness } from "../src/measure/index.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";

const R = (r: RectResult) => { assert.ok(r.ok, "expected a rect"); return (r as { rect: any }).rect; };
const fontPath = resolveFontPath();
const haveFont = !!fontPath;
if (haveFont) await loadVectorFont();
const canvasMod = await loadNapiCanvas();

test("measureText rejects non-text", () => {
  assert.throws(() => measureText(new Circle() as any), TypeError);
});

test("vector text: line count, baselines, ascent/descent, cap height, layout vs ink", { skip: !haveFont }, () => {
  const t = new Text("Hello\nWorld gy", { fontSize: 0.5 });
  const m = measureText(t, { time: 1.5, frameIndex: 45 });
  assert.equal(m.provisional, false);
  assert.deepEqual(m.provisionalReasons, []);
  assert.equal(m.source, "vector-glyphs");
  assert.equal(m.lineCount, 2);
  assert.equal(m.lines.length, 2);
  assert.equal(m.stamp.time, 1.5);
  assert.equal(m.stamp.frameIndex, 45);
  assert.equal(m.stamp.space.yAxis, "up");
  assert.equal(m.stamp.space.name, "world");
  // baselines go down the page by exactly the line advance
  assert.ok(Math.abs((m.lines[0].baseline! - m.lines[1].baseline!) - 0.5 * 1.2) < 1e-9);
  assert.ok(m.ascent! > 0 && m.descent! > 0 && m.capHeight! > 0);
  assert.ok(m.capHeight! < m.ascent!);
  // ink of "Hello" sits above its baseline; descender line ("gy") dips below its baseline
  assert.ok(R(m.lines[0].ink).y >= m.lines[0].baseline! - 0.02, "round glyphs overshoot the baseline slightly");
  assert.ok(R(m.lines[1].ink).y < m.lines[1].baseline! - 1e-3);
  // layout box contains the ink of every line
  for (const l of m.lines) {
    assert.ok(R(l.ink).x >= R(l.layout).x - 0.2 && R(l.ink).x + R(l.ink).width <= R(l.layout).x + R(l.layout).width + 0.2);
  }
  assert.ok(R(m.layout).height > R(m.ink).height - 1e-9 || R(m.layout).width > 0);
  assert.equal(m.quality.baselines, "measured");
  assert.equal(m.font.state, "ready");
  assert.ok(m.font.unitsPerEm! > 0);
  assert.ok(Object.isFrozen(m) && Object.isFrozen(m.lines[0]), "measurements are immutable");
});

test("repeated reads are identical and do not mutate the text", { skip: !haveFont }, () => {
  const t = new Text("Repeat", { fontSize: 0.4 });
  const before = JSON.stringify(t.points) + JSON.stringify(t.getBoundingBox());
  const a = measureText(t);
  const b = measureText(t);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(t.points) + JSON.stringify(t.getBoundingBox()), before);
});

test("moves and uniform scaling stay exact-ish and are reported as scaled", { skip: !haveFont }, () => {
  const t = new Text("Scale me", { fontSize: 0.5 });
  const a = measureText(t);
  t.shift([2, 1, 0]).scale(2);
  const b = measureText(t);
  assert.equal(b.provisional, false);
  assert.equal(b.quality.layout, "scaled");
  assert.ok(Math.abs(b.ascent! - 2 * a.ascent!) < 1e-9);
  assert.ok(Math.abs(b.lines[0].advance! - 2 * a.lines[0].advance!) < 1e-9);
  // baseline moves with the text
  const c0 = t.getCenter();
  assert.ok(Math.abs(b.lines[0].baseline! - (a.lines[0].baseline! * 2 + c0[1])) < 1e-9);
});

test("rotated or point-edited text is flagged provisional", { skip: !haveFont }, () => {
  const t = new Text("Rotate me", { fontSize: 0.5 });
  t.rotate(0.4);
  const m = measureText(t);
  assert.equal(m.provisional, true);
  assert.ok(m.provisionalReasons.includes("geometry-edited-after-layout"));
  const s = new Text("Stretch", { fontSize: 0.5 });
  s.stretch?.(2, 0) ?? s.applyToPoints((p) => [p[0] * 2, p[1], p[2]]);
  assert.ok(measureText(s).provisionalReasons.includes("non-uniform-scale"));
});

test("invalidation key changes with content, style, wrap width and line spacing", { skip: !haveFont }, () => {
  const base = textMeasurementKey(new Text("Same", { fontSize: 0.5 }));
  assert.equal(textMeasurementKey(new Text("Same", { fontSize: 0.5 })), base, "deterministic");
  assert.notEqual(textMeasurementKey(new Text("Other", { fontSize: 0.5 })), base);
  assert.notEqual(textMeasurementKey(new Text("Same", { fontSize: 0.6 })), base);
  assert.notEqual(textMeasurementKey(new Text("Same", { fontSize: 0.5, weight: "bold" })), base);
  assert.notEqual(textMeasurementKey(new Text("Same", { fontSize: 0.5, lineSpacing: 1.5 })), base);
  assert.notEqual(textMeasurementKey(new Text("Same words here", { fontSize: 0.5, width: 1 })), textMeasurementKey(new Text("Same words here", { fontSize: 0.5, width: 5 })));
  const t = new Text("Edit", { fontSize: 0.5 });
  const m = measureText(t);
  assert.equal(isTextMeasurementStale(m, t), false);
  t.text = "Edited";
  assert.equal(isTextMeasurementStale(m, t), true);
});

test("wrap width produces more lines, which a remeasure reports", { skip: !haveFont }, () => {
  const long = "A fairly long title that cannot fit on one narrow line";
  const wide = measureText(new Text(long, { fontSize: 0.5 }));
  const wrapped = measureText(new Text(long, { fontSize: 0.5, width: 4 }));
  assert.equal(wide.lineCount, 1);
  assert.ok(wrapped.lineCount > 1);
  assert.ok(R(wrapped.layout).width <= 4 + 1e-6);
});

test("mixed scripts, numbers and markup are measured without error", { skip: !haveFont }, () => {
  for (const s of ["Latin 123 ΑΒΓ Привет", "日本語 text", "مرحبا", "é combining"]) {
    const m = measureText(new Text(s, { fontSize: 0.4 }));
    assert.ok(R(m.layout).width > 0, s);
  }
  const mk = measureText(new MarkupText("<b>bold</b> and <i>italic</i>", { fontSize: 0.4 }));
  assert.ok(mk.lineCount >= 1 && R(mk.layout).width > 0);
});

test("font failure: raster fallback is explicitly provisional with missing metrics", () => {
  const saved = getDefaultFont();
  setDefaultFontSync(null); // simulate no usable font ...
  registerNodeFontAutoLoader(() => { throw new Error("no system font"); }); // ... and a failing lookup
  let m;
  try {
    const t = new Text("fallback", { fontSize: 0.5 });
    assert.equal((t as any)._isText, true, "built via the raster fallback");
    m = measureText(t);
    assert.equal(getFontReadiness(null).state, "unavailable");
  } finally {
    setDefaultFontSync(saved);
  }
  assert.equal(m.provisional, true);
  assert.deepEqual(m.provisionalReasons, ["no-vector-font"]);
  assert.equal(m.source, "raster-estimate");
  assert.equal(m.ascent, null);
  assert.equal(m.capHeight, null);
  assert.equal(m.lines[0].baseline, null);
  assert.equal(m.quality.baselines, "unavailable");
  assert.equal(m.quality.layout, "estimated");
  assert.equal(m.font.state, "unavailable");
});

test("font readiness is reported", { skip: !haveFont }, () => {
  const r = getFontReadiness();
  assert.equal(r.state, "ready");
  assert.equal(r.shapingRequested, "opentype");
  assert.equal(typeof r.fontId, "number");
});

// Compare measured ink with what the renderer actually paints (Node, pinned system font).
test("measured ink matches painted pixels", { skip: !haveFont || !canvasMod }, () => {
  const W = 960, H = 540;
  const { createCanvas } = canvasMod;
  const text = new Text("Painted\nRight gjy 123", { fontSize: 0.6 });
  text.shift([0.5, 0.3, 0]);
  const m = measureText(text);
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: 8, background: "#000000" });
  const renderer = new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => createCanvas(w, h) });
  text.setColor("#ffffff");
  text.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  renderer.renderScene([text]);
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  assert.ok(maxX > minX, "something was painted");
  const ppu = H / 8;
  const ink = R(m.ink);
  const exp = {
    minX: (ink.x / (8 * W / H) + 0.5) * W, maxX: ((ink.x + ink.width) / (8 * W / H) + 0.5) * W,
    minY: (0.5 - (ink.y + ink.height) / 8) * H, maxY: (0.5 - ink.y / 8) * H,
  };
  const tol = 3; // px: antialiasing + the 100-threshold
  assert.ok(Math.abs(minX - exp.minX) <= tol, `minX ${minX} vs ${exp.minX}`);
  assert.ok(Math.abs(maxX + 1 - exp.maxX) <= tol, `maxX ${maxX} vs ${exp.maxX}`);
  assert.ok(Math.abs(minY - exp.minY) <= tol, `minY ${minY} vs ${exp.minY}`);
  assert.ok(Math.abs(maxY + 1 - exp.maxY) <= tol, `maxY ${maxY} vs ${exp.maxY}`);
  void ppu;
});
