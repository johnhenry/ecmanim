// Measured placement, reflow and motion checks (epic #200). No renderer and no
// layout solver needed: placement uses the built-in ordered-stacking solver,
// and any function over the structural Rect contract can replace it.
// Run: node examples/measure-placement.ts

import { Text, Scene, loadVectorFont } from "../src/node.ts";
import {
  planPlacement, applyPlacement, stackingSolver, reflowText, buildReflowedText, inspectMotion, inspectFrame,
} from "../src/measure/index.ts";

await loadVectorFont();

// 1. measure -> propose -> validate (nothing touched) -> apply atomically
const labels = [
  new Text("Alpha", { fontSize: 0.5 }),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
  new Text("Gamma", { fontSize: 0.5 }).shift([0.2, -0.1, 0]),
];
const plan = planPlacement(labels, { solver: stackingSolver({ gap: 0.2 }) });
console.log("plan ok:", plan.ok, "accepted:", plan.accepted.length, "diagnostics:", plan.diagnostics.length);
console.log("applied:", applyPlacement(plan).ok, "overlaps left:", inspectFrame(labels).problems.length);

// 2. reflow a title that is too wide: wrap, then shrink, with the loss reported
const title = reflowText(
  { text: "A title that is far too wide to fit on a single line of the frame", config: { fontSize: 0.7 } },
  { maxWidth: 6, maxHeight: 3, minFontSize: 0.35 },
  [{ kind: "wrap" }, { kind: "shrink" }, { kind: "ellipsize" }],
);
console.log("reflow:", title.outcome, title.selected?.kind, "font", title.config.fontSize, "lost", title.loss.removedChars, "chars");
void buildReflowedText(title);

// 3. check motion between keyframes: a collision that exists only mid-transition
const a = new Text("Static", { fontSize: 0.6 }).shift([0, 1, 0]);
const b = new Text("Mover", { fontSize: 0.6 }).shift([-5, 1, 0]);
const report = await inspectMotion(null, {
  sceneFactory: () => {
    const s = new Scene({ fps: 30 });
    s.construct = async function () {
      this.add(a, b);
      await this.play(b.animate.shift([10, 0, 0]), { runTime: 2 });
    };
    return s;
  },
});
for (const p of report.problems) {
  console.log(p.check, "first", p.first.time.toFixed(2), "worst", p.worst.time.toFixed(2), "last", p.last.time.toFixed(2), "transient", p.transient);
}
console.log(report.proof.note);
