// Prints the recorded results as markdown tables (the ones in docs/measurement.md and the PR description), so the
// documents are generated from docs/fixtures/measure-compare/results.json instead of copied by hand.
//   node examples/measure-compare/table.ts [fake|constrain] [--aspects]
import { readFileSync } from "node:fs";
import { RESULTS_PATH } from "./publish.ts";

const results = JSON.parse(readFileSync(RESULTS_PATH, "utf8"));
const solver = process.argv.find((a) => a === "fake" || a === "constrain") ?? "constrain";
const f = (n: number, d = 2) => n.toFixed(d);

const row = (name: string, strategy: string, m: any, ms: number | null): string => {
  const o = m.overall, e = m.edit;
  return `| ${name} | ${strategy} | ${o.overlapFrames}/${o.frames} | ${e.overlapFrames}/${e.frames} | ${o.clippedFrames} | ${f(o.minFontPx, 1)} | ${f(o.meanLabelDisplacement)} | ${f(o.meanTotalDisplacement)} | ${f(o.meanExtraMotion)} | ${f(o.maxExtraStep)} | ${o.leaderCrossingFrames} | ${m.solve.failures}/${m.solve.calls} |${ms === null ? "" : ` ${f(ms)} |`}`;
};

const head = "| scenario | strategy | overlap | in edit | clipped | px | label displ. | total displ. | jitter | max step | leader | fail | ms/solve |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|";

if (process.argv.includes("--aspects")) {
  console.log(head.replace("| scenario |", "| frame / scenario |").replace(" ms/solve |", "").replace("|---|---|---|---|---|---|---|---|---|---|---|---|---|", "|---|---|---|---|---|---|---|---|---|---|---|---|"));
  for (const aspect of ["portrait", "square"]) for (const [id, strategies] of Object.entries<any>(results.aspects[solver][aspect])) {
    let first = true;
    for (const [s, m] of Object.entries<any>(strategies)) { console.log(row(first ? `${aspect} ${id}` : "", s, m, null)); first = false; }
  }
} else {
  console.log(head);
  for (const [id, strategies] of Object.entries<any>(results[solver])) {
    let first = true;
    for (const [s, r] of Object.entries<any>(strategies)) { console.log(row(first ? id : "", s, r.metrics, r.timing.msPerSolve)); first = false; }
  }
}
