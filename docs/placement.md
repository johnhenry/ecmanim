---
title: Placement, text reflow and motion checks
description: Plan and apply label placement with a solver, fit text to a budget, and check motion between keyframes using @johnhenry/ecmanim/measure.
---

# Placement, text reflow and motion checks

Part of epic [#200](https://github.com/johnhenry/ecmanim/issues/200). These APIs
change the scene (or propose changes to it), unlike the read-only measurement
on [Measurement](measurement.md). All of them are on `@johnhenry/ecmanim/measure`
only. Failures use the shared failure shape described in
[Geometry contract](measurement.md#geometry-contract); the shared rules are on
[the shared contract page](https://github.com/johnhenry/constrain/blob/main/docs/shared-contract.md).

Task path: to stop labels overlapping, start with
[Placement and the scene hook](#placement-and-the-scene-hook) (`planPlacement`,
`attachPlacementHook`); to make text fit a width, use [Text reflow](#text-reflow);
to check an animation between keyframes, use [Motion checks](#motion-checks) or
`ecmanim inspect --every-frame` ([CLI](measurement.md#ecmanim-inspect)). Recorded
comparisons of placement strategies are on
[Native versus constrained placement](measurement-comparison.md).

A complete program (it runs as written; the test suite executes it):

<!-- runnable -->
```ts
import { Text } from "@johnhenry/ecmanim/node";
import { planPlacement, applyPlacement, stackingSolver, reflowText, inspectFrame } from "@johnhenry/ecmanim/measure";

// Placement: measure, propose, validate (nothing touched), then apply atomically.
const labels = [
  new Text("Alpha", { fontSize: 0.5 }),
  new Text("Beta", { fontSize: 0.5 }).shift([0.1, 0.1, 0]),
];
const plan = planPlacement(labels, { solver: stackingSolver({ gap: 0.2 }) });
console.log(plan.ok, applyPlacement(plan).ok);               // true true
console.log(inspectFrame(labels).problems.length);           // 0

// Reflow: wrap, then shrink, with the loss reported.
const title = reflowText(
  { text: "A title that is far too wide to fit on a single line of the frame", config: { fontSize: 0.7 } },
  { maxWidth: 6, maxHeight: 3, minFontSize: 0.35 },
  [{ kind: "wrap" }, { kind: "shrink" }],
);
console.log(title.outcome, title.ok);                        // adjusted true
```

## Placement and the scene hook

`planPlacement(targets, { solver, fixed, camera, keepInFrame, safeArea, allowOverlap })`
measures the targets (camera space, Y-up, through a synced detached camera),
asks a solver for geometry, validates it, and returns **accepted geometry and
diagnostics without touching the scene**. `applyPlacement(plan)` then moves every
target or none.

* **Solver contract.** `PlacementSolver = (problem) => { ok: true, placements: [{ id, rect }] } | { ok: false, reason, detail? }`,
  a plain synchronous function over the structural `Rect` (min corner, camera
  space, Y-up); a failure may also carry a `category` and a structured `detail`
  (kept as the object it sent). A solver can set `fingerprint` (a string or a
  function) so the partial-movie cache knows its options; without one its source
  text is used. The built-in `stackingSolver({ axis, gap, align, order })` (fingerprinted by those options) stacks
  the movable items in order, centered on their current union, and is the default.
  A Constrain-style solver (top-left, Y-down) is wrapped by converting with
  `toTopLeftYDown` / `fromTopLeftYDown`; nothing here imports it.
* **Unmeasurable items drop out.** A target or obstacle that cannot be measured
  in this evaluation (a `FadeOut` on its last frame, a hidden obstacle, behind the
  camera) is left out of the problem with an `unmeasurable` **note**; it never
  rejects the others.
* **Validation (all errors reject the whole plan).**
  `nested-targets` (a target inside another target's or obstacle's family would be written
  twice), `solver-failed`, `solver-threw`, `malformed-proposal` (also a solver that
  returns nothing), `proposal-uncloneable`, `unknown-id`,
  `duplicate-id`, `fixed-item-moved`, `size-changed` (placement moves, never
  resizes), `non-finite`, `outside-frame`, `outside-safe-area`, `overlap`.
  Intentional overlaps (`allowOverlap`) are kept as `note` diagnostics.
* **Failure.** A rejected plan is `ok: false` with the `reason`, `category`,
  `detail` and `message` of its first error; every diagnostic also carries its
  `category`.
* **Ink or footprint.** Placement and collision use the projected **footprint**
  (paint, stroke and effect padding: `measureBounds(...).projected.envelope`),
  because that is what collides on screen. Text reflow fits the **ink** (painted
  glyph outlines), because a readability budget is about glyphs. They differ by
  the stroke and padding.
* **Result.** `accepted` (id, `from`, `to`, `delta`), `layout`, `before` / `after`
  inspection reports (`after` is `reinspect` of the proposal), `stamp`, and
  deeply frozen data. Same scene state and options give the same plan.
* **Apply.** Refuses a rejected plan (`plan-rejected`) and a stale one
  (`stale-measurement`: **any** measured object, a target or an obstacle, moved
  since it was measured, and the ids are listed). It computes every world-space
  move first (`unprojectable` if one has none) and rolls back the full geometry
  state of the whole family (points and, for 3D meshes, the transform) if any
  move throws (`apply-failed`). Failures carry `category` and `message`.
  `planPlacement` measures each item once; `applyPlacement` measures again only
  to check staleness (the hook skips that second pass: it applies a plan it just
  made).

### Evaluation order

A frame is produced in this order:

1. animation `interpolate` (play segments),
2. regular object updaters (`update(dt)`), so updated text is what gets measured,
3. camera effects (evaluated for **skipped** frames too, so range renders, node
   parallel renders and partial-movie cache replays match sequential ones),
4. media layers and function tracks,
5. **the placement hook** (and any other observer with a negative `priority`),
6. `after-placement` updaters,
7. every other observer and recorder (priority 0 and up), then drawing.

After a `play()` segment finishes, its animations assign their final state; the
hook then **settles** once (`SceneObserver.settled`), so the state a scene is left
in between `play()` calls, and a final sample taken there, is the placed state.
The settle result has the next frame's index and the scene clock's time.

`attachPlacementHook(scene, { targets, solver, ... })` registers a scene observer
with a negative `priority` (optional on `SceneObserver`; default 0, ties keep
attach order) and `editsGeometry: true`. This is the only documented way for an
observer to write geometry; every other observer stays read-only. Each
evaluation writes each target once and never recurses: a re-entrant call
returns the last result.

* **After-placement updaters.** `mobject.addUpdater(fn, { stage: "after-placement" })`
  runs `fn` at step 6 (after the hook, before recorders and drawing), with the
  frame's `dt` (0 when settling). Use it for anything that must read placed
  geometry with no one-frame lag, such as a leader line to a placed label (also
  an `alwaysRedraw`-style updater). The default stage is unchanged. Scenes that
  never use the stage pay nothing.
* `targets` may be a function, re-evaluated each frame, so attach, detach,
  replace, remove and reparent are just changes to the list; targets that left
  the scene are dropped from that frame's problem with a `target-not-in-scene`
  note.
* `pause()` / `resume()` stop and start evaluation; `freeze()` stops solving but
  holds the last accepted position every frame; `unfreeze()`; `detach()` removes the
  observer and is idempotent; `evaluate()` runs once now.
* **Failure and retention.** A rejected plan or a failed apply restores the last
  valid geometry (outcome `retained`) and reports `affected` IDs in the result and
  `onResult`; with nothing valid yet the objects are left as the animation made
  them (`unplaced`). A failed result has `reason`, `category` and, when it has
  them, `detail` and `message`. The retained position is kept in **world** space,
  so labels keep their world anchors while the camera pans; objects that were
  removed, replaced or reparented are skipped. If the restore itself fails the
  result carries a `restore-failed` diagnostic (category `failed`).
* **The hook never aborts a render.** A throwing solver, `targets()` or `onResult`
  is reported as `ok: false` with category `failed` (`solver-threw`,
  `hook-threw`, `on-result-threw`); the frame is drawn as it is.
* **Cache key.** The partial-movie segment hash includes the hook's fingerprint
  (solver identity and options, safe area, overlap settings, state), through the
  new optional `SceneObserver.fingerprint()`. Changing `stackingSolver({ gap })`
  invalidates cached segments; a custom solver should set `fingerprint`.
* The hook writes absolute geometry each frame, so animations that assign state
  every frame are unaffected and sequential, seeked and segmented runs agree;
  an updater that integrates motion incrementally sees the placed position as
  its input. A scene with a geometry-editing observer never reuses the previous
  hold frame (`wait()`'s repeat shortcut is off).

## Text reflow

`reflowText(source, budget, strategies, { maxIterations })` fits authored text
into `{ maxWidth, maxHeight?, minFontSize? }` by trying an **author-ordered**
list, cumulatively, remeasuring (`measureText` of a candidate `Text`) after each
attempt: `wrap` (greedy `Text` wrap), `line-spacing` (down to a floor), `tracking`
(always `unsupported`: `Text` has none), `grow` (reports the container size
needed), `shrink` (never below the floor), `ellipsize` (word or grapheme
boundary), `hide` (only `optional` sources), `reject` (terminal). Nothing runs
unless listed. It is pure: the source is never mutated and calling it again with
more room returns the authored text. The result gives `outcome`
(`authored | adjusted | hidden | rejected`), the `selected` strategy, every step
with its measurement and `progress`, the effective `config`, `loss` (truncated
chars and text, `shrunkFrom`, `hidden`), the iteration count and why it stopped
(`fit | exhausted | iteration-limit | cycle | no-progress`). A repeated
configuration is reported as a `cycle`, an attempt that changes nothing as
`progress: false`. `buildReflowedText(result)` builds the `Text`. Fit is judged
on **ink** extents (see [Ink or footprint](#placement-and-the-scene-hook)), so a width fit that overflows
vertically is rejected and the next strategy runs. Measurements carry `provisional`.

* **Result union.** `ok: true` is `authored`, `adjusted` or `hidden`; `ok: false`
  is `rejected` with `reason` (`no-strategy-fit`, `rejected`, `iteration-limit`,
  `invalid-budget`, `min-font-size-required`), `category` and `message`.
* **No implicit floor.** `shrink` needs an explicit `minFontSize` (on the step or
  the budget); without one the call is refused (`min-font-size-required`,
  category `invalid`) instead of shrinking to a hidden 50%.
* **CJK.** `Text` breaks lines at spaces only. When `wrap` leaves a line too wide
  and the text has CJK characters, the step also tries explicit line breaks
  between characters (never inside a Latin word), reporting each attempt as a
  `wrap` step with `params.chars`. The result's `text` then holds those line
  breaks and `loss.truncated` stays false; the source is untouched. There are no
  kinsoku rules, so closing punctuation can start a line.
* **Ellipsize.** The longest prefix that fits is found by a search that
  remembers each measurement, so repeated cuts at the same word boundary are
  judged, not assumed to fit.
* **Not covered.** Browser rendering of RTL / CJK; per-substring font sizes
  (`Text` has none, so "mixed sizes" means separate sources with their own sizes).

## Motion checks

`inspectMotion(scene, { sampling, range, exempt, thresholds })` runs a scene
without drawing and checks the frames between keyframes. It measures the live
scene from an observer that runs after updaters, tracks and placement hooks, so
IDs are stable and nothing is copied or written.

* **Sampling.** `{ mode: "exact" }` (default, every frame), `stride`, `interval`,
  `times` (add `end: true` to also take the final frame) or `segments` (the settled
  state at the end of each play and wait); `range: { from, to }`. The last frame of a range is found from the
  real frame spacing. The scene's final state is taken after `play()` settles, so
  with a placement hook a strided report agrees with the exact one. `signal`
  (an `AbortSignal`) stops the run at the next frame and rejects with an
  `AbortError`. `proof.everyFrame` says whether all frames
  in the range were measured and `proof.clearanceProven` that none showed a
  problem; the `note` always states that time between rendered frames is not
  proven, and that sampling cannot prove clearance.
* **Layout checks per sample** (`cut`, `off-screen`, `text-overlap`,
  `small-text`, `crossing`, `covered`) aggregate into one `MotionProblem` per key with `first`, `last`
  and `worst` occurrences (time, frame, camera-space bounds, magnitude), the IDs,
  the number of `samples` and `occurrences`, and `transient` (it began after the
  first sample and ended before the last: clean endpoints, bad middle).
* **Temporal checks** over consecutive frames, normalized to seconds so 15, 30 and
  60 fps agree: `abrupt-move` (a speed above `thresholds.abruptMove` visible-frame
  widths per second, default 9: a teleport is a huge speed over one frame
  interval), `jitter` (consecutive direction reversals above
  `thresholds.jitterAmplitude` frame heights per second, default 0.15),
  `side-flip` (two nearby objects returning to a side they already left; one
  smooth pass is never a flip, and the history resets whenever they are far
  apart). They need consecutive frames; with a sparse sampling the
  report says they were not evaluated instead of guessing. A new object
  appearing is not a jump.
* **Exemptions** `{ checks?, ids?, from?, to?, reason }` remove findings in a time
  window for given objects; each is reported under `suppressed` with a sample
  count, never as a pass. Items with nothing painted are listed under
  `skippedItems`.
* `analyzeMotion` aggregates snapshots you took yourself; `motionOverlay(report, { at })`
  builds red outlines of a problem's bounds as an ordinary `VGroup` (camera-space
  coordinates, equal to world while the camera is unmoved). It is never added to a
  scene by inspection.
* **Crossing and occlusion over time.** A line sweeping through a label is a
  transient `crossing`, a panel sliding over it a transient `covered`; the report
  gives first, last and worst samples, the IDs and the covering objects. Fixture:
  `test/measure-motion-shapes.test.ts` (clean endpoints, obstructed midpoint, 15/30/60
  fps, seeked and segment-skipping runs, no leakage into rendering).
* `sources` (default on) records each segment's `file:line` and animation list under
  `report.segments` and credits objects to the first play that showed them.
