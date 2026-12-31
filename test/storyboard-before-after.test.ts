// #173: before/after pairs. Matching frames and problems of two reports, the paired contact sheets, and
// `ecmanim inspect --storyboard <dir> --before <file> / --before-scene <name> / --no-marks`.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareProblems, comparedProblemsAtFrame, inspectMotion, storyboardPairs } from "../src/measure/index.ts";
import type { ComparableReport, MotionProblem } from "../src/measure/index.ts";
import { contactSheets, renderStoryboard, renderStoryboardComparison } from "../src/node.ts";
import { Camera, Line, Rectangle } from "../src/index.ts";
import { Draft, Fixed } from "./fixtures/inspect/before-after.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n: string) => join(here, "fixtures", "inspect", n);
const run = (...args: string[]) => spawnSync("node", [join(here, "..", "bin", "ecmanim.ts"), "inspect", ...args], { encoding: "utf8", cwd: join(here, "..") });
const SEGMENTS = { fps: 30, sampling: { mode: "segments" as const }, allOccurrences: true };

// ---- reports written by hand -------------------------------------------------------------------------------------------

const problem = (key: string, names: string[], frames: number[], x = 0): MotionProblem => {
  const check = key.split(":")[0] as any, ids = key.split(":")[1].split("+");
  const all = frames.map((frame) => ({ frame, time: (frame + 1) / 10, bounds: [{ x, y: 0, width: 1, height: 1 }], magnitude: 1 }));
  return {
    key, check, severity: "error", message: "", objects: ids.map((id, i) => ({ id, name: names[i], source: null })),
    first: all[0], last: all.at(-1)!, worst: all[0], samples: all.length, occurrences: 1, transient: false, threshold: 0, evidence: {}, all,
  };
};
/** A scene of `n` one-second segments at 10 fps, sampled at the end of each. */
const report = (n: number, problems: MotionProblem[] = [], extra: Partial<ComparableReport> = {}): ComparableReport => ({
  sampling: { mode: "segments" }, sceneDuration: n, problems,
  segments: Array.from({ length: n }, (_, i) => ({ index: i, kind: "play" as const, startFrame: 10 * i, time: i, source: `s.ts:${i + 1}`, animations: [] })),
  samples: Array.from({ length: n }, (_, i) => ({ frame: 10 * i + 9, time: i + 1 })), ...extra,
});
const changes = (b: ComparableReport, a: ComparableReport) => compareProblems(b, a).map((p) => [p.number, p.change, p.before?.key ?? null, p.after?.key ?? null]);

test("storyboardPairs: play/wait ends with the same index; a moment only one scene has faces null", () => {
  const { explicit, pairs } = storyboardPairs(report(2), report(3));
  assert.equal(explicit, false);
  assert.deepEqual(pairs.map((p) => [p.before?.index ?? null, p.after?.index ?? null]), [[0, 0], [1, 1], [null, 2]]);
  assert.deepEqual(storyboardPairs(report(3), report(3), { from: 1.5, to: 2 }).pairs.map((p) => p.after!.index), [1]);
  assert.deepEqual(storyboardPairs(report(0), report(0)).pairs, []);
  const bare = { ...report(2), segments: undefined };
  assert.deepEqual(storyboardPairs(bare, { ...report(1), segments: undefined }).pairs.map((p) => [p.before?.frame ?? null, p.after?.frame ?? null]), [[9, 9], [19, null]]);
});

test("storyboardPairs: with -t, the frames at the same requested time, also when one scene ends before it", () => {
  const at = (times: number[], end: boolean, samples: Array<[number, number]>, duration: number | null) => ({
    ...report(1), sampling: { mode: "times" as const, times, end }, sceneDuration: duration, samples: samples.map(([frame, time]) => ({ frame, time })),
  });
  const long = at([0.5, 2], true, [[4, 0.5], [19, 2], [29, 3]], 3), short = at([0.5, 2], true, [[4, 0.5], [9, 1]], 1);
  const { explicit, pairs } = storyboardPairs(long, short);
  assert.equal(explicit, true);
  assert.deepEqual(pairs.map((p) => [p.before?.time ?? null, p.after?.time ?? null]), [[0.5, 0.5], [2, null], [3, 1]]);
  assert.throws(() => storyboardPairs(long, report(1)), /sampled alike/);
});

