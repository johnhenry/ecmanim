// #173: inspection storyboards. Segment-end frame times, contact-sheet tiling,
// renderStoryboard() and `ecmanim inspect --storyboard <dir>`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectMotion, segmentEnds, storyboardFrames, storyboardPairs } from "../src/measure/index.ts";
import { contactSheets, contactSheetLayout, storyboardCaption, loadContactSheetCanvas } from "../src/measure/contact_sheet.ts";
import { renderStoryboard } from "../src/node.ts";
import { toPlanIR } from "../src/authoring/plan.ts";
import { Problems } from "./fixtures/inspect/problems.ts";
import { Holds } from "./fixtures/inspect/holds.ts";
import { Depth, Flat, Moves, OnlyMove } from "./fixtures/inspect/depth.ts";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, "..", "bin", "ecmanim.ts");
const fx = (n: string) => join(here, "fixtures", "inspect", n);
const run = (...args: string[]) => spawnSync("node", [CLI, "inspect", ...args], { encoding: "utf8", cwd: join(here, "..") });

const seg = (index: number, kind: "play" | "wait", startFrame: number, time: number, source: string | null = `s.ts:${index + 1}`) =>
  ({ index, kind, startFrame, time, source, animations: [] as string[] });

// ---- step 1: frame times from segments ------------------------------------------------------------------------------

test("segmentEnds: a segment ends where the next starts, the last one with the scene", () => {
  const ends = segmentEnds([seg(0, "play", 0, 0), seg(1, "wait", 30, 1), seg(2, "play", 45, 1.5)], 2.5, 74);
  assert.deepEqual(ends.map((e) => [e.index, e.kind, e.time, e.frame, e.frames, e.source]), [
    [0, "play", 1, 29, 30, "s.ts:1"],
    [1, "wait", 1.5, 44, 15, "s.ts:2"],
    [2, "play", 2.5, 74, 30, "s.ts:3"],
  ]);
});

test("segmentEnds: without a duration the last segment is left out; without a last frame its frame is null", () => {
  const segments = [seg(0, "play", 0, 0), seg(1, "play", 30, 1)];
  assert.deepEqual(segmentEnds(segments).map((e) => e.index), [0]);
  assert.deepEqual(segmentEnds(segments, null).map((e) => e.index), [0]);
  const withDuration = segmentEnds(segments, 2);
  assert.equal(withDuration[1].time, 2);
  assert.equal(withDuration[1].frame, null);
  assert.equal(withDuration[1].frames, null);
  assert.deepEqual(segmentEnds([], 3), []);
});

test("segmentEnds: a segment that produced no frames has frames 0 and no frame", () => {
  const ends = segmentEnds([seg(0, "play", 0, 0), seg(1, "wait", 30, 1), seg(2, "play", 30, 1)], 2, 59);
  assert.equal(ends[1].frames, 0);
  assert.equal(ends[1].frame, null);
  assert.equal(ends[2].frame, 59);
});

test("segmentEnds does not change its input and copies the animation list", () => {
  const segments = [{ ...seg(0, "play", 0, 0), animations: ["Create(Circle#3)"] }];
  const frozen = JSON.stringify(segments);
  const ends = segmentEnds(segments, 1, 29);
  ends[0].animations.push("x");
  assert.equal(JSON.stringify(segments), frozen);
});

test("storyboardFrames: segment ends by default, the sampled frames with -t times", () => {
  const segments = [seg(0, "play", 0, 0), seg(1, "wait", 9, 0.3), seg(2, "play", 18, 0.6)];
  const bySegment = storyboardFrames({
    sampling: { mode: "segments" }, segments, sceneDuration: 0.9,
    samples: [{ frame: 8, time: 0.3 }, { frame: 17, time: 0.6 }, { frame: 26, time: 0.9 }],
  });
  assert.equal(bySegment.explicit, false);
  assert.deepEqual(bySegment.frames, [
    { index: 0, frame: 8, time: 0.3, source: "s.ts:1" },
    { index: 1, frame: 17, time: 0.6, source: "s.ts:2" },
    { index: 2, frame: 26, time: 0.9, source: "s.ts:3" },
  ]);
  const byTime = storyboardFrames({
    sampling: { mode: "times", times: [0.5] }, segments, sceneDuration: null,
    samples: [{ frame: 14, time: 0.5 }],
  });
  assert.equal(byTime.explicit, true);
  assert.deepEqual(byTime.frames, [{ index: 1, frame: 14, time: 0.5, source: "s.ts:2" }]);
});

