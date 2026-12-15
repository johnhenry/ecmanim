---
title: Native versus constrained placement (recorded comparisons)
description: Reproducible comparisons of native, stacking, constrained and manual label placement, with recorded numbers, method and caveats.
---

# Native versus constrained placement

Part of epic [#200](https://github.com/johnhenry/ecmanim/issues/200). This page
holds the **recorded numbers** and how to reproduce them. The API they exercise is
described on [Placement, text reflow and motion checks](placement.md); measurement
is on [Measurement](measurement.md). The constraint solver is
[Constrain](https://github.com/johnhenry/constrain); ecmanim never depends on it
(see [the shared contract](https://github.com/johnhenry/constrain/blob/main/docs/shared-contract.md)).

> **How to read the numbers.** They were recorded against Constrain 0.2.0 (commit
> `b5aec04`) and ecmanim `5d2612e22c1e` (the 0.17.0 line), on one machine with one
> pinned font (DejaVu Sans 2.37). Re-recording at 0.2.0 changed no metric: every overlap,
> displacement, clipping and failure figure is identical to the earlier Constrain 0.1.0
> recording; only solve timings (the real solver was slower in this run), heap figures and byte
> counts differ. The tables are still one run each, so they are a method and an order of
> magnitude, not a benchmark. Timings are machine-specific. The fixtures under
> `docs/fixtures/measure-compare/` are what the tests check; re-record with
> `node examples/measure-compare/publish.ts`.

## Comparing native and constrained placement

`examples/measure-compare/` makes the epic's "first demonstrable result"
reproducible: three clustered chart endpoint labels, measured with the resolved
font, placed four ways, with the numbers recorded in
`examples/measure-compare/chart-endpoints.json` (`recorded`, labelled
**illustrative**: a method, not a benchmark, and the font is pinned to
DejaVu Sans). Run `node examples/measure-compare/run.ts` for the table;
`--record` rewrites the recorded numbers. `test/measure-compare.test.ts`
checks them (within 1e-3, only when the resolved font is DejaVu Sans) and
the behaviour below.

* **Source, font, renderer, resolution** are in the fixture's `environment`
  (Canvas-2D via `@napi-rs/canvas`, 960x540). The font is found BY NAME
  (`DejaVu Sans`, or `ECMANIM_PINNED_FONT=<path to DejaVuSans.ttf>`), never as the
  machine's default sans, and its revision and sha256 are recorded there. There is no
  seed: nothing is random.
* **Strategies.** *native*: each label sits right of its endpoint, centred on
  it, and nothing corrects it (3 overlapping pairs). *stacking*: the built-in
  `stackingSolver` in endpoint order. *constrained*: an injected solver through
  `adaptTopLeftSolver`. *manual*: hand-authored rectangles, the escape hatch.
  Metrics: overlap pairs (`inspectFrame`), total absolute displacement from the
  native centres, mean anchor offset, minimum gap, inside the safe area, leader
  crossings and leader misalignment. Leader lines are redrawn by
  `after-placement` updaters, so they end on the placed label.
* **The adapter.** `adaptTopLeftSolver(solve, { rules })` wraps a solver whose
  contract is a top-left, Y-down container (Constrain's). It converts the problem
  with `toTopLeftYDown` using the visible frame, converts the answer back with
  `fromTopLeftYDown`, and converts `rules` (`gap`, `pins` as camera-space min
  corners, `anchors`) too. Failures keep their own `reason`, `category` and
  `detail`. A pin or anchor for an object that is not in the problem fails with
  `unknown-target` (category `missing`) without calling the solver.
  `TopLeftSolver` / `TopLeftProblem` are the types. The adapter's cache
  `fingerprint` includes the adapter's id (default `top-left-adapter`), the wrapped
  solver's identity (its own `fingerprint`, else its source text) and the rules (their
  value, or a rules function's source text), so a different solver or edited rules
  never reuse a cached plan.
* **The default solver is fake; the real adapter plugs into the same slot.**
  `fake-constrain-solver.ts` is a small deterministic minimum-displacement spreader
  with the same shape, used when nothing else is configured; its numbers must not be
  read as Constrain's. Constrain's real adapter is `createTopLeftSolver` from
  `@johnhenry/constrain/ecmanim` (its `tooling/ecmanim-solver.mjs` is a ready module):
  export a `TopLeftSolver` and point the fixture's `constrained` field, or
  `ECMANIM_CONSTRAIN_SOLVER=<module>[:<export>]`, at it (the module is a package
  specifier, a `file:` URL or a path relative to the working directory; the export,
  default `solve`, is what follows the last colon when it is an identifier, so Windows
  paths work); nothing else changes. It is never a dependency of ecmanim.
* **Pin, conflict, recovery.** Pinning one label keeps it where it is and the
  others move around it. A second pin asking for the same space is rejected
  (`solver-failed`, category `conflict`) and the placement hook retains the
  previous valid placement exactly (`outcome: "retained"`); removing the pin
  recovers.
* **Overwide title.** Translation cannot fix a title wider than the safe area
  (both solvers reject: `outside-frame` / `too-wide`). The author's explicit
  request is a `wrap` (then `shrink`) through `reflowText`; the result is
  remeasured, rebuilt, and verified two ways: `inspectFrame` is clean and the
  painted pixels (Node canvas) lie inside the safe area. Landscape, square and
  portrait budgets are recorded too.
* **When native layout wins.** With one label, or labels already apart, native
  placement costs nothing and moves nothing; every strategy above displaces
  something. Stacking is simple and predictable but moves labels further than a
  minimum-displacement solver (0.96 versus 0.70 units here); a solver can
  reject (pins, no room) where stacking would produce something.

## Scenario comparisons

`examples/measure-compare/scenarios.ts` holds six scenarios. It is **isomorphic** (no
`node:` import), so the same code runs in Node and in Chromium. Each scenario runs under
four strategies, plus `reflow` where the text is too wide for translation to help:

| Scenario | What moves | Scene edit (opens an "edit window" of 0.5 s) |
|---|---|---|
| `math-annotations` | three labels ride the points of three curves; two curves run together | at 2 s a fourth annotation is added and one label lengthened |
| `dashboard-numbers` | four KPI numbers count up in 3.4-unit tiles | at 2 s a currency prefix is added to every value |
| `multilingual-titles` | static English, Russian, Greek and German titles, wider than the safe area | at 1.5 s all four are replaced by other languages (Vietnamese, Ukrainian, Polish, Turkish) |
| `animated-network` | six nodes orbit, each with a label and a leader line | at 2 s node G is added and node B removed |
| `captioned-explainer` | a callout rides along the caption; a pointer label crosses an unmovable panel | at 2 s the caption becomes a longer sentence |
| `impossible-layout` | nothing (static) | none: five labels cannot fit a 3 x 1.2 safe region |

Strategies: **native** (the authored positions), **stacking** (`stackingSolver`, ordered by
the current position), **constrained** (`adaptTopLeftSolver` over the injected solver, each
label anchored to its authored centre), **manual** (hand-authored offsets, constant in time:
the escape hatch; for the titles the author shrank the font by hand), **reflow** (wrap, then
shrink, through `reflowText`; titles only). A rejected plan is not applied: the hook keeps the
last valid geometry (or the authored one when none was ever valid), so "failures" below are
frames where the strategy produced nothing usable, not frames that look wrong.

The three-label chart, the pin / conflict / recovery sequence and the overwide title above are
recorded with both solvers too (`chartEndpoints` in `results.json`); the real solver gives the
same numbers as the fake one there (0.70 units of displacement, the contradictory pin rejected
and retained, the title wrapped to three lines).

Common source: the scenario module itself (its SHA-256 is in each `case.json` and
checked by a test), DejaVu Sans 2.37 resolved by name, Canvas-2D at 960x540 (frame
height 8), 15 fps, no randomness. Run `node examples/measure-compare/publish.ts` (with
`ECMANIM_CONSTRAIN_SOLVER=<constrain checkout>/tooling/ecmanim-solver.mjs:solve` for the
real adapter) to re-record everything under `docs/fixtures/measure-compare/`:

* `results.json`: every metric for the fake solver and for the real constrain solver
  (`0.2.0` at `b5aec04`), the environment (with the ecmanim commit that produced it, read
  from git when the file is written), the portrait and square runs, and the package overhead.
* `<scenario>/still.png`: the four or five strategies side by side at one frame, with the
  safe region outlined.  `<scenario>/motion.mp4`: the same, moving (the four moving
  scenarios; 480x270 tiles, 15 fps, under 120 KB each).  The whole published directory is
  about 1.4 MB and is not part of the npm package.
* `<scenario>/case.json` and `review.json`: the record the epic's #178 proposes beside a
  golden (source SHA, perceptual hashes of the still tiles and of every motion frame per
  strategy, timeline, result; verdict, note, local date with offset).
  #178's general `render/status/review/diff` tooling is not built; these files exist for
  these fixtures only.

### Recorded numbers (real constrain solver 0.2.0; illustrative)

Recorded against constrain `0.2.0` at `b5aec04` (which contains the label-ordering fix described
below), ecmanim `5d2612e22c1e`. Overlap and edit columns are frames with at least one overlapping
pair, out of the frames in the run (or in the edit windows); `clipped` is frames with a label
outside the safe region; `px` is the smallest em height in pixels at 960x540 (the fixture
treats 14 px as the legibility floor; it is a fixture threshold, not a standard). Two
displacement columns, both measured from where native placed each label: `label displ.` is the
mean over frames of the mean distance one label moved, and `total displ.` is the mean over
frames of the distances summed over every label in the frame (so it grows with the number of
labels; in `results.json` these are `meanLabelDisplacement` and `meanTotalDisplacement`).
Jitter is the mean per-frame movement beyond native's own motion, and `max step` its largest
single value (abruptness); `leader` is frames with crossing leader lines; `fail` is rejected
solves; `ms/solve` is machine-specific (below).

| scenario | strategy | overlap | in edit | clipped | px | label displ. | total displ. | jitter | max step | leader | fail | ms/solve |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| math-annotations | native | 51/60 | 8/8 | 16 | 18.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 0/60 | 0/8 | 0 | 18.9 | 0.90 | 3.42 | 0.40 | 1.03 | 0 | 16/60 | 0.02 |
|  | constrained | 0/60 | 0/8 | 0 | 18.9 | 0.18 | 0.67 | 0.20 | 0.84 | 0 | 0/60 | 12.00 |
|  | manual | 2/60 | 2/8 | 0 | 18.9 | 2.18 | 7.42 | 0.65 | 4.61 | 10 | 52/60 | 0.01 |
| dashboard-numbers | native | 16/64 | 0/8 | 0 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 8/64 | 0/8 | 0 | 40.5 | 0.70 | 2.80 | 0.11 | 1.42 | 0 | 8/64 | 0.01 |
|  | constrained | 0/64 | 0/8 | 0 | 40.5 | 0.09 | 0.37 | 0.07 | 0.87 | 0 | 0/64 | 14.62 |
|  | manual | 16/64 | 0/8 | 0 | 40.5 | 0.17 | 0.70 | 0.02 | 0.50 | 0 | 32/64 | 0.01 |
| multilingual-titles | native | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 0.03 |
|  | constrained | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 2.99 |
|  | manual | 0/46 | 0/7 | 46 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 0.01 |
|  | reflow | 0/46 | 0/7 | 0 | 30.4 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
| animated-network | native | 23/60 | 4/8 | 0 | 24.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 0/60 | 0/8 | 0 | 24.3 | 2.71 | 16.26 | 0.87 | 0.83 | 1 | 0/60 | 0.02 |
|  | constrained | 0/60 | 0/8 | 0 | 24.3 | 0.02 | 0.10 | 0.05 | 0.47 | 0 | 0/60 | 25.72 |
|  | manual | 2/60 | 2/8 | 0 | 24.3 | 1.26 | 7.53 | 0.84 | 5.08 | 17 | 34/60 | 0.01 |
| captioned-explainer | native | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 | 0.02 |
|  | constrained | 0/60 | 0/8 | 0 | 20.3 | 0.45 | 1.34 | 0.14 | 1.67 | 0 | 0/60 | 19.17 |
|  | manual | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 | 0.01 |
| impossible-layout | native | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 0.02 |
|  | constrained | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 35.79 |
|  | manual | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 0.01 |

Steady motion and scene edits are separated in `results.json` (`steady`, `edit` and
`nativeClean` blocks next to `overall`). A failed solve also records the solver's own reason
and detail (`solve.details`, with run-specific object ids replaced by the scenario item
names): for example the real solver's `infeasible: ... an item is larger than the safe region`
for the titles. The measurements are one run each: they are a method, not a benchmark, and the
animations are short.

### Other frame shapes

Each scenario is authored for landscape (16:9). `results.json` also records every scenario
and strategy in **portrait** (9:16) and **square** (1:1) frames (`aspects`, both solvers;
`runScenario(def, strategy, { aspect })`): the safe area keeps the 0.4-unit margin, authored
x positions and the unmovable panel are scaled to the frame width, and fonts are not scaled,
so the narrow frames are a stress test (the same text in a frame a third as wide). The
impossible layout's safe region is part of the problem and is the same in every shape; the
reflow budget follows the frame width. Real constrain solver:

| frame / scenario | strategy | overlap | in edit | clipped | px | label displ. | total displ. | jitter | max step | leader | fail |
|---|---|---|---|---|---|---|---|---|---|---|---|
| portrait math-annotations | native | 51/60 | 8/8 | 60 | 18.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 51/60 | 8/8 | 60 | 18.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
|  | constrained | 19/60 | 8/8 | 30 | 18.9 | 0.80 | 2.85 | 0.19 | 1.61 | 0 | 30/60 |
|  | manual | 51/60 | 8/8 | 60 | 18.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
| portrait dashboard-numbers | native | 64/64 | 8/8 | 64 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 64/64 | 8/8 | 64 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 64/64 |
|  | constrained | 0/64 | 0/8 | 0 | 40.5 | 1.34 | 5.35 | 0.05 | 0.70 | 0 | 0/64 |
|  | manual | 64/64 | 8/8 | 64 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 64/64 |
| portrait multilingual-titles | native | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | constrained | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | manual | 0/46 | 0/7 | 46 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | reflow | 0/46 | 0/7 | 46 | 16.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
| portrait animated-network | native | 56/60 | 8/8 | 60 | 24.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 5/60 | 0/8 | 5 | 24.3 | 1.14 | 6.81 | 0.61 | 1.31 | 1 | 5/60 |
|  | constrained | 0/60 | 0/8 | 0 | 24.3 | 0.33 | 2.00 | 0.46 | 0.90 | 0 | 0/60 |
|  | manual | 56/60 | 8/8 | 60 | 24.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
| portrait captioned-explainer | native | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
|  | constrained | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
|  | manual | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
| portrait impossible-layout | native | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |
|  | constrained | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |
|  | manual | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |
| square math-annotations | native | 51/60 | 8/8 | 30 | 18.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 16/60 | 8/8 | 30 | 18.9 | 0.50 | 1.82 | 0.18 | 0.45 | 1 | 30/60 |
|  | constrained | 0/60 | 0/8 | 0 | 18.9 | 0.55 | 2.17 | 0.32 | 1.68 | 0 | 0/60 |
|  | manual | 17/60 | 8/8 | 30 | 18.9 | 2.11 | 7.52 | 0.25 | 2.22 | 16 | 58/60 |
| square dashboard-numbers | native | 64/64 | 8/8 | 60 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 60/64 | 8/8 | 60 | 40.5 | 0.01 | 0.02 | 0.01 | 0.28 | 0 | 60/64 |
|  | constrained | 0/64 | 0/8 | 0 | 40.5 | 0.84 | 3.35 | 0.07 | 1.62 | 0 | 0/64 |
|  | manual | 64/64 | 8/8 | 60 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 64/64 |
| square multilingual-titles | native | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | constrained | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | manual | 0/46 | 0/7 | 46 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 |
|  | reflow | 0/46 | 0/7 | 0 | 17.9 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
| square animated-network | native | 49/60 | 8/8 | 12 | 24.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 0/60 | 0/8 | 0 | 24.3 | 1.77 | 10.61 | 0.67 | 0.83 | 0 | 0/60 |
|  | constrained | 0/60 | 0/8 | 0 | 24.3 | 0.07 | 0.43 | 0.20 | 0.65 | 0 | 0/60 |
|  | manual | 44/60 | 8/8 | 12 | 24.3 | 0.04 | 0.24 | 0.07 | 0.40 | 0 | 59/60 |
| square captioned-explainer | native | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
|  | constrained | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
|  | manual | 60/60 | 8/8 | 60 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 |
| square impossible-layout | native | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 |
|  | stacking | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |
|  | constrained | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |
|  | manual | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 |

What the shapes show: a narrow frame turns most scenarios into clipping problems that
translation cannot fix. In portrait the math annotations clip natively in 60 of 60 frames and
the real solver still fails 30 solves; the captioned explainer fails every solve for every
strategy, the real solver included. The solver does clear every dashboard and network frame
in both shapes (total displacement 5.4 and 2.0 units in portrait, 3.4 and 0.4 in square).
Reflow, which fits the titles in landscape at 30 px, fits them in square at 17.9 px (above
the 14 px floor) but still clips in portrait, at 16.9 px, because three lines of a long title
do not fit a 3.7-unit width. Nothing was tuned per shape.

### Cost, machine-specific

Timings and memory are recorded with the machine that produced them
(`AMD Ryzen Z1 Extreme`, 16 threads, Node v26.8.1, `@napi-rs/canvas` 0.1.100) and
labelled so in `results.json`; no test asserts a timing. On that machine the fake and
built-in strategies solve in well under a millisecond per frame, while the real constrain
solver takes 3 to 36 ms per solve depending on the scenario (it builds and solves a model each
time), which dominates the run (in the 4 s network scene about 1.5 s of 1.7 s wall time, against
0.14 s for stacking and 0.04 s for native; one run each, so expect run-to-run variation). Peak
heap above the starting heap is recorded per run but is noisy
without forced garbage collection; it is `null` in a browser, where `process.memoryUsage`
does not exist. Package overhead is bytes only: ecmanim's measure module is
245 KB of TypeScript (80 KB gzipped;
202 KB compiled, 64 KB gzipped) in a subpath; the constrain
adapter's own files add 431 KB (150 KB gzipped; the adapter has grown since the first
recording, which was 214 KB) plus kiwi
46 KB (11 KB gzipped). Constrain is **not** a dependency of ecmanim in any
field of `package.json` (a test checks it): it is loaded from `ECMANIM_CONSTRAIN_SOLVER`
(a package specifier, a `file:` URL or a path), and tests that need it skip without it.

### Authoring changes

`results.json` records, per scenario and strategy, what each asks of the author
(`scenarios.<id>.authoring`; canonical snippets, not a measurement of a real project):
native adds nothing; stacking is one `attachPlacementHook` call; constrained is two lines (wrap
the solver, attach the hook) and stays correct when content changes; manual is a table of
hand-tuned numbers (two per label, plus a font size for the titles) that has to be re-tuned
whenever text, anchors or an edit change what overlaps; reflow is two calls and a budget.

### What the numbers say, and where native wins

* **Overlaps that move with the content are what a solver is for.** In the animated
  network (23 of 60 frames overlap natively) and the math annotations (51 of 60) the real
  constrain solver clears every overlap, moves labels least (0.10 and 0.67 units in total, against
  16.3 and 3.4 for stacking) and never crosses leaders; the fake solver is a cruder stand-in
  (0.86 and 0.73). Manual offsets, fixed in time, fix the frame they were tuned on and then break: in the
  network they cross leader lines in 17 frames and jump up to 5 units when an edit adds a node.
* **Native wins when nothing collides, and a good solver gets close.** On the frames where native
  had no overlap and no clipping (`nativeClean`), native costs nothing and moves nothing,
  stacking still shifts labels by about 1.2 units (math), 3.6 (dashboard) to 15.7 units
  (network), and a hand placement keeps its offsets (0.9 to 9.5 units). The real solver leaves
  the dashboard's numbers exactly where they are in all 48 clean frames and moves the math and
  network labels by 0.014 and 0.012 units. Native still has no solve time, no failure mode and no jitter.
* **A solver bug looked like a property of solvers, and was fixed.** The first recording
  of the dashboard showed the real solver shifting four numbers that already fit by 3.3 units
  (against 0.7 for the manual offsets), and the first draft of this document called that
  "native wins, not investigated". The cause was in constrain's top-left label solver
  (`createTopLeftSolver`): it required a vertical order between *every* pair of anchored
  labels, including labels side by side in one row that could never overlap, so it forced a
  staircase of vertical offsets onto a row of KPI numbers. constrain 302da7a (merged in
  constrain#45) orders only labels that overlap on the other axis. Re-recorded against
  constrain `9294cb9`: the dashboard's total displacement fell from 3.29 to 0.37 units
  (overlap still 0 of 64 frames; native clean frames: 0 displacement) and the network's from 0.82
  to 0.10; the math annotations, the captioned explainer, the titles and the impossible layout
  did not change. The fake solver has the same staircase (3.23 on the dashboard); it is a stand-in
  and was not changed.
* **Stacking is cheap and predictable but blunt.** It re-centres a whole stack, so it can
  leave the safe region (16 rejected plans in the math scenario) and it ignores obstacles
  (all 60 plans rejected in the captioned explainer, where the real solver succeeds).
* **Text that is too wide is not a placement problem.** In `multilingual-titles` native,
  stacking, constrained and manual all clip in every frame (translation cannot fix width, and
  the solver rejects the problem; a hand-shrunk 0.3 font still clips the longer strings). Only `reflow` (wrap then shrink) fits
  all four titles in both language sets at 30 px.
* **An impossible layout is reported, not faked.** Every strategy fails every solve
  and leaves the authored positions (`unplaced`), with the same overlaps as native.
* **Scene edits are the hard frames for manual placement** (largest step 4.6 and 5.1 units
  in the math and network scenes) and cost the solvers little extra motion, since they
  re-solve each frame anyway.

### Browser and golden coverage

* `test/measure-compare-browser.test.ts` runs every scenario and strategy in Chromium (the
  `browser-measure` CI job) with the same pinned font and compares the metrics with the
  Node run to 1e-3, and a portrait frame as well; with `ECMANIM_CONSTRAIN_SOLVER` set it serves the
  constrain adapter's files to the page and compares the real solver in the browser too, in
  all six scenarios (overall, steady and edit metrics, and the failure reasons). What is not
  covered: the stills and motion are painted by Node's canvas only;
  MathTex is not used (the math annotations are plain `Text`, since MathTex is Node-only).
* `test/measure-compare-fixtures.test.ts` re-renders each strategy's still and compares it
  with the published sheet at **±6 per channel and 0.1 % of pixels** (about 230 px of a
  640x360 tile; the first version allowed ±20 and 3 %, which a constrained tile that had fallen back to the
  native layout would have passed in three of the four scenarios where the solver moves labels, 1.4 % to 1.6 % of pixels), plus the 16x16 average hash recorded in
  `case.json` (at most 4 of 256 bits). It also checks, from each run's own frame samples, that a
  tile differs from the native tile (outside the strategy tag) exactly when that strategy moved, resized
  or rebuilt something in that frame, and a test feeds it a native-layout tile to show it is rejected (a stub solver that always fails also
  fails the check for the constrained tile). Every motion frame (60 or 64 per strategy) is
  re-rendered and compared with its recorded perceptual hash (`motionFrames` in `case.json`).
  It checks each `case.json`'s source SHA, the recorded numbers
  (fake solver always, including portrait and square; the real solver when `ECMANIM_CONSTRAIN_SOLVER`
  is set: overall, steady, edit and native-clean metrics, failure reasons and details), that the
  loaded constrain checkout is at the commit the results were recorded against (with a message
  saying which to check out), that `environment.ecmanimCommit` is a commit of this history from a clean tree,
  and the structure of `results.json`. These need the pinned font and skip with the
  reason printed without it; the `constrained` tile is compared only with the real adapter.
* **Opt-in CI with the real solver:** `.github/workflows/constrain-real.yml` (manual
  `workflow_dispatch`, nightly, or a pull request carrying the `real-constrain` label) checks out
  `johnhenry/constrain` at the commit in `results.json` (`solvers.constrain.commit`; the repository
  is checked out with a `CONSTRAIN_READ_TOKEN` secret), points `ECMANIM_CONSTRAIN_SOLVER` at it
  and runs the three comparison test files, browser included. constrain stays out of
  `package.json`. Pixel goldens there use the runner's DejaVu Sans; a pixel-only failure with matching
  numbers is a font difference.
