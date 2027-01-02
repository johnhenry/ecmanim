// The records beside the parity goldens (#178): every golden has an up-to-date
// case.json, and a review.json or a place on the shrink-only unreviewed list.
// Works from committed files; nothing is rendered here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GOLDEN_PARITY_DEMOS } from "./golden-parity-demos.ts";
import { encodePNG, loadNapiCanvas } from "./_snapshot_util.ts";
import {
  CORPUS, TIMELINE_AT, VERDICTS, acceptCapture, acceptTimeline, buildCase, buildTimeline, timelineProblems, casePath, caseProblems, goldenPath, readCase, readReview,
  readUnreviewed, recordCase, reviewState, unreviewedPath, writeReview, type CorpusPaths,
} from "./_parity_corpus.ts";

const NAMES = GOLDEN_PARITY_DEMOS.map(({ suite, demo }) => `${suite}/${demo}`);
const SKIP = (await loadNapiCanvas()) ? false : "@napi-rs/canvas not available";

// The unreviewed list may only shrink. Lower this when a review is added; a
// new demo comes with a review instead of a longer list.
const MAX_UNREVIEWED = 36;

test("every parity golden has a case.json that matches the committed demo source and golden", () => {
  const stale = NAMES.map((n) => [n, caseProblems(n)] as const).filter(([, p]) => p.length);
  assert.deepEqual(stale, [],
    "re-render the demo (npm run corpus -- render <suite/demo>), or, if the change cannot affect the picture, run npm run corpus -- record <suite/demo>");
});

test("case.json holds exactly what the generator writes", { skip: SKIP }, async () => {
  for (const name of NAMES) assert.deepEqual(readCase(name), await buildCase(name), name);
});

test("every case.json has the timeline of its video", () => {
  for (const name of NAMES) {
    const timeline = readCase(name)?.timeline;
    assert.ok(timeline && timeline.seconds > 0, `${name}: npm run corpus -- render ${name}`);
    assert.deepEqual(timeline.frames.map((f) => f.at), TIMELINE_AT, name);
    for (const f of timeline.frames) assert.match(f.perceptualHash, /^[0-9a-f]{64}$/, name);
  }
});

test("an optional ce record has the documented shape", () => {
  for (const name of NAMES) {
    const ce = readCase(name)?.ce;
    if (!ce) continue;
    assert.ok(["ok", "crashes", "misbehaves"].includes(ce.result), name);
    for (const key of ["version", "note", "date"] as const) assert.ok(ce[key], `${name}: ce.${key}`);
  }
});

test("every golden is reviewed or on the unreviewed list, and the list only shrinks", () => {
  const unreviewed = readUnreviewed();
  assert.ok(unreviewed.length <= MAX_UNREVIEWED, `${unreviewed.length} unreviewed, at most ${MAX_UNREVIEWED}: review the new golden instead of listing it`);
  assert.equal(new Set(unreviewed).size, unreviewed.length, "no duplicates");
  for (const name of unreviewed) assert.ok(NAMES.includes(name), `${name} is not a parity demo`);
  for (const name of NAMES) {
    const listed = unreviewed.includes(name);
    const state = reviewState(name);
    if (listed) assert.equal(state, "unreviewed", `${name} has a review: take it off the list`);
    else {
      assert.equal(state, "reviewed", `${name}: ${state === "outdated" ? "the golden changed after its review" : "no review.json"} (npm run corpus -- review ${name} ...)`);
      const review = readReview(name)!;
      assert.ok(VERDICTS.includes(review.verdict), name);
      assert.ok(review.note, name);
      assert.match(review.date, /^\d{4}-\d{2}-\d{2}$/);
    }
  }
});

// --- the operations, on a throwaway corpus -----------------------------------

const W = 64, H = 36;
function frame(paint: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const v = paint(i % W, Math.floor(i / W));
    data.set([v, v, v, 255], i * 4);
  }
  return { data, width: W, height: H };
}
const halves = frame((x) => (x < W / 2 ? 0 : 200));

