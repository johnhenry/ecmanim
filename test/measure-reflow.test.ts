// Reflow of measured text inside an explicit readability budget (#205, epic #200).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Text } from "../src/mobject/text/Text.ts";
import { CanvasRenderer, Camera } from "../src/renderer/CanvasRenderer.ts";
import { loadVectorFont } from "../src/node.ts";
import { loadNapiCanvas } from "./_snapshot_util.ts";
import { reflowText, buildReflowedText, measureText, inspectFrame } from "../src/measure/index.ts";
import type { ReflowSource, ReflowBudget, ReflowStrategy } from "../src/measure/index.ts";

await loadVectorFont();
const canvasMod = await loadNapiCanvas();

const LONG = "A title that is far too wide to fit on a single line of the frame";
const src = (text: string, extra: Partial<ReflowSource["config"]> = {}): ReflowSource => ({ text, config: { fontSize: 0.7, ...extra } });
const FULL: ReflowStrategy[] = [
  { kind: "wrap" }, { kind: "line-spacing", min: 1.0 }, { kind: "shrink", minFontSize: 0.35 }, { kind: "ellipsize" }, { kind: "hide" }, { kind: "reject" },
];

test("text that fits is left exactly as authored", () => {
  const r = reflowText(src("Short"), { maxWidth: 12, maxHeight: 3 }, FULL);
  assert.equal(r.ok, true);
  assert.equal(r.outcome, "authored");
  assert.equal(r.selected, null);
  assert.equal(r.config.fontSize, 0.7);
  assert.equal(r.text, "Short");
  assert.equal(r.loss.truncated, false);
  assert.equal(r.loss.shrunkFrom, null);
  assert.equal(r.steps.length, 1);
});

test("a title wider than the budget is repaired by an explicit wrap, never silently", () => {
  const budget: ReflowBudget = { maxWidth: 6, maxHeight: 6 };
  assert.equal(reflowText(src(LONG), budget, []).ok, false, "with no strategy the title is rejected, not changed");
  assert.equal(reflowText(src(LONG), budget, []).reason, "no-strategy-fit");
  const r = reflowText(src(LONG), budget, [{ kind: "wrap" }]);
  assert.equal(r.ok, true);
  assert.equal(r.outcome, "adjusted");
  assert.equal(r.selected!.kind, "wrap");
  assert.ok(r.measured!.width <= 6 + 1e-9 && r.measured!.lineCount > 1);
  assert.equal(r.config.fontSize, 0.7, "wrapping does not change the authored size");
  assert.equal(r.loss.truncated, false);
  assert.equal(r.steps[0].fits, false, "the authored attempt is recorded as not fitting");
});

test("width fits but wrapped height overflows: the next strategy runs, and the order is the author's", () => {
  const budget: ReflowBudget = { maxWidth: 6, maxHeight: 3 };
  const wrapOnly = reflowText(src(LONG), budget, [{ kind: "wrap" }]);
  assert.equal(wrapOnly.ok, false, "wrapped to the width, it is too tall");
  assert.ok(wrapOnly.steps.some((s) => s.strategy === "wrap" && s.measured && s.measured.width <= 6 && s.measured.height > 3));
  const shrunk = reflowText(src(LONG), budget, [{ kind: "wrap" }, { kind: "shrink", minFontSize: 0.3 }]);
  assert.equal(shrunk.ok, true);
  assert.equal(shrunk.selected!.kind, "shrink");
  assert.ok(shrunk.config.fontSize < 0.7 && shrunk.config.fontSize >= 0.3);
  assert.equal(shrunk.loss.shrunkFrom, 0.7);
  assert.ok(shrunk.measured!.height <= 3 + 1e-9);
  // Same strategies, other order: ellipsize first loses content that shrinking would have kept.
  const lossy = reflowText(src(LONG), budget, [{ kind: "wrap" }, { kind: "ellipsize" }, { kind: "shrink", minFontSize: 0.3 }]);
  assert.equal(lossy.selected!.kind, "ellipsize");
  assert.equal(lossy.loss.truncated, true);
  assert.ok(lossy.loss.removedChars > 0 && lossy.text.endsWith("…"));
  assert.equal(lossy.original.text, LONG, "the original content is retained");
});

test("shrinking never goes below the minimum readable size", () => {
  const r = reflowText(src(LONG), { maxWidth: 1.5, maxHeight: 0.6 }, [{ kind: "shrink", minFontSize: 0.5 }]);
  assert.equal(r.ok, false);
  const sizes = r.steps.filter((s) => s.strategy === "shrink").map((s) => s.params.fontSize as number);
  assert.ok(sizes.length > 0 && Math.min(...sizes) >= 0.5 - 1e-9);
  assert.equal(r.config.fontSize, 0.7, "a failed reflow reports the authored configuration");
  // The budget floor applies when the strategy has none.
  const b = reflowText(src(LONG), { maxWidth: 1.5, maxHeight: 0.6, minFontSize: 0.6 }, [{ kind: "shrink" }]);
  assert.ok(b.steps.every((s) => s.strategy !== "shrink" || (s.params.fontSize as number) >= 0.6 - 1e-9));
});