test("compareProblems: matched by check and object names, since ids differ between runs; numbers follow the second report", () => {
  const b = report(2, [problem("crossing:Line#1+Text#0", ["strike", "label"], [9]), problem("cut:Text#2", ["caption"], [9, 19])]);
  const a = report(2, [problem("cut:Text#12", ["caption"], [9, 19]), problem("small-text:Text#14", ["note"], [19])]);
  assert.deepEqual(changes(b, a), [
    [1, "unresolved", "cut:Text#2", "cut:Text#12"],
    [2, "new", null, "small-text:Text#14"],
    [3, "resolved", "crossing:Line#1+Text#0", null],
  ]);
  const compared = compareProblems(b, a);
  assert.deepEqual(comparedProblemsAtFrame(compared, "before", 9).map((p) => [p.number, p.key]), [[1, "cut:Text#2"], [3, "crossing:Line#1+Text#0"]]);
  assert.deepEqual(comparedProblemsAtFrame(compared, "after", 19).map((p) => p.number), [1, 2]);
  assert.deepEqual(compareProblems(report(1), report(1)), []);
  // The order of an object pair does not matter; another check on the same object is another problem.
  assert.equal(changes(report(1, [problem("crossing:A#1+B#2", ["x", "y"], [9])]), report(1, [problem("crossing:B#8+A#9", ["y", "x"], [9])]))[0][1], "unresolved");
  assert.deepEqual(changes(report(1, [problem("cut:A#1", ["x"], [9])]), report(1, [problem("small-text:A#1", ["x"], [9])])).map((c) => c[1]), ["new", "resolved"]);
});

test("compareProblems: a problem the other report could not have seen is unknown, not resolved", () => {
  const cut = (frame: number) => problem("cut:Text#2", ["caption"], [frame]);
  const reason = (b: ComparableReport, a: ComparableReport) => { const [p] = compareProblems(b, a); return `${p.change}: ${p.reason}`; };
  assert.match(reason(report(3, [cut(29)]), report(2)), /^unknown: .*t=3s, was not inspected after/, "the scene no longer has that call");
  assert.match(reason(report(1), report(2, [cut(19)])), /^unknown: .*was not inspected before/);
  assert.match(reason(report(1, [cut(9)]), report(1, [], { skippedItems: [{ id: "Text#9", name: "caption", check: "all", reason: "behind-camera", samples: 1 }] })), /^unknown: caption was not checked after: behind-camera/);
  assert.match(reason(report(1, [cut(9)]), report(1, [], { suppressed: [{ key: "cut:Text#9", check: "cut", reason: "on purpose", samples: 1, objects: ["Text#9"] }] })), /^unknown: suppressed after: on purpose/);
  assert.equal(changes(report(1, [cut(9)]), report(1, [], { suppressed: [{ key: "cut:Line#9", check: "cut", reason: "on purpose", samples: 1, objects: ["Line#9"] }] }))[0][1], "resolved", "another kind of object");
  // A range that stopped short measured nothing there, though the frame exists.
  assert.match(reason(report(2, [cut(19)]), { ...report(2), samples: [{ frame: 9, time: 1 }] }), /^unknown/);
  // The state after the last statement is always checked when the scene ran to its end.
  const final = { ...report(1, [cut(10)]), samples: [{ frame: 9, time: 1 }, { frame: 10, time: 1, final: true as const }] };
  assert.equal(changes(final, report(1))[0][1], "resolved");
  assert.equal(changes(final, { ...report(1), sceneDuration: null })[0][1], "unknown");
});

