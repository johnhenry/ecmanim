// Measure three clustered labels, inspect the frame, then check a proposed
// correction without touching the scene. No renderer or solver needed.
// Run: node examples/measure-labels.ts

import { Text, loadVectorFont } from "../src/node.ts";
import { inspectFrame, snapshotFrame, runChecks, reinspect, measureText, mobjectId } from "../src/measure/index.ts";

await loadVectorFont();
const labels = [
  new Text("Alpha", { fontSize: 0.5 }),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
  new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]),
];

console.log("metrics:", measureText(labels[0]).lines[0]);
console.log("overlaps:", inspectFrame(labels).problems.filter((p) => p.check === "text-overlap").length);

const snap = snapshotFrame(labels);
const after = reinspect(snap, [
  { id: mobjectId(labels[1]), dy: 1 },
  { id: mobjectId(labels[2]), dy: -1 },
]);
console.log("overlaps after proposed correction:", after.problems.filter((p) => p.check === "text-overlap").length);
console.log("report is JSON:", JSON.stringify(runChecks(snap)).length, "bytes");