test("line spacing can be tightened to fit, within its floor", () => {
  const spaced = { ...src("one two three four five six seven eight nine ten", { lineSpacing: 2 }) };
  const budget: ReflowBudget = { maxWidth: 5, maxHeight: 6.6 };
  const r = reflowText(spaced, budget, [{ kind: "wrap" }, { kind: "line-spacing", min: 1.1 }]);
  assert.equal(r.ok, true);
  assert.equal(r.selected!.kind, "line-spacing");
  assert.ok(r.config.lineSpacing < 2 && r.config.lineSpacing >= 1.1 - 1e-9);
});

test("tracking is not supported by Text and is reported as such", () => {
  const r = reflowText(src(LONG), { maxWidth: 6, maxHeight: 6 }, [{ kind: "tracking" }, { kind: "wrap" }]);
  const step = r.steps.find((s) => s.strategy === "tracking")!;
  assert.equal(step.applied, false);
  assert.equal(step.reason, "unsupported");
  assert.equal(r.ok, true);
});

test("growing the container reports the size needed, within the allowed growth", () => {
  const r = reflowText(src("Wide label that needs room"), { maxWidth: 3, maxHeight: 1 }, [{ kind: "grow", maxWidth: 16, maxHeight: 2 }]);
  assert.equal(r.ok, true);
  assert.equal(r.selected!.kind, "grow");
  assert.ok(r.container!.width > 3 && r.container!.width <= 16 && r.container!.height <= 2);
  const no = reflowText(src(LONG), { maxWidth: 3, maxHeight: 1 }, [{ kind: "grow", maxWidth: 4, maxHeight: 1.2 }]);
  assert.equal(no.ok, false);
});

test("hide only applies to optional content; reject is explicit and terminal", () => {
  const budget: ReflowBudget = { maxWidth: 1, maxHeight: 0.3 };
  const mand = reflowText(src(LONG), budget, [{ kind: "hide" }]);
  assert.equal(mand.ok, false);
  assert.equal(mand.steps.find((s) => s.strategy === "hide")!.reason, "not-optional");
  const opt = reflowText({ ...src(LONG), optional: true }, budget, [{ kind: "hide" }]);
  assert.equal(opt.ok, true);
  assert.equal(opt.outcome, "hidden");
  assert.equal(opt.hidden, true);
  assert.equal(opt.loss.hidden, true);
  assert.equal(buildReflowedText(opt), null);
  const rej = reflowText(src(LONG), budget, [{ kind: "reject" }, { kind: "shrink" }]);
  assert.equal(rej.ok, false);
  assert.equal(rej.reason, "rejected");
  assert.equal(rej.steps.some((s) => s.strategy === "shrink"), false, "nothing runs after reject");
});

test("iterations are bounded; cycles and no-progress are detected", () => {
  const capped = reflowText(src(LONG), { maxWidth: 0.5, maxHeight: 0.2 }, [{ kind: "shrink", minFontSize: 0.01, factor: 0.99 }], { maxIterations: 5 });
  assert.equal(capped.ok, false);
  assert.equal(capped.stopped, "iteration-limit");
  assert.ok(capped.iterations <= 5);
  // Wrapping an unbreakable string at the same width twice cannot change anything.
  const stuck = reflowText(src("Unbreakable".repeat(8)), { maxWidth: 2, maxHeight: 3 }, [{ kind: "wrap" }, { kind: "wrap" }]);
  assert.equal(stuck.ok, false);
  assert.ok(stuck.steps.some((s) => s.progress === false));
  const cyc = reflowText(src(LONG), { maxWidth: 6, maxHeight: 3 }, [{ kind: "wrap", width: 8 }, { kind: "wrap", width: 8 }]);
  assert.ok(cyc.steps.some((s) => s.reason === "cycle" || s.progress === false));
});

test("reflow is a pure function of source and budget: it restores the original when space returns", () => {
  const source = src(LONG);
  const frozen = JSON.stringify(source);
  const tight = reflowText(source, { maxWidth: 4.5, maxHeight: 3 }, FULL);
  assert.equal(tight.outcome, "adjusted");
  const roomy = reflowText(source, { maxWidth: 30, maxHeight: 3 }, FULL);
  assert.equal(roomy.outcome, "authored");
  assert.equal(roomy.text, LONG);
  assert.equal(JSON.stringify(source), frozen, "the source is never mutated");
});