test("storyboardFrames: a `final` sample has no frame to draw; no segments falls back to the samples", () => {
  const withFinal = storyboardFrames({
    sampling: { mode: "segments" }, segments: [seg(0, "play", 0, 0)], sceneDuration: 0.3,
    samples: [{ frame: 8, time: 0.3 }, { frame: 9, time: 0.3, final: true }],
  });
  assert.deepEqual(withFinal.frames.map((f) => f.frame), [8]);
  const noSegments = storyboardFrames({ sampling: { mode: "segments" }, sceneDuration: 0.3, samples: [{ frame: 8, time: 0.3 }] });
  assert.deepEqual(noSegments.frames, [{ index: -1, frame: 8, time: 0.3, source: null }]);
});

// ---- step 2: tiling -------------------------------------------------------------------------------------------------

test("contactSheetLayout: six 960x540 tiles per sheet, and the sheet size does not depend on the frame count", () => {
  const pages = contactSheetLayout(7);
  assert.equal(pages.length, 2);
  assert.deepEqual(pages.map((p) => p.tiles.length), [6, 1]);
  assert.deepEqual([pages[0].width, pages[0].height], [8 + 3 * 968, 8 + 2 * (540 + 40 + 8)]);
  assert.deepEqual([pages[1].width, pages[1].height], [pages[0].width, pages[0].height]);
  const [a, , , d] = pages[0].tiles;
  assert.deepEqual([a.x, a.y, a.width, a.height], [8, 8, 960, 540]);
  assert.deepEqual(a.caption, { x: 8, y: 548, width: 960, height: 40 });
  assert.deepEqual([d.x, d.y], [8, 8 + 588], "the fourth tile starts the second row");
  assert.equal(pages[1].tiles[0].frame, 6);
  assert.deepEqual(contactSheetLayout(0), []);
});

test("contactSheetLayout rejects sizes that are not whole numbers", () => {
  assert.throws(() => contactSheetLayout(3, { columns: 0 }), /columns must be a whole number of at least 1/);
  assert.throws(() => contactSheetLayout(3, { tileWidth: 10.5 }), /tileWidth/);
  assert.throws(() => contactSheetLayout(-1), /number of frames/);
});

test("storyboardCaption: `#idx t=1.50 file:line`, without the location when it is not known", () => {
  assert.equal(storyboardCaption({ index: 3, time: 1.5, source: "scenes/intro.ts:42" }), "#3 t=1.50 scenes/intro.ts:42");
  assert.equal(storyboardCaption({ index: 0, time: 0.333, source: null }), "#0 t=0.33");
});

const solid = (width: number, height: number, rgba: number[], caption?: string) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { data, width, height, ...(caption ? { caption } : {}) };
};
const pixel = (sheet: { data?: Uint8ClampedArray; width: number }, x: number, y: number): number[] =>
  [...sheet.data!.slice((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 4)];

test("contactSheets: each frame fills its tile, empty slots stay background, the PNG decodes to the sheet size", async () => {
  const opts = { tileWidth: 96, tileHeight: 54, captionHeight: 12, gap: 4, raw: true, background: "#102030" };
  const colours = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255], [0, 255, 255, 255], [255, 0, 255, 255], [255, 255, 255, 255]];
  const sheets = await contactSheets(colours.map((c) => solid(192, 108, c)), opts);
  assert.equal(sheets.length, 2);
  for (const sheet of sheets) for (const tile of sheet.tiles) {
    assert.deepEqual(pixel(sheet, tile.x + 48, tile.y + 27), colours[tile.frame], `centre of tile ${tile.frame}`);
    assert.deepEqual(pixel(sheet, tile.x + 1, tile.y + 1), colours[tile.frame], `corner of tile ${tile.frame}`);
    assert.deepEqual(pixel(sheet, tile.x + 48, tile.caption.y + 6), [16, 32, 48, 255], "an empty caption strip is background");
  }
  const second = sheets[1];
  assert.deepEqual(pixel(second, 4 + 100 + 48, 4 + 27), [16, 32, 48, 255], "the unused second slot is background");
  assert.deepEqual([...sheets[0].png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], "PNG signature");
  const { loadImage } = await import("@napi-rs/canvas");
  const decoded = await loadImage(Buffer.from(sheets[0].png));
  assert.deepEqual([decoded.width, decoded.height], [sheets[0].width, sheets[0].height]);
  assert.equal((await contactSheets([solid(4, 4, [1, 2, 3, 255])], { ...opts, raw: false }))[0].data, undefined, "pixels only with raw: true");
});

