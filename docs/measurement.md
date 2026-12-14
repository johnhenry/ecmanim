# Measurement, bounds, spaces, safe areas and frame inspection

Epic [#200](https://github.com/johnhenry/ecmanim/issues/200). Everything here is
isomorphic, read-only, and independent of any layout solver. Results are
frozen snapshots with stable IDs, so a tool can hold one, compare it with a
later sample, and propose a correction without touching the scene.

```ts
// Scene-facing entry points are on the root:
import { measureText, measureBounds, inspectScene } from "@johnhenry/ecmanim";
// Everything else (geometry vocabulary, spaces, safe areas, inspection) is a subpath:
import {
  measureAnchors, createSpaceConverter, resolveSafeAreas, frameSpecOf, checkPlacement,
  inspectFrame, snapshotFrame, reinspect, toTopLeftYDown, SPACES, SAFE_AREA_PRESETS,
} from "@johnhenry/ecmanim/measure";
```

Placement, reflow and motion checks (`planPlacement`, `applyPlacement`,
`attachPlacementHook`, `reflowText`, `inspectMotion` and everything around them)
are on `@johnhenry/ecmanim/measure` **only**, not the root, until their API
settles (the root export is additive-only).

The generic helpers (`freezeDeep`, `frameRect`, `expandRect`, `unionRects`,
`makeStamp`, `Point`/`Size`/`Rect`/`Insets`, ...) are not on the root export:
they are generic names, and keeping them on `./measure` leaves the root free of
them.

## Geometry contract

One contract shared with Constrain and Window Algebra (decision on
[#200](https://github.com/johnhenry/ecmanim/issues/200#issuecomment-7686463614)).

* **Types.** `Point<T>`, `Size<T>`, `Rect<T>` (`Point & Size`), `Insets<T>` are
  structural. `CoordinateSpace = { name, units, origin, yAxis }` is the shared
  structural label; every stamp carries one as `space`.
* **Rect rule.** `Rect.x/y` is the **minimum-coordinate corner** in the rect's
  own space, `width, height >= 0`. In a Y-up space (`local`, `world`, `camera`)
  that is the **bottom-left** corner; in `frame` pixels (Y-down) it is the
  top-left. A scene rect is therefore not a top-left rect; convert with
  `toTopLeftYDown(rect, frame)` (see below).
* **Results that may lack geometry** are `{ ok: true, rect, ... }` or
  `{ ok: false, reason, category, detail?, message? }`. `reason` is a stable
  machine code (there is no `code` field anywhere) and `category` is the closed
  set below. Unprojection folds point / ray / unsupported into this shape: a
  point is `ok: true`; a ray is `ok: false` with `reason: "no-plane-given"` and a
  `ray`. A valid degenerate result (a zero-area point) stays `ok: true`.
  Every failure in the measurement, placement, reflow and hook APIs has this
  shape (`Failure`, `FailureCategory`, `REASON_CATEGORY`, `categoryOf` on
  `/measure`). Misuse of a function's own arguments that cannot be a result
  (`inspectMotion` with a stride below 1) still throws a `RangeError`.

### Failure categories

`category` is one of `invalid` (malformed input, bad options), `missing`
(unknown, stale, removed or foreign target), `conflict` (refused by a rule,
limit or the scene: infeasible, overlap, outside the frame) or `failed`
(internal: something threw, or a dependency was unavailable). A solver's own
`category` and structured `detail` are kept as sent; a solver failure without one
is `conflict`. `categoryOf(reason)` returns `failed` for a code not in the table.

| `category` | `reason` |
|---|---|
| `invalid` | `non-finite`, `malformed-proposal`, `duplicate-id`, `size-changed`, `nested-targets`, `invalid-budget`, `min-font-size-required`, `local-origin-required`, `no-plane-given`, `no-depth-support`, `no-camera` |
| `missing` | `unknown-id`, `target-not-in-scene`, `stale-measurement`, `not-specified`, `unknown-target`, `stale-proposal`, `stale-history`, `nothing-to-accept`, `nothing-to-reset`, `nothing-to-undo`, `nothing-to-redo` |
| `conflict` | `solver-failed`, `plan-rejected`, `overlap`, `outside-frame`, `outside-safe-area`, `fixed-item-moved`, `reentrant`, `off-screen`, `behind-camera`, `near-plane`, `plane-not-reached`, `plane-edge-on`, `no-strategy-fit`, `rejected`, `iteration-limit`, `not-optional`, `no-compatible-proposal` |
| `failed` | `solver-threw`, `apply-failed`, `unprojectable`, `unmeasurable`, `hook-threw`, `on-result-threw`, `restore-failed`, `proposal-uncloneable`, `validation-failed`, `no-provider`, `nothing-painted`, `singular-camera`, `did-not-converge`, `no-glyph-outlines`, `no-lines`, `blank-line`, `no-geometry`, `not-painted`, `empty`, `transparent`, `no-paint`, `zero-size`, `unsupported` |
* **Space names.** ecmanim keeps `local`, `world` and `camera`, and calls its
  render-pixel space **`frame`** (it was `output`). Window Algebra renamed its
  shared plane from `world` to `desktop`, so `world` always means ecmanim's
  centered Y-up scene plane; Constrain layouts are `container`.

| Space | Units | Origin | +y | Meaning |
|---|---|---|---|---|
| `local` | scene | object anchor | up | offsets from an object's anchor (translation only) |
| `world` | scene | scene origin | up | the scene plane (z = 0 unless a depth is given) |
| `camera` | scene | visible-frame center | up | what the viewer sees now, in scene units of the **current visible frame** |
| `frame` | px | top-left | down | rendered frame pixels, fractional, never rounded |

* **Camera space is the current visible frame.** `Camera.zoom` (>1 zooms out)
  and a MovingCamera frame zoom change its extent identically
  (`visibleFrame(camera)`); a 3D camera's `zoom` > 1 zooms in. Safe areas,
  inspection frames and `cutTolerance` all follow it. Pass a camera (or
  `frameSpecOf(camera)`) to `resolveSafeAreas` instead of assuming 14.222 x 8.
* **Camera sync.** The renderer calls `camera.preRender()` to copy a camera
  frame mobject's center, size and roll onto the camera. Measurement does the
  same on a detached copy (`syncCamera`), so it matches the next drawn frame and
  never writes to the live camera. This is the evaluation point for the #207
  hook: after updaters and camera-frame animation, before drawing. Camera
  effects (shake) are whatever `setEffectTime` last evaluated.
* **Fixed-in-frame mirrors the renderer.** Only the 3D z-buffer path draws
  `_fixedInFrame` mobjects in flat frame space; a 2D camera, or a 3D camera with
  `disableZBuffer`, draws them through the camera, so measurement ignores the
  flag there (and says so in `approximations`).
* To a top-left, Y-down rectangle: `toTopLeftYDown(rect, frame)` where `frame` is
  the Y-up rect that becomes the origin region (e.g.
  `{ x: -7.111, y: -4, width: 14.222, height: 8 }`); `fromTopLeftYDown` inverts.
* Measurements are deeply frozen. IDs are `ClassName#n` from the class and the
  mobject's own numeric ID (never the mutable `name`) and stay the same across
  samples.

## Text metrics (#201)

`measureText(text)` returns line count, per-line baselines, ascent, descent,
cap and x height, layout (advance) versus ink rectangles, and the font and
shaping state. Anything that is an estimate says so:

* `provisional` plus `provisionalReasons` (`no-vector-font`,
  `shaping-backend-differs`, `non-uniform-scale`,
  `geometry-edited-after-layout`, `missing-glyphs`, `non-finite-geometry`) and a per-metric
  `quality` of `measured | scaled | estimated | unavailable`.
* `textMeasurementKey(text)` / `isTextMeasurementStale(metrics, text)` detect
  content, font, size, weight, slant, line spacing, wrap width, ligature,
  backend or raster/vector mode changes. `Text` has no tracking option, so
  tracking cannot change.
* Moves and uniform or axis scaling keep vector metrics (`scaled`). Rotation or
  later point edits are reported provisional rather than guessed.

`measureText` also accepts `Paragraph` (from its lines), `Code` (from token
rows; line numbers excluded) and `MathTex` (outline ink only: no font baseline
or ascent exists for TeX, so those are `unavailable` and the result carries
`no-typographic-metrics`). The invalidation key includes the current transform
(a move or scale makes a held measurement stale) and the shaping backend that
built the text, not the global setting.

Painted-output comparison: `test/measure-text-metrics.test.ts` compares measured
ink with pixels painted in Node. `test/measure-browser.test.ts` does it in real
Chromium too (the repo's own sources served unbundled to a page, painted into a
`<canvas>`, one pinned system font) for multiline text, numbers, mixed Latin,
Cyrillic and Greek, and markup (MathTex outline ink is compared against Node
paint only: in a browser MathJax is fetched from a CDN, so it is not run there), and checks that Node and the browser measure the
same ink to 1e-6 and paint it within 3 px. Raster fallback text is checked to be
`provisional` and the right order of magnitude; the browser's own font stack is
not pinned, so no tighter claim is made. It uses `playwright-core` (a pinned
devDependency that downloads no browser) and skips with the reason printed when no
Chromium launches (`ECMANIM_CHROME` or a Playwright cache build is used); the CI
`browser-measure` job sets `ECMANIM_REQUIRE_BROWSER=1` so a missing browser fails
there. Not compared: MathTex in the browser and text under a 3D camera. Text that must fit a budget is repaired
with `reflowText` (below).

## Bounds and anchors (#202)

`getBoundingBox()` is unchanged. `measureBounds(mob, { camera, clearance, clip })`
(each footprint is `{ ok, rect }` or `{ ok: false, reason }`) adds `geometry` (control-point box, same as `getBoundingBox`), `ink` (true curve
extents of visible members), `stroke`, `effects`, `collision` (effects plus
clearance) and `projected` (frame pixels: painted and ink envelopes, on-screen
part, visible fraction, unprojectable count). Hidden members are excluded from
ink, a child reachable twice is counted once, and every approximation (miter
joins, effect spill, partially drawn paths, clip rectangles, 3D stroke scale) is
listed under `approximations`.

`measureAnchors(mob, { basis, samples })` returns center, edges, corners,
path start/end, centroid and evenly sampled path points in world space.
Undefined anchors (empty mobject, no path) are listed with reasons; `basisUsed`
and `notes` record any fallback from the requested footprint, `clearance`
applies to the `collision` basis, and `centroid` is the mean of the control
points, not an area centroid. Image ink excludes fully transparent margins when
the image exposes RGBA `data`; otherwise it is the placed rectangle, listed as an
approximation. 3D world rects are the xy extent (z dropped, noted); stroke widths
are frame pixels whatever the zoom.

## Spaces (#203)

`createSpaceConverter(camera, { fixedInFrame })` converts points, directions and
rectangles between `local`, `world`, `camera` and `frame`. Forward conversion
calls `camera.toPixel`; inverses are solved against it, so rolled, zoomed,
shifted, mapping and 3D cameras agree with the renderer.

* `worldToFrame` reports `behind-camera`, `near-plane` or `non-finite`
  instead of a bogus point.
* `frameToWorld(px, { z })` returns `{ ok: true, point }`; without a plane under
  a 3D camera it returns `ok: false, reason: "no-plane-given"` plus the `ray`;
  `plane-edge-on` (view direction in the plane), `plane-not-reached` (the hit is
  behind the camera, e.g. above the horizon), `singular-camera`,
  `behind-camera`, `non-finite` are the other reasons. `convertPoint` with a
  `depth` keeps the solved z, so frame -> camera -> frame round-trips.
* `convertRect` returns both the enclosing `rect` and the exact `quad`,
  with `exact: true` only when no rotation or perspective bends it.
* Fixed-in-frame overlays use the renderer's flat frame mapping where the
  renderer does (see above).

Round-trip fixtures: `test/fixtures/measure-spaces-roundtrip.json`.

## Safe areas and exclusion zones (#204)

`resolveSafeAreas(frame, spec, exclusions, time)` resolves named `frame`,
`title`, `action` and `caption` regions (asymmetric insets in `fraction`,
`scene` or `px` units, or an explicit rect) in camera space (pass a camera or
`frameSpecOf(camera)`; title, action and caption are measured against the
`frame` region, so a letterbox or bleed inset applies to them), then subtracts
active exclusion zones from the action region to give `usable` rectangles.
Zones can be static, time-windowed (`from` / `to`), moving (`keyframes`),
expanded, `include` or `exclude`, and may list content IDs allowed to overlap
(`allowOverlap`). Invalid, empty or out-of-frame inputs produce diagnostics, not
guesses; regions are `{ ok, rect }` or `{ ok: false, reason }`, and diagnostics
use `reason` too. `checkPlacement(rect, areas, { contentId })` reports
`frameVisibleFraction` (against the frame region), region containment,
collisions (shared edges do not collide) and `outsideInclude` (content must lie
inside the union of active `include` zones).
Presets are versioned (`broadcast-90-93@1`, `vertical-social@1`,
`square-feed@1`); the social numbers are approximate defaults, override them
for a specific platform.

## Inspection (#172)

`inspectFrame(mobjects, { camera, time, frameIndex })` runs `cut`, `off-screen`,
`text-overlap`, `small-text`, `crossing` and `covered` checks and returns a
versioned JSON report:
stable problem keys, object IDs, optional `file:line` (via `locations` or
`mob._source`), time, frame, camera-space bounds, thresholds and evidence.
Intentional overlaps and scoped suppressions appear under `suppressed` (for
`crossing` and `covered` too). `skipped` lists checks that were not implemented
at all and is now empty. Objects that could
not be checked (transparent, behind the camera, partly unprojectable, no em size)
are listed under `skippedItems` with a reason. Transparent text is skipped, not
treated as overlapping. `small-text` uses the em height projected through the
camera (so `.scale()`, zoom direction and perspective count). `cutTolerance` is
in units of an 8-high frame and scales with the visible frame. Under a moved
camera, cut text is a note (#172) and the report says so under `notes`.
`inspectScene` is also on the root export.
`snapshotFrame` + `runChecks` split measuring from checking, and
`reinspect(snapshot, corrections)` re-runs the checks as if translations had
been applied, leaving the scene untouched (shape paths move with their item).

**`crossing`.** A painted, stroked path of a non-text object passes through a
text's ink box (Liang-Barsky over the flattened curve; each Bezier is sampled at
8 steps). The box is shrunk by `crossingTolerance` (default 0.02, units of an
8-high frame, scaled like `cutTolerance`) so an underline or a frame that only
touches the ink is clean. Paths inside a `NumberPlane`, `ComplexPlane`,
`PolarPlane` (or a subclass: matched by class, not by constructor name), an
object with `_isGrid = true` or one whose `name` contains "grid" are ignored (the
report's `notes` count the distinct paths), and so is any stretch of line that lies
under a LATER opaque fill (a backdrop between the line and the text): it is not
visible. A fill counts as opaque from alpha 0.95, and a backdrop by ROLE
(`BackgroundRectangle`, or an object with `_isBackdrop = true`) counts whatever its
alpha, so the default 0.75 `BackgroundRectangle` hides the line under it. Severity is
`error`; evidence has `crossedLength`, `segments`, `hiddenSegments`.

**`covered`.** A later opaque fill (fill alpha at least 0.95, drawn after the text
in one frame-wide pre-order) covers more than `coveredFraction` (default 0.3) of a
text's 7x7 sample points, even-odd per fill. Drawn before the text it is a
backdrop and never counts. Translucent fills do not hide text (a role backdrop is
the exception, as above). The problem lists
the text first and then the covering objects. Draw order is the renderer's: ascending
inherited `zIndex`, then painter's depth under a 3D camera (centroid of the points),
then the family pre-order. Depth sorting beyond that centroid is not modelled.

Both checks need the frame's shapes, which the snapshot now carries (`items[].shape`,
camera-space polylines; `items[].order`). Shapes the camera cannot fully project
are listed under `skippedItems` with `partially-unprojectable`.

### `ecmanim inspect`

```
ecmanim inspect scene.ts [Scene] [-t 1.5,8,end] [--every-frame] [--json]
                [--from s --to s] [--fps n] [--min-text-px n] [--fail-on error|warning|note]
```

Runs the scene with no encoding (`inspectMotion`) and prints one block per
problem, repeated findings folded into first/last/worst, naming objects by
`mob.name` (else the class and numeric ID) and by the `file:line` of the
play()/wait() that first showed them. Default sampling is the settled state at the
end of every play and wait (`{ mode: "segments" }`); `-t` takes scene times and
`end` for the last frame and stops after the last requested time; `--every-frame`
checks every frame and adds the temporal checks (it cannot be combined with `-t`).
The state after the scene's last statement is always one more sample (marked `final`
in `samples`), so `add()`-only scenes and objects added after the last play() are
inspected. A time past the end of the scene (`unreached`), an empty range, a range
outside the scene, an unknown scene name and `--fps 0` all exit 2. `--json` prints the versioned
`MotionReport`. Exit status: 0 clean (or only problems below `--fail-on`), 1 when
a problem at or above the level remains, 2 when the scene could not be run or the
flags were wrong. `formatInspectReport`, `parseTimes` and `inspectExitCode` are
the same logic as functions.

Structural fixtures for other libraries (Constrain's #32) live in
`test/fixtures/inspect/shared/inspect-cases.json`: camera-space rectangles by object
name and the problems ecmanim reports. `test/inspect-shared-fixtures.test.ts` pins it.

Source locations come from `Error().stack` at each segment start (`captureSources`).
They name the author's play() or wait() call, not the line that constructed an
object, and an object added before the first play is credited to that play. A
stack that cannot be read (a minified bundle) gives `null`; nothing is invented.
`ecmanim plan --sources` (`toPlanIR(scene, { sources: true })`) adds the same
`source` and an `animations` list (`Create(Circle#3)`) to each plan segment;
without it the plan is unchanged.

## Placement and the scene hook (#207)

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

## Text reflow (#205)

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
on **ink** extents (see "Ink or footprint"), so a width fit that overflows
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

## Motion checks (#206)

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

## Comparing native and constrained placement (#209)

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

## Scenario comparisons (#209)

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
  (`0.1.0` at `9294cb9`), the environment (with the ecmanim commit that produced it, read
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

### Recorded numbers (real constrain solver; illustrative)

Recorded against constrain `0.1.0` at `9294cb9` (main after the label-ordering fix described
below), ecmanim `54461f3`. Overlap and edit columns are frames with at least one overlapping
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
|  | stacking | 0/60 | 0/8 | 0 | 18.9 | 0.90 | 3.42 | 0.40 | 1.03 | 0 | 16/60 | 0.01 |
|  | constrained | 0/60 | 0/8 | 0 | 18.9 | 0.18 | 0.67 | 0.20 | 0.84 | 0 | 0/60 | 9.73 |
|  | manual | 2/60 | 2/8 | 0 | 18.9 | 2.18 | 7.42 | 0.65 | 4.61 | 10 | 52/60 | 0.00 |
| dashboard-numbers | native | 16/64 | 0/8 | 0 | 40.5 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 8/64 | 0/8 | 0 | 40.5 | 0.70 | 2.80 | 0.11 | 1.42 | 0 | 8/64 | 0.01 |
|  | constrained | 0/64 | 0/8 | 0 | 40.5 | 0.09 | 0.37 | 0.07 | 0.87 | 0 | 0/64 | 11.68 |
|  | manual | 16/64 | 0/8 | 0 | 40.5 | 0.17 | 0.70 | 0.02 | 0.50 | 0 | 32/64 | 0.01 |
| multilingual-titles | native | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 0.03 |
|  | constrained | 0/46 | 0/7 | 46 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 2.11 |
|  | manual | 0/46 | 0/7 | 46 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 46/46 | 0.01 |
|  | reflow | 0/46 | 0/7 | 0 | 30.4 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
| animated-network | native | 23/60 | 4/8 | 0 | 24.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 0/60 | 0/8 | 0 | 24.3 | 2.71 | 16.26 | 0.87 | 0.83 | 1 | 0/60 | 0.02 |
|  | constrained | 0/60 | 0/8 | 0 | 24.3 | 0.02 | 0.10 | 0.05 | 0.47 | 0 | 0/60 | 18.27 |
|  | manual | 2/60 | 2/8 | 0 | 24.3 | 1.26 | 7.53 | 0.84 | 5.08 | 17 | 34/60 | 0.00 |
| captioned-explainer | native | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 | 0.01 |
|  | constrained | 0/60 | 0/8 | 0 | 20.3 | 0.45 | 1.34 | 0.14 | 1.67 | 0 | 0/60 | 13.68 |
|  | manual | 59/60 | 8/8 | 13 | 20.3 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 60/60 | 0.01 |
| impossible-layout | native | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 0/0 | 0.00 |
|  | stacking | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 0.01 |
|  | constrained | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 29.78 |
|  | manual | 15/15 | 0/0 | 0 | 33.8 | 0.00 | 0.00 | 0.00 | 0.00 | 0 | 15/15 | 0.00 |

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
solver takes 2 to 30 ms per solve depending on the scenario (it builds and solves a model each
time), which dominates the run (in the 4 s network scene about 1.1 s of 1.2 s wall time, against
0.13 s for stacking and 0.03 s for native; one run each, so expect run-to-run variation). Peak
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
  is private, so it needs a `CONSTRAIN_READ_TOKEN` secret), points `ECMANIM_CONSTRAIN_SOLVER` at it
  and runs the three comparison test files, browser included. constrain stays out of
  `package.json`. Pixel goldens there use the runner's DejaVu Sans; a pixel-only failure with matching
  numbers is a font difference.