test("compareProblems: several alike are matched by time and place, and say so", () => {
  const b = report(1, [problem("cut:Text#1", ["Text"], [9], -5), problem("cut:Text#2", ["Text"], [9], 5)]);
  const a = report(1, [problem("cut:Text#8", ["Text"], [9], 4.8)]);
  const compared = compareProblems(b, a);
  assert.deepEqual(compared.map((p) => [p.change, p.before?.key]), [["unresolved", "cut:Text#2"], ["resolved", "cut:Text#1"]]);
  assert.ok(compared.every((p) => p.ambiguous));
  // The same key and names in both reports (stable `ids`, or the same construction order) settles it.
  const keyed = report(1, [problem("cut:Text#1", ["Text"], [9], 4.8)]);
  assert.deepEqual(changes(b, keyed), [[1, "unresolved", "cut:Text#1", "cut:Text#1"], [2, "resolved", "cut:Text#2", null]]);
});

// ---- real scenes -------------------------------------------------------------------------------------------------------

const pixel = (sheet: any, x: number, y: number): number[] => [...sheet.data.slice((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 4)];
const redIn = (sheet: any, t: any): number => {
  let n = 0;
  for (let y = t.y; y < t.y + t.height; y++) for (let x = t.x; x < t.x + t.width; x++) { const p = pixel(sheet, x, y); if (p[0] === 255 && p[1] === 59 && p[2] === 48) n++; }
  return n;
};

test("renderStoryboardComparison: before left, after right, one number for a problem on both sides", async () => {
  const before = await inspectMotion(Draft, SEGMENTS), after = await inspectMotion(Fixed, SEGMENTS);
  const opts = { verbose: false, sheet: { raw: true, tileWidth: 480, tileHeight: 270 } };
  const made = await renderStoryboardComparison({ scene: Draft, report: before }, { scene: Fixed, report: after }, opts);
  assert.deepEqual(made.problems.map((p) => [p.number, p.change, p.check]), [
    [1, "unresolved", "cut"], [2, "new", "small-text"], [3, "resolved", "crossing"], [4, "resolved", "covered"],
  ]);
  after.problems.forEach((p, i) => assert.equal(made.problems[i].after, p, "the second report's numbers"));
  assert.deepEqual(made.pairs.map((p) => [p.before!.problems.map((q) => q.number), p.after!.problems.map((q) => q.number)]), [[[], []], [[3], []], [[1, 3], [1]], [[1, 4], [1, 2]]]);
  assert.deepEqual(made.sheets.map((s) => s.tiles.length), [6, 2]);
  for (const p of made.pairs) {
    const [b, a] = [p.before!, p.after!];
    assert.ok(b.tile!.y === a.tile!.y && b.tile!.x < a.tile!.x, "one row");
    assert.match(b.caption, new RegExp(`^before #${b.index} t=`));
    assert.match(a.caption, new RegExp(`^after #${a.index} t=.*before-after\\.ts:\\d+$`));
    assert.ok(Math.abs(p.timeShift!) < 1e-9);
    assert.equal(p.sameCamera, true);
    for (const s of [b, a]) assert.equal(redIn(made.sheets[p.sheet!], s.tile) > 0, s.problems.length > 0, s.caption);
  }
  assert.deepEqual(made.pairs.map((p) => p.samePicture), [true, false, false, false]);

  const clean = await renderStoryboardComparison({ scene: Draft, report: before }, { scene: Fixed, report: after }, { ...opts, marks: false });
  for (const s of clean.sheets) assert.equal(redIn(s, { x: 0, y: 0, width: s.width, height: s.height }), 0);
  assert.deepEqual(clean.problems, made.problems);
  // A clean tile is the frame a plain storyboard shows.
  const plain = await renderStoryboard(Draft, before, { ...opts, marks: false });
  const [t, u] = [clean.pairs[2].before!.tile!, plain.frames[2].tile!];
  for (let y = 0; y < 270; y += 5) for (let x = 0; x < 480; x += 5) assert.deepEqual(pixel(clean.sheets[0], t.x + x, t.y + y), pixel(plain.sheets[0], u.x + x, u.y + y));
});

test("renderStoryboardComparison: times, camera views, missing moments and equal pairs", async () => {
  const make = (o: { zoom?: number; wait?: number; more?: boolean }) => async (s: any) => {
    s.camera ??= new Camera();
    if (o.zoom) s.camera.zoom = o.zoom;
    s.add(new Rectangle({ width: 2, height: 2, fillColor: "#0000ff", fillOpacity: 1 }));
    await s.wait(o.wait ?? 0.2);
    await s.wait(0.2);
    if (o.more) { s.add(new Line([-3, 2, 0], [3, 2, 0])); await s.wait(0.2); }
  };
  const compare = async (b: any, a: any, options = {}) => renderStoryboardComparison(
    { scene: b, report: await inspectMotion(b, SEGMENTS) }, { scene: a, report: await inspectMotion(a, SEGMENTS) },
    { verbose: false, sheet: { raw: true, tileWidth: 160, tileHeight: 90, background: "#204060" }, ...options },
  );
  const longer = await compare(make({}), make({ wait: 0.5, more: true }));
  assert.deepEqual(longer.pairs.map((p) => p.dropped ?? "shown"), ["shown", "identical", "shown"]);
  assert.ok(Math.abs(longer.pairs[0].timeShift! - 0.3) < 1e-6);
  const last = longer.pairs[2];
  assert.deepEqual([last.before, last.samePicture, last.sameCamera, last.timeShift], [null, null, null, null]);
  const tile = longer.sheets[0].tiles[2];
  assert.deepEqual(pixel(longer.sheets[0], tile.x + 80, tile.y + 45), [0x20, 0x40, 0x60, 255], "an empty tile");
  assert.equal(longer.pairs[2].after!.tile!.frame, 3, "and the other side keeps its place");

  const zoomed = await compare(make({}), make({ zoom: 2 }), { dropIdentical: false });
  assert.deepEqual(zoomed.pairs.map((p) => [p.sameCamera, p.samePicture]), [[false, false], [false, false]]);
  assert.ok(Math.abs(zoomed.pairs[0].after!.camera!.height - 2 * zoomed.pairs[0].before!.camera!.height) < 1e-6);

  await assert.rejects(compare(make({}), make({}), { sheet: { columns: 3 } }), /columns must be even/);
  const none = await compare(make({}), make({}), { window: { from: 9 } });
  assert.deepEqual([none.sheets.length, none.pairs.length], [0, 0]);
});

test("a scene without play() or wait() has one frame, alone and in a comparison", async () => {
  const still = async (s: any) => { s.add(new Rectangle({ width: 2, height: 2, fillColor: "#0000ff", fillOpacity: 1 })); };
  const moving = async (s: any) => { await s.wait(0.2); await s.wait(0.2); };
  const [a, b] = [await inspectMotion(still, SEGMENTS), await inspectMotion(moving, SEGMENTS)];
  const opts = { verbose: false, sheet: { raw: true, tileWidth: 160, tileHeight: 90 } };
  const board = await renderStoryboard(still, a, opts);
  assert.equal(board.frames.length, 1);
  const tile = board.frames[0].tile!;
  assert.deepEqual(pixel(board.sheets[0], tile.x + 80, tile.y + 45), [0, 0, 255, 255]);
  for (const [x, y] of [[{ scene: still, report: a }, { scene: moving, report: b }], [{ scene: moving, report: b }, { scene: still, report: a }]]) {
    const made = await renderStoryboardComparison(x, y, opts);
    assert.ok(made.pairs.some((p) => (x.scene === still ? p.before : p.after)?.tile));
    assert.ok(made.pairs.some((p) => (x.scene === still ? p.after : p.before)?.tile));
  }
});

test("contactSheets: a long `before #3 t=` caption loses the start of its path, not the time", async () => {
  // The default caption font: what the generic "sans-serif" measures depends on the machine and the tests before.
  const texts: string[] = [];
  const canvasModule = await import("@napi-rs/canvas");
  const spying = { ...canvasModule, createCanvas: (w: number, h: number) => {
    const c = canvasModule.createCanvas(w, h), get = c.getContext.bind(c);
    (c as any).getContext = (k: any) => { const ctx: any = get(k), fill = ctx.fillText.bind(ctx); ctx.fillText = (t: string, ...r: any[]) => { texts.push(t); fill(t, ...r); }; return ctx; };
    return c;
  } };
  const tail = "scenes/a/very/long/path/that/does/not/fit/intro.ts:42";
  for (const head of ["before #3 t=1.50 ", "#3 t=1.50 "]) {
    texts.length = 0;
    await contactSheets([{ data: new Uint8ClampedArray(4), width: 1, height: 1, caption: head + tail }], { tileWidth: 480, tileHeight: 40, canvasModule: spying });
    assert.ok(texts[0].startsWith(head + "...") && texts[0].endsWith("intro.ts:42"), texts[0]);
  }
});

// ---- the CLI -----------------------------------------------------------------------------------------------------------

test("CLI: --before-scene writes pairs; the report and exit code are those of the scene alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-before-after-"));
  try {
    const file = fx("before-after.ts");
    const plain = run(file, "Fixed", "--json");
    const r = run(file, "Fixed", "--json", "--storyboard", join(dir, "a"), "--before-scene", "Draft");
    assert.equal(r.stdout, plain.stdout);
    assert.equal(r.status, plain.status, r.stderr);
    assert.deepEqual(readdirSync(join(dir, "a")), ["before-after-01.png", "before-after-02.png"]);
    assert.match(r.stderr, /Wrote 2 before\/after sheets \(4 pairs\)/);
    const problems = JSON.parse(r.stdout).problems;
    assert.ok(r.stderr.includes(`  1  unresolved cut ${problems[0].key}  on #2, #3`), r.stderr);
    assert.ok(r.stderr.includes(`  2  new small-text ${problems[1].key}  on #3`), r.stderr);
    assert.match(r.stderr, / {2}3 {2}resolved crossing crossing:\S+ {2}on #1, #2\n {2}4 {2}resolved covered /);

    // Another file, whose scene has another name and fewer calls.
    const other = run(file, "Fixed", "--storyboard", join(dir, "b"), "--before", fx("problems.ts"), "--before-scene", "Problems", "-t", "0.1,end");
    assert.match(other.stderr, /Wrote 1 before\/after sheet \(2 pairs\)/);
    assert.match(other.stderr, /#3 {2}is 0\.10 s earlier than before/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --no-marks draws the pictures without boxes, and lists the problems as before", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-before-after-"));
  try {
    const marked = run(fx("problems.ts"), "Problems", "--storyboard", join(dir, "m"));
    const clean = run(fx("problems.ts"), "Problems", "--storyboard", join(dir, "c"), "--no-marks");
    assert.deepEqual([clean.status, clean.stdout], [marked.status, marked.stdout]);
    assert.equal(clean.stderr.replaceAll(join(dir, "c"), ""), marked.stderr.replaceAll(join(dir, "m"), ""));
    const png = (d: string) => readFileSync(join(dir, d, "storyboard-01.png"));
    assert.ok(!png("m").equals(png("c")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: the new flags need --storyboard, and a scene that is not there is named", () => {
  const dir = mkdtempSync(join(tmpdir(), "ecmanim-before-after-"));
  try {
    const out = join(dir, "x"), file = fx("before-after.ts");
    for (const args of [["--no-marks"], ["--before", file], ["--before-scene", "Draft"]]) {
      const r = run(file, "Fixed", ...args);
      assert.deepEqual([r.status, r.stdout], [2, ""]);
      assert.match(r.stderr, /needs --storyboard <dir>/);
    }
    const missing = run(file, "Fixed", "--storyboard", out, "--before", join(dir, "none.ts"));
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /Scene file not found: .*none\.ts/);
    const unnamed = run(file, "Fixed", "--storyboard", out, "--before-scene", "Nope");
    assert.equal(unnamed.status, 2);
    assert.match(unnamed.stderr, /No scene named Nope .*Draft, Fixed/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