test("contactSheets: a frame of another shape is fitted inside its tile and centred", async () => {
  const [sheet] = await contactSheets([solid(50, 50, [255, 0, 0, 255])], { tileWidth: 100, tileHeight: 50, captionHeight: 0, gap: 0, raw: true, background: "#000000" });
  assert.deepEqual(pixel(sheet, 50, 25), [255, 0, 0, 255], "the square is in the middle");
  assert.deepEqual(pixel(sheet, 10, 25), [0, 0, 0, 255], "bars at the sides");
  assert.deepEqual(pixel(sheet, 90, 25), [0, 0, 0, 255]);
});

test("contactSheets: a caption is drawn in its strip", async () => {
  const opts = { tileWidth: 200, tileHeight: 40, captionHeight: 30, gap: 0, raw: true, background: "#000000" };
  const [sheet] = await contactSheets([solid(200, 40, [0, 0, 0, 255], "#1 t=0.50 a.ts:3")], opts);
  const strip = sheet.tiles[0].caption;
  let lit = 0;
  for (let y = strip.y; y < strip.y + strip.height; y++) for (let x = strip.x; x < strip.x + strip.width; x++) if (pixel(sheet, x, y)[0] > 128) lit++;
  assert.ok(lit > 20, `caption pixels: ${lit}`);
  for (let x = 0; x < 200; x += 7) assert.deepEqual(pixel(sheet, x, 20), [0, 0, 0, 255], "nothing is drawn over the picture");
});

test("contactSheets: wrong byte counts are refused, and a missing canvas package is named with the install command", async () => {
  await assert.rejects(contactSheets([{ data: new Uint8ClampedArray(10), width: 2, height: 2 }]), /frame 0 has 10 bytes; 2 by 2 RGBA is 16/);
  await assert.rejects(contactSheets([{ data: new Uint8ClampedArray(0), width: 0, height: 2 }]), /frame 0 needs a whole width and height/);
  await assert.rejects(
    loadContactSheetCanvas(() => Promise.reject(new Error("Cannot find package '@napi-rs/canvas'"))),
    (e: Error) => /needs @napi-rs\/canvas/.test(e.message) && /npm install @napi-rs\/canvas/.test(e.message) && /Cannot find package/.test(e.message),
  );
  await assert.rejects(loadContactSheetCanvas(() => Promise.resolve({})), /needs @napi-rs\/canvas/);
  assert.deepEqual(await contactSheets([]), [], "no frames, no sheets (and no canvas needed)");
});

// ---- step 3: renderStoryboard and the CLI flag ----------------------------------------------------------------------