async function withCorpus(run: (at: CorpusPaths, name: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "ecmanim-corpus-"));
  const at = { root, goldens: join(root, "goldens") };
  try {
    mkdirSync(join(root, "examples", "s-parity"), { recursive: true });
    mkdirSync(join(at.goldens, "s-parity"), { recursive: true });
    writeFileSync(join(root, "examples", "s-parity", "01-a.ts"), "// a demo\n");
    writeFileSync(goldenPath("s-parity/01-a", at), await encodePNG(halves));
    writeFileSync(unreviewedPath(at), JSON.stringify(["s-parity/01-a"]));
    await run(at, "s-parity/01-a");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("record: writes case.json once, keeps a ce entry, and staleness follows the source and the golden", { skip: SKIP }, () => withCorpus(async (at, name) => {
  assert.deepEqual(caseProblems(name, at), ["no case.json"]);
  assert.equal(await recordCase(name, at), true);
  assert.equal(await recordCase(name, at), false, "a second run changes nothing");
  assert.deepEqual(caseProblems(name, at), []);

  const ce = { version: "0.19.0", result: "crashes" as const, note: "n", date: "2026-12-23" };
  writeFileSync(casePath(name, at), JSON.stringify({ ...readCase(name, at), ce }));
  writeFileSync(join(at.root, "examples", `${name}.ts`), "// a changed demo\n");
  assert.deepEqual(caseProblems(name, at), ["demo source changed since the golden was recorded"]);
  assert.equal(await recordCase(name, at), true);
  assert.deepEqual(readCase(name, at)!.ce, ce);
  assert.deepEqual(caseProblems(name, at), []);

  writeFileSync(goldenPath(name, at), await encodePNG(frame(() => 90)));
  assert.deepEqual(caseProblems(name, at), ["golden changed since it was recorded"]);
}));

test("timeline: a longer video or another picture beside the golden is a problem, a small difference is not", { skip: SKIP }, () => withCorpus(async (at, name) => {
  const rows = frame((_x, y) => (y < H / 2 ? 0 : 200)), make = (seconds: number, late = halves) => buildTimeline(seconds, async (part) => (part > 0.5 ? late : halves));
  await recordCase(name, at);
  const first = await make(4);
  assert.equal(await acceptTimeline(name, first, at), true);
  assert.deepEqual(readCase(name, at)!.timeline, first);
  assert.equal(await recordCase(name, at), false, "record keeps it");
  assert.equal(await acceptTimeline(name, await make(4.02, frame((x) => (x < W / 2 ? 9 : 191))), at), false, "within the tolerance");

  assert.deepEqual(timelineProblems(first, await make(4.5)), ["it takes 4.5 s instead of 4 s"]);
  assert.deepEqual(timelineProblems(first, await make(4, rows)), [70, 90].map((p) => `the frame at ${p}% differs in 128 of 256 bits, at most 16`));
  assert.equal(await acceptTimeline(name, await make(4, rows), at), true);
  assert.notDeepEqual(readCase(name, at)!.timeline, first);
  assert.deepEqual(caseProblems(name, at), []);
}));

test("render: a frame within the tolerance leaves the golden's bytes alone; one beyond it rewrites it", { skip: SKIP }, () => withCorpus(async (at, name) => {
  await recordCase(name, at);
  const bytes = () => readFileSync(goldenPath(name, at));
  const before = bytes(), mtime = statSync(casePath(name, at)).mtimeMs;

  const same = await acceptCapture(name, frame((x) => (x < W / 2 ? 9 : 191)), at);
  assert.equal(same.golden, "kept");
  assert.equal(same.caseChanged, false);
  assert.deepEqual(bytes(), before);
  assert.equal(statSync(casePath(name, at)).mtimeMs, mtime);

  const other = await acceptCapture(name, frame((_x, y) => (y < H / 2 ? 0 : 200)), at);
  assert.equal(other.golden, "rewritten");
  assert.equal(other.caseChanged, true);
  assert.notDeepEqual(bytes(), before);
  assert.deepEqual(caseProblems(name, at), []);

  rmSync(goldenPath(name, at));
  assert.equal((await acceptCapture(name, halves, at)).golden, "created");
}));

test("review: written against the current golden, leaves the unreviewed list, outdated once the golden changes", { skip: SKIP }, () => withCorpus(async (at, name) => {
  assert.equal(reviewState(name, at), "unreviewed");
  assert.throws(() => writeReview(name, { verdict: "fine", note: "n", date: "2026-12-23" }, at), /unknown verdict/);
  assert.throws(() => writeReview(name, { verdict: "accepted", note: " ", date: "2026-12-23" }, at), /needs a note/);
  assert.deepEqual(readUnreviewed(at), [name], "a refused review changes nothing");
  writeReview(name, { verdict: "accepted", note: "looks right", date: "2026-12-23" }, at);
  assert.equal(reviewState(name, at), "reviewed");
  assert.deepEqual(readUnreviewed(at), []);
  await acceptCapture(name, frame(() => 90), at);
  assert.equal(reviewState(name, at), "outdated");
}));

test("no record is left behind for a demo that is not in the list", () => {
  for (const suite of readdirSync(CORPUS.goldens, { withFileTypes: true })) {
    if (!suite.isDirectory()) continue;
    for (const file of readdirSync(join(CORPUS.goldens, suite.name))) {
      const m = /^(.*)\.(case|review)\.json$/.exec(file);
      if (m) assert.ok(NAMES.includes(`${suite.name}/${m[1]}`), `${suite.name}/${file}`);
    }
  }
});
