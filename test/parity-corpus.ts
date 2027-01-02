// The parity-golden corpus (#178): records beside the goldens of
// golden-parity-demos.ts. See test/golden/parity/README.md.
//
//   npm run corpus -- status                 what is stale, unreviewed or not rendered (no render)
//   npm run corpus -- record [filter...]     write case.json from the committed files (no render)
//   npm run corpus -- diff   [filter...]     compare already-rendered videos with the goldens
//   npm run corpus -- render [filter...]     render the demos; rewrite a golden only beyond the tolerance
//   npm run corpus -- review <suite/demo> --verdict accepted --note "..."
//
// A filter is a suite ("d3-parity") or a demo ("d3-parity/11-treemap").
// `status` and `diff` exit 1 when something needs attention.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { GOLDEN_PARITY_DEMOS } from "./golden-parity-demos.ts";
import { extractFrameRGBA, probeDurationSeconds } from "./_parity_snapshot_util.ts";
import {
  CORPUS, SEEK_RATIO, VERDICTS, acceptCapture, acceptTimeline, buildTimeline, caseProblems, checkCapture, readCase, recordCase, reviewState, timelineProblems, writeReview,
} from "./_parity_corpus.ts";

const ALL = GOLDEN_PARITY_DEMOS.map(({ suite, demo }) => `${suite}/${demo}`);
const USAGE = "usage: npm run corpus -- status | record [filter...] | diff [filter...] | render [filter...] | " +
  `review <suite/demo> --verdict <${VERDICTS.join("|")}> --note "..."`;

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function select(filters: string[]): string[] {
  for (const f of filters) {
    if (!ALL.some((n) => n === f || n.startsWith(`${f}/`))) fail(`"${f}" matches no demo in test/golden-parity-demos.ts`);
  }
  return filters.length ? ALL.filter((n) => filters.some((f) => n === f || n.startsWith(`${f}/`))) : ALL;
}

function videoPath(name: string): string {
  const [suite, demo] = name.split("/");
  return join(CORPUS.root, "examples", suite, "out", `${demo}.mp4`);
}

const timelineOf = (video: string) => buildTimeline(probeDurationSeconds(video), (at) => extractFrameRGBA(video, at));

const percent = (ratio: number): string => `${(ratio * 100).toFixed(2)}%`;

function status(names: string[]): number {
  let stale = 0, unreviewed = 0, outdated = 0;
  for (const name of names) {
    const problems = caseProblems(name);
    const review = existsSync(join(CORPUS.goldens, `${name}.png`)) ? reviewState(name) : "unreviewed";
    if (problems.length) stale++;
    if (review === "unreviewed") unreviewed++;
    if (review === "outdated") outdated++;
    console.log(`${problems.length ? "STALE" : "ok   "}  ${name}  [${review}${existsSync(videoPath(name)) ? ", rendered" : ""}]${problems.length ? `  ${problems.join("; ")}` : ""}`);
  }
  console.log(`\n${names.length} demos: ${stale} stale, ${unreviewed} unreviewed, ${outdated} with an outdated review`);
  return stale || outdated ? 1 : 0;
}

async function record(names: string[]): Promise<number> {
  for (const name of names) console.log(`${(await recordCase(name)) ? "written  " : "unchanged"}  ${name}`);
  return 0;
}

async function diff(names: string[]): Promise<number> {
  let bad = 0, compared = 0;
  for (const name of names) {
    if (!existsSync(videoPath(name))) { console.log(`not rendered  ${name}`); continue; }
    compared++;
    const d = await checkCapture(name, await extractFrameRGBA(videoPath(name), SEEK_RATIO));
    const timeline = readCase(name)?.timeline, other = timeline ? timelineProblems(timeline, await timelineOf(videoPath(name))) : [];
    if (!d?.ok || other.length) bad++;
    console.log(!d ? `no golden     ${name}` : `${d.ok ? "within" : "BEYOND"} tolerance  ${name}  ${percent(d.diffRatio)} of pixels, mean |d| ${d.meanAbs.toFixed(2)}`);
    for (const problem of other) console.log(`BEYOND tolerance  ${name}  ${problem}`);
  }
  console.log(`\n${compared} of ${names.length} compared, ${bad} beyond the tolerance`);
  return bad ? 1 : 0;
}

async function render(names: string[]): Promise<number> {
  let failed = 0;
  for (const name of names) {
    // The same command and quality as CI's demo-smoke job, which the goldens are checked against.
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", `examples/${name}.ts`], {
      cwd: CORPUS.root, env: { ...process.env, ECMANIM_DEMO_QUALITY: "low" }, encoding: "utf8",
    });
    if (r.status !== 0 || !existsSync(videoPath(name))) {
      failed++;
      console.log(`FAILED     ${name}\n${(r.stderr || r.stdout || "").trim()}`);
      continue;
    }
    const result = await acceptCapture(name, await extractFrameRGBA(videoPath(name), SEEK_RATIO));
    const timeline = await acceptTimeline(name, await timelineOf(videoPath(name)));
    console.log(`${result.golden.padEnd(9)}  ${name}${result.diff ? `  ${percent(result.diff.diffRatio)} of pixels` : ""}${result.caseChanged || timeline ? "  (case.json updated)" : ""}`);
  }
  return failed ? 1 : 0;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { verdict: { type: "string" }, note: { type: "string" } },
});
const [command, ...rest] = positionals;

switch (command) {
  case "status": process.exitCode = status(select(rest)); break;
  case "record": process.exitCode = await record(select(rest)); break;
  case "diff": process.exitCode = await diff(select(rest)); break;
  case "render": process.exitCode = await render(select(rest)); break;
  case "review": {
    if (rest.length !== 1 || !ALL.includes(rest[0]) || !values.verdict || !values.note) fail(USAGE);
    try {
      const r = writeReview(rest[0], { verdict: values.verdict, note: values.note, date: new Date().toISOString().slice(0, 10) });
      console.log(`${rest[0]}: ${r.verdict}`);
    } catch (err: any) {
      fail(err.message);
    }
    break;
  }
  default: fail(USAGE);
}