test("renderStoryboard: one captioned tile per play/wait end, showing that frame", async () => {
  const report = await inspectMotion(Problems, { fps: 30, sampling: { mode: "segments" } });
  const board = await renderStoryboard(Problems, report, { sheet: { raw: true }, verbose: false });
  assert.equal(board.sheets.length, 1);
  assert.deepEqual([board.pixelWidth, board.pixelHeight, board.fps], [960, 540, 30]);
  assert.deepEqual(board.frames.map((f) => [f.index, f.frame, f.sheet]), [[0, 8, 0], [1, 17, 0], [2, 26, 0]]);
  assert.match(board.frames[0].caption, /^#0 t=0\.30 .*problems\.ts:7$/);
  assert.match(board.frames[2].caption, /^#2 t=0\.90 .*problems\.ts:14$/);
  const sheet = board.sheets[0];
  const centre = (i: number) => { const t = board.frames[i].tile!; return pixel(sheet, t.x + 330, t.y + 230); };
  // The green cover is only there in the last segment; (330, 230) is inside it and clear of the text and the line.
  assert.deepEqual(centre(2), [0, 255, 0, 255]);
  assert.deepEqual(centre(0), [0, 0, 0, 255]);
  assert.deepEqual(centre(1), [0, 0, 0, 255]);
});

test("renderStoryboard: a frame equal to the one before is dropped, unless the times were explicit", async () => {
  const bySegment = await inspectMotion(Holds, { fps: 30, sampling: { mode: "segments" } });
  const board = await renderStoryboard(Holds, bySegment, { verbose: false });
  assert.deepEqual(board.frames.map((f) => f.dropped ?? "shown"), ["shown", "identical", "shown", "identical"]);
  assert.deepEqual(board.frames.map((f) => f.sheet), [0, null, 0, null]);
  assert.equal(board.sheets[0].tiles.length, 2);

  const byTime = await inspectMotion(Holds, { fps: 30, sampling: { mode: "times", times: [0.25, 0.35] } });
  const explicit = await renderStoryboard(Holds, byTime, { verbose: false });
  assert.deepEqual(explicit.frames.map((f) => f.dropped ?? "shown"), ["shown", "shown"], "both asked-for frames are kept");
  assert.deepEqual(explicit.frames.map((f) => f.index), [1, 1], "captioned with the wait they fall in");

  const kept = await renderStoryboard(Holds, bySegment, { verbose: false, dropIdentical: false });
  assert.equal(kept.sheets[0].tiles.length, 4);
});

test("renderStoryboard: the tile size and an explicit resolution set the render size", async () => {
  const report = await inspectMotion(Holds, { fps: 30, sampling: { mode: "times", times: [0.1] } });
  const small = await renderStoryboard(Holds, report, { verbose: false, sheet: { tileWidth: 320, tileHeight: 180 } });
  assert.deepEqual([small.pixelWidth, small.pixelHeight], [320, 180]);
  const sized = await renderStoryboard(Holds, report, { verbose: false, pixelWidth: 200, pixelHeight: 200, sheet: { tileWidth: 320, tileHeight: 180 } });
  assert.deepEqual([sized.pixelWidth, sized.pixelHeight], [200, 200]);
  assert.deepEqual([sized.sheets[0].tiles[0].width, sized.sheets[0].tiles[0].height], [320, 180]);
});

test("CLI: --storyboard writes numbered sheets and leaves the report and the exit code as they were", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-storyboard-"));
  try {
    const plain = run(fx("problems.ts"), "Problems");
    const out = join(dir, "sheets");
    const r = run(fx("problems.ts"), "Problems", "--storyboard", out);
    assert.equal(r.status, plain.status, r.stderr);
    assert.equal(r.stdout, plain.stdout, "the text report is unchanged");
    assert.match(r.stderr, /Wrote 1 storyboard sheet \(3 frames\)/);
    assert.deepEqual(readdirSync(out), ["storyboard-01.png"]);
    assert.deepEqual([...readFileSync(join(out, "storyboard-01.png")).subarray(0, 4)], [137, 80, 78, 71]);

    const json = run(fx("holds.ts"), "Holds", "--json", "--storyboard", join(dir, "holds"));
    assert.equal(json.status, 0, json.stderr);
    assert.equal(JSON.parse(json.stdout).version, 1, "stdout is still only the JSON report");
    assert.match(json.stderr, /2 frames, 2 identical to the one before left out/);

    assert.equal(plain.stderr.includes("storyboard"), false, "nothing about storyboards without the flag");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --storyboard needs a directory and cannot be combined with --every-frame", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-storyboard-"));
  try {
    const missing = run(fx("clean.ts"), "Clean", "--storyboard");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /--storyboard needs a directory/);
    const every = run(fx("clean.ts"), "Clean", "--every-frame", "--storyboard", join(dir, "a"));
    assert.equal(every.status, 2);
    assert.match(every.stderr, /cannot be combined/);
    assert.equal(existsSync(join(dir, "a")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- --from/--to: a time window on the storyboard --------------------------------------------------------------------

test("storyboardFrames: a window keeps the frames whose time is inside it, ends included", () => {
  const report = {
    sampling: { mode: "segments" as const }, sceneDuration: 2.5,
    segments: [seg(0, "play", 0, 0), seg(1, "wait", 30, 1), seg(2, "play", 45, 1.5)],
    samples: [{ frame: 29, time: 1 }, { frame: 44, time: 1.5 }, { frame: 74, time: 2.5 }],
  };
  const all = storyboardFrames(report);
  assert.deepEqual(all.frames.map((f) => f.index), [0, 1, 2]);
  assert.deepEqual(storyboardFrames(report, null), all);
  assert.deepEqual(storyboardFrames(report, {}), all);
  assert.deepEqual(storyboardFrames(report, { from: 1.2 }).frames.map((f) => f.index), [1, 2]);
  assert.deepEqual(storyboardFrames(report, { to: 1.5 }).frames.map((f) => f.index), [0, 1]);
  assert.deepEqual(storyboardFrames(report, { from: 1, to: 1 }).frames.map((f) => f.index), [0]);
  assert.deepEqual(storyboardFrames(report, { from: 3 }).frames, []);
  assert.equal(storyboardFrames(report, { from: 1.2 }).explicit, false);
  const byTime = { ...report, sampling: { mode: "times" as const, times: [1, 2.5], end: false } };
  assert.deepEqual(storyboardFrames(byTime, { from: 2 }).frames.map((f) => f.time), [2.5]);
  assert.equal(storyboardFrames(byTime, { from: 2 }).explicit, true);
});

test("renderStoryboard: `window` draws only the play/wait ends inside it; without it every end, as before", async () => {
  const report = await inspectMotion(Problems, { fps: 30, sampling: { mode: "segments" } });
  const all = await renderStoryboard(Problems, report, { verbose: false });
  assert.deepEqual(all.frames.map((f) => f.index), [0, 1, 2]);
  const windowed = await renderStoryboard(Problems, report, { verbose: false, window: { from: 0.4, to: 0.7 } });
  assert.deepEqual(windowed.frames.map((f) => [f.index, f.frame, f.sheet]), [[1, 17, 0]]);
  assert.equal(windowed.sheets[0].tiles.length, 1);
  const none = await renderStoryboard(Problems, report, { verbose: false, window: { from: 5 } });
  assert.deepEqual([none.frames.length, none.sheets.length], [0, 0]);
});

test("CLI: --storyboard with --from/--to draws the play/wait ends inside the window", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-storyboard-"));
  try {
    const plain = run(fx("problems.ts"), "Problems", "--from", "0.4", "--to", "0.7");
    const r = run(fx("problems.ts"), "Problems", "--from", "0.4", "--to", "0.7", "--storyboard", join(dir, "w"));
    assert.equal(r.status, plain.status, r.stderr);
    assert.equal(r.stdout, plain.stdout, "the report of the window is unchanged");
    assert.match(r.stderr, /Wrote 1 storyboard sheet \(1 frame\)/);
    assert.deepEqual(readdirSync(join(dir, "w")), ["storyboard-01.png"]);
    const from = run(fx("problems.ts"), "Problems", "--from", "0.6", "--storyboard", join(dir, "f"));
    assert.match(from.stderr, /Wrote 1 storyboard sheet \(2 frames\)/);
    const to = run(fx("problems.ts"), "Problems", "--to", "0.6", "--storyboard", join(dir, "t"));
    assert.match(to.stderr, /Wrote 1 storyboard sheet \(2 frames\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- step 4: numbered problem boxes ----------------------------------------------------------------------------------

import { problemsAtFrame } from "../src/measure/index.ts";
import { Camera, Text, Line, Rectangle } from "../src/index.ts";

const isRed = (p: number[]) => p[0] === 255 && p[1] === 59 && p[2] === 48;
const redIn = (sheet: any, t: { x: number; y: number; width: number; height: number }): number => {
  let n = 0;
  for (let y = t.y; y < t.y + t.height; y++) for (let x = t.x; x < t.x + t.width; x++) if (isRed(pixel(sheet, x, y))) n++;
  return n;
};

test("allOccurrences lists every sample of a problem; without it the report is what it was", async () => {
  const opts = { fps: 30, sampling: { mode: "exact" as const } };
  const plain = await inspectMotion(Problems, opts);
  const full = await inspectMotion(Problems, { ...opts, allOccurrences: true });
  assert.ok(plain.problems.length > 0 && plain.problems.every((p) => !("all" in p)));
  // Object ids are numbered per process, so number them per report before comparing.
  const norm = (r: any) => { const ids: string[] = []; return JSON.stringify(r).replace(/\b[A-Z]\w*#\d+/g, (id) => { if (!ids.includes(id)) ids.push(id); return `id${ids.indexOf(id)}`; }); };
  assert.equal(norm({ ...full, problems: full.problems.map(({ all: _all, ...p }) => p) }), norm(plain));
  for (const p of full.problems) {
    assert.equal(p.all!.length, p.samples);
    assert.deepEqual([p.all![0], p.all!.at(-1)], [p.first, p.last]);
  }
  // Without the list only first, last and worst are known; with it, every frame between.
  const i = full.problems.findIndex((p) => p.samples > 4);
  assert.ok(i >= 0);
  const known = new Set([plain.problems[i].first.frame, plain.problems[i].last.frame, plain.problems[i].worst.frame]);
  const between = full.problems[i].all!.find((o) => !known.has(o.frame))!;
  assert.equal(problemsAtFrame(plain, between.frame).some((p) => p.number === i + 1), false);
  assert.deepEqual(problemsAtFrame(full, between.frame).find((p) => p.number === i + 1)!.key, full.problems[i].key);
});

test("renderStoryboard boxes each problem at its frame, numbered by its place in the report; marks: false does not", async () => {
  const report = await inspectMotion(Problems, { fps: 30, sampling: { mode: "segments" }, allOccurrences: true });
  const board = await renderStoryboard(Problems, report, { sheet: { raw: true }, verbose: false });
  assert.deepEqual(board.frames.map((f) => f.problems.map((p) => [p.number, p.key])), [
    [], [[1, report.problems[0].key]], [[2, report.problems[1].key]],
  ]);
  const sheet = board.sheets[0];
  assert.equal(redIn(sheet, board.frames[0].tile!), 0, "no problem, no box");
  assert.ok(redIn(sheet, board.frames[1].tile!) > 500);
  // The outline is on the measured rectangle: camera space, centred, 14.22 by 8 units on 960 by 540 pixels.
  const cover = board.frames[2].problems[0].bounds[1], t = board.frames[2].tile!;
  const left = Math.round(t.x + 480 + cover.x * 67.5 - 4), midY = Math.round(t.y + 270 - (cover.y + cover.height / 2) * 67.5);
  assert.ok(isRed(pixel(sheet, left, midY)), "left edge of the cover's box");
  assert.equal(isRed(pixel(sheet, left - 6, midY)), false);

  const clean = await renderStoryboard(Problems, report, { sheet: { raw: true }, verbose: false, marks: false });
  for (const f of clean.frames) assert.equal(redIn(clean.sheets[0], f.tile!), 0);
  assert.deepEqual(clean.frames.map((f) => f.problems.length), [0, 1, 1], "still listed");
  const { problems: _p, ...noProblems } = report;
  const bare = await renderStoryboard(Problems, noProblems, { sheet: { raw: true }, verbose: false });
  assert.deepEqual(Buffer.from(bare.sheets[0].data!), Buffer.from(clean.sheets[0].data!));
});

test("renderStoryboard: boxes follow a panned and zoomed camera", async () => {
  const strike = async (s: any) => {
    s.camera ??= new Camera();
    s.camera.frameCenter = [3, 1, 0];
    s.camera.zoom = 2;
    s.add(new Text("Hello", { fontSize: 1 }).moveTo([3, 1, 0]), new Line([1, 1, 0], [5, 1, 0]));
    await s.wait(0.1);
  };
  const report = await inspectMotion(strike, { fps: 30, sampling: { mode: "segments" }, allOccurrences: true });
  assert.equal(report.problems[0].check, "crossing");
  const board = await renderStoryboard(strike, report, { sheet: { raw: true }, verbose: false });
  // Zoom 2 shows twice the frame, so the 4-unit line is 135 px wide each side of the centre (plus stroke and 4 px of room).
  const t = board.frames[0].tile!, y = t.y + 270;
  let min = Infinity, max = -Infinity;
  for (let x = t.x; x < t.x + t.width; x++) if (isRed(pixel(board.sheets[0], x, y))) { min = Math.min(min, x - t.x); max = Math.max(max, x - t.x); }
  assert.ok(Math.abs(min - (480 - 67.5 - 5)) < 4 && Math.abs(max - (480 + 67.5 + 5)) < 4, `${min}..${max}`);
});

test("renderStoryboard keeps an equal picture that shows a problem the one before did not", async () => {
  const hidden = async (s: any) => {
    s.add(new Rectangle({ width: 6, height: 3, fillColor: "#00ff00", fillOpacity: 1 }).setZIndex(1));
    await s.wait(0.1);
    s.add(new Text("Revenue", { fontSize: 0.6 }));
    await s.wait(0.1);
    await s.wait(0.1);
  };
  const report = await inspectMotion(hidden, { fps: 30, sampling: { mode: "segments" }, allOccurrences: true });
  assert.deepEqual(report.problems.map((p) => p.check), ["covered"]);
  const board = await renderStoryboard(hidden, report, { verbose: false });
  assert.deepEqual(board.frames.map((f) => f.dropped ?? "shown"), ["shown", "shown", "identical"]);
  const clean = await renderStoryboard(hidden, report, { verbose: false, marks: false });
  assert.deepEqual(clean.frames.map((f) => f.dropped ?? "shown"), ["shown", "identical", "identical"]);
});

test("contactSheets: boxes stay inside their tile, and tags on one corner do not cover each other", async () => {
  const opts = { tileWidth: 200, tileHeight: 120, captionHeight: 10, gap: 10, columns: 1, rows: 1, raw: true, background: "#000000" };
  const frame = solid(200, 120, [0, 0, 0, 255]);
  const outside = [{ x: -500, y: -500, width: 50, height: 50, label: "1" }, { x: 900, y: 900, width: 5, height: 5, label: "2" }];
  const [sheet] = await contactSheets([{ ...frame, boxes: outside }], opts);
  const all = redIn(sheet, { x: 0, y: 0, width: sheet.width, height: sheet.height });
  assert.ok(all > 0, "a box outside the picture is marked at its edge");
  assert.equal(redIn(sheet, sheet.tiles[0]), all, "and nothing is drawn outside the tile");
  const box = { x: 60, y: 60, width: 40, height: 30 };
  const area = async (boxes: any[]) => { const [s] = await contactSheets([{ ...frame, boxes }], opts); return redIn(s, s.tiles[0]); };
  const none = await area([box, box]), one = await area([{ ...box, label: "1" }]), two = await area([{ ...box, label: "1" }, { ...box, label: "1" }]);
  assert.ok(two - none > 1.7 * (one - none), "two tags take two places");
});

test("CLI: --storyboard names each number on stderr; the JSON report is the same with and without it", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-storyboard-"));
  try {
    const plain = run(fx("problems.ts"), "Problems", "--json");
    const r = run(fx("problems.ts"), "Problems", "--json", "--storyboard", join(dir, "s"));
    assert.equal(r.stdout, plain.stdout);
    JSON.parse(r.stdout).problems.forEach((p: any, i: number) => assert.ok(r.stderr.includes(`  ${i + 1}  ${p.check} ${p.key}  on #${i + 1}`), r.stderr));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- step 5: 3D scenes ----------------------------------------------------------------------------------------------

test("a 3D scene has the pictures and the boxes, and says that depth was not checked", async () => {
  const report = await inspectMotion(Depth, { sampling: { mode: "segments" }, allOccurrences: true });
  const board = await renderStoryboard(Depth, report);
  assert.deepEqual(board.frames.map((f) => [f.threeD, f.sheet]), [[true, 0], [true, 0]]);
  for (const f of board.frames) assert.match(f.caption, /^#\d t=\d\.\d\d 3D \S+depth\.ts:\d+$/);
  assert.ok(board.frames[0].problems.some((p) => p.check === "cut" || p.check === "off-screen"), JSON.stringify(report.problems));
  if (process.env.STORYBOARD_PICTURE) writeFileSync(process.env.STORYBOARD_PICTURE, board.sheets[0].png);
  const flat = await renderStoryboard(Flat, await inspectMotion(Flat, { sampling: { mode: "segments" } }));
  assert.ok(!("threeD" in flat.frames[0]) && !/3D/.test(flat.frames[0].caption));

  const dir = mkdtempSync(join(tmpdir(), "ecm-3d-"));
  try {
    for (const more of [[], ["--before", fx("depth.ts"), "--before-scene", "Depth"]]) {
      const r = run(fx("depth.ts"), "Depth", "--storyboard", dir, ...more);
      assert.match(r.stderr, /3D: #0, #1: the places in the picture were checked, but not what is in front of what/, r.stderr);
    }
    assert.doesNotMatch(run(fx("depth.ts"), "Flat", "--storyboard", dir).stderr, /3D/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the end of each moveCamera() is checked and drawn, and the numbers of play() and wait() stay", async () => {
  const report = await inspectMotion(Moves, { sampling: { mode: "segments" }, allOccurrences: true });
  assert.deepEqual(report.segments!.map((s) => [s.kind, s.index, s.startFrame]), [["wait", 0, 0], ["move", 0, 18], ["move", 1, 33], ["wait", 1, 48]]);
  const board = await renderStoryboard(Moves, report);
  const checked = report.samples.filter((s) => !s.final).map((s) => s.frame);
  assert.deepEqual(checked, [17, 32, 47, 53]);
  assert.deepEqual(board.frames.map((f) => f.frame), checked);
  assert.deepEqual(board.frames.map((f) => f.caption.replace(/ \S+depth\.ts:\d+$/, "")), ["#0 t=0.60 3D", "camera #0 t=1.10 3D", "camera #1 t=1.60 3D", "#1 t=1.80 3D"]);
  for (const f of board.frames) assert.ok(f.problems.some((p) => p.check === "small-text"), `${f.caption}: ${JSON.stringify(f.problems)}`);
  const lines = board.frames.map((f) => Number(/:(\d+)$/.exec(f.source!)![1]));
  assert.deepEqual(lines, [lines[0], lines[0] + 1, lines[0] + 2, lines[0] + 3]);

  const plan = await toPlanIR(Moves, { sources: true });
  assert.deepEqual(plan.segments.map((g) => Number(/:(\d+)$/.exec(g.source!)![1])), [lines[0], lines[0] + 3], "ecmanim plan has no moves");

  const only = await renderStoryboard(OnlyMove, await inspectMotion(OnlyMove, { sampling: { mode: "segments" } }));
  assert.match(only.frames[0].caption, /^camera #0 t=0\.50 3D/);
  const pairs = storyboardPairs(await inspectMotion(OnlyMove, { sampling: { mode: "segments" } }), report).pairs;
  assert.deepEqual(pairs.map((p) => [p.before?.frame ?? null, p.after?.frame ?? null]), [[null, 17], [14, 32], [null, 47], [null, 53]]);
  assert.match(run(fx("depth.ts"), "Moves", "--storyboard", join(tmpdir(), "ecm-none"), "-t", "0.8").stderr, /3D: camera #0:/);
});