test("long words, CJK, RTL, mixed sizes, numbers and paragraph breaks terminate with a reported outcome", () => {
  const cases: Array<[string, ReflowSource]> = [
    ["long word", src("Supercalifragilisticexpialidocious_and_more_letters_here")],
    ["cjk", src("これは非常に長いタイトルですがスペースで区切られていません")],
    ["rtl", src("هذا عنوان طويل جدا لا يمكن أن يناسب سطرا واحدا")],
    ["mixed sizes", { text: "Heading 12345 and a trailing explanation", config: { fontSize: 1.0, lineSpacing: 1.4 } }],
    ["numbers", src("Revenue 1,234,567.89 USD, up 12.5% on 9,876,543.21 last year")],
    ["paragraphs", src("First paragraph is fairly long and wraps.\n\nSecond paragraph, also long enough to wrap around.")],
  ];
  for (const [name, source] of cases) {
    const r = reflowText(source, { maxWidth: 5, maxHeight: 2.2, minFontSize: 0.3 }, FULL);
    assert.ok(["fit", "exhausted", "iteration-limit", "cycle", "no-progress"].includes(r.stopped), name);
    assert.ok(r.ok || r.reason, `${name}: a failure carries a reason`);
    assert.equal(r.original.text, source.text, name);
    if (r.ok && !r.hidden) {
      assert.ok(r.measured!.width <= 5 + 1e-6 && r.measured!.height <= 2.2 + 1e-6, `${name} fits: ${JSON.stringify(r.measured)}`);
      const t = buildReflowedText(r)!;
      const m = measureText(t);
      assert.ok(m.layout.ok);
    }
    // Information loss is explicit whenever the text differs from the original.
    if (r.ok && r.text !== source.text.replace(/\s+/g, " ") && !r.config.width) assert.equal(r.loss.truncated, true, name);
  }
  // CJK has no spaces: wrapping breaks between characters, and a height budget that is too small still rejects.
  const cjk = reflowText(cases[1][1], { maxWidth: 5, maxHeight: 0.5 }, [{ kind: "wrap" }]);
  assert.equal(cjk.ok, false);
  assert.ok(cjk.steps.filter((s) => s.strategy === "wrap").length > 1, "character-level breaks were tried");
  const roomy = reflowText(cases[1][1], { maxWidth: 5, maxHeight: 6 }, [{ kind: "wrap" }]);
  assert.equal(roomy.ok, true);
});

test("provisional measurements are reported in the result", () => {
  const r = reflowText(src("Short"), { maxWidth: 12 }, []);
  assert.equal(typeof r.measured!.provisional, "boolean");
});

test("the reflowed text, rendered at 1920x1080, fits the budget in pixels", { skip: !canvasMod }, () => {
  const W = 1920, H = 1080;
  const frameH = 8, frameW = frameH * W / H;
  const budget: ReflowBudget = { maxWidth: 6, maxHeight: 2.4 };
  const r = reflowText(src(LONG), budget, [{ kind: "wrap" }, { kind: "shrink", minFontSize: 0.35 }]);
  assert.equal(r.ok, true);
  const t = buildReflowedText(r)!;
  t.setStyle?.({ fillColor: "#ffffff", fillOpacity: 1, strokeWidth: 0, strokeOpacity: 0 });
  const canvas = canvasMod!.createCanvas(W, H);
  const ctx = canvas.getContext("2d");
  const camera = new Camera({ pixelWidth: W, pixelHeight: H, frameHeight: frameH, background: "#000000" });
  new CanvasRenderer(ctx as any, camera, { createCanvas: (w: number, h: number) => canvasMod!.createCanvas(w, h) }).renderScene([t]);
  const data = ctx.getImageData(0, 0, W, H).data;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[(y * W + x) * 4] > 100) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  assert.ok(maxX > minX);
  const ppu = H / frameH;
  assert.ok((maxX + 1 - minX) / ppu <= budget.maxWidth + 0.03, `painted width ${(maxX + 1 - minX) / ppu}`);
  assert.ok((maxY + 1 - minY) / ppu <= budget.maxHeight! + 0.03, `painted height ${(maxY + 1 - minY) / ppu}`);
  void frameW;
  // And inspection agrees the reflowed text is not cut or overlapping anything.
  assert.equal(inspectFrame([t]).problems.length, 0);
});

test("reflow does not change Text itself (default path untouched)", () => {
  const a = new Text(LONG, { fontSize: 0.7 });
  const b = new Text(LONG, { fontSize: 0.7 });
  reflowText(src(LONG), { maxWidth: 4, maxHeight: 2 }, FULL);
  assert.equal(JSON.stringify(a.getAllPoints()), JSON.stringify(b.getAllPoints()));
});
