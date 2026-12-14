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
  `{ ok: false, reason, detail?, message? }`. `reason` is a stable machine code
  (there is no `code` field anywhere). Unprojection folds point / ray /
  unsupported into this shape: a point is `ok: true`; a ray is `ok: false` with
  `reason: "no-plane-given"` and a `ray`. A valid degenerate result (a zero-area
  point) stays `ok: true`.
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
  `geometry-edited-after-layout`, `missing-glyphs`) and a per-metric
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

Not covered: browser painted-output comparison (the Node comparison is in
`test/measure-text-metrics.test.ts`). Text that must fit a budget is repaired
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
`text-overlap` and `small-text` checks and returns a versioned JSON report:
stable problem keys, object IDs, optional `file:line` (via `locations` or
`mob._source`), time, frame, camera-space bounds, thresholds and evidence.
Intentional overlaps and scoped suppressions appear under `suppressed`;
`crossing` and `covered` appear under `skipped` with reasons. Objects that could
not be checked (transparent, behind the camera, partly unprojectable, no em size)
are listed under `skippedItems` with a reason. Transparent text is skipped, not
treated as overlapping. `small-text` uses the em height projected through the
camera (so `.scale()`, zoom direction and perspective count). `cutTolerance` is
in units of an 8-high frame and scales with the visible frame. Under a moved
camera, cut text is a note (#172) and the report says so under `notes`.
`inspectScene` is also on the root export.
`snapshotFrame` + `runChecks` split measuring from checking, and
`reinspect(snapshot, corrections)` re-runs the checks as if translations had
been applied, leaving the scene untouched.

## Placement and the scene hook (#207)

`planPlacement(targets, { solver, fixed, camera, keepInFrame, safeArea, allowOverlap })`
measures the targets (camera space, Y-up, through a synced detached camera),
asks a solver for geometry, validates it, and returns **accepted geometry and
diagnostics without touching the scene**. `applyPlacement(plan)` then moves every
target or none.

* **Solver contract.** `PlacementSolver = (problem) => { ok: true, placements: [{ id, rect }] } | { ok: false, reason, detail? }`,
  a plain synchronous function over the structural `Rect` (min corner, camera
  space, Y-up). The built-in `stackingSolver({ axis, gap, align, order })` stacks
  the movable items in order, centered on their current union, and is the default.
  A Constrain-style solver (top-left, Y-down) is wrapped by converting with
  `toTopLeftYDown` / `fromTopLeftYDown`; nothing here imports it.
* **Validation (all errors reject the whole plan).** `unmeasurable`,
  `nested-targets` (a target inside another target's family would be written
  twice), `solver-failed`, `solver-threw`, `malformed-proposal`, `unknown-id`,
  `duplicate-id`, `fixed-item-moved`, `size-changed` (placement moves, never
  resizes), `non-finite`, `outside-frame`, `outside-safe-area`, `overlap`.
  Intentional overlaps (`allowOverlap`) are kept as `note` diagnostics.
* **Result.** `accepted` (id, `from`, `to`, `delta`), `layout`, `before` / `after`
  inspection reports (`after` is `reinspect` of the proposal), `stamp`, and
  deeply frozen data. Same scene state and options give the same plan.
* **Apply.** Refuses a rejected plan (`plan-rejected`) and a stale one
  (`stale-measurement`: an object moved since it was measured). It computes every
  world-space move first (`unprojectable` if one has none) and rolls back the
  point data of the whole family if any move throws (`apply-failed`).

### Evaluation order

A frame is produced in this order: object updaters (`update(dt)`), camera
effects, media layers and function tracks, **the placement hook**, other
observers and recorders, then drawing. `attachPlacementHook(scene, { targets, solver, ... })`
registers a scene observer with a negative `priority` (new, optional field on
`SceneObserver`; default 0, ties keep attach order) so recorders attached
earlier still see placed geometry. Each evaluation measures once, writes each
target once and never recurses: a re-entrant call returns the last result.

* `targets` may be a function, re-evaluated each frame, so attach, detach,
  replace, remove and reparent are just changes to the list; targets that left
  the scene are dropped from that frame's problem with a `target-not-in-scene`
  note.
* `pause()` / `resume()` stop and start evaluation; `freeze()` stops solving but
  holds the last accepted rects every frame; `unfreeze()`; `detach()` removes the
  observer and is idempotent; `evaluate()` runs once now.
* **Failure.** A rejected plan or a failed apply restores the last valid
  geometry (outcome `retained`) and reports `affected` IDs in the result and
  `onResult`; with nothing valid yet the objects are left as the animation made
  them (`unplaced`).
* The hook writes absolute geometry each frame, so animations that assign state
  every frame are unaffected and sequential, seeked and segmented runs agree;
  an updater that integrates motion incrementally sees the placed position as
  its input.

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
`progress: false` (CJK has no spaces to wrap at). `buildReflowedText(result)` builds the
`Text`. Fit is judged on ink extents, so a width fit that overflows vertically
is rejected and the next strategy runs. Measurements carry `provisional`.

## Motion checks (#206)

`inspectMotion(scene, { sampling, range, exempt, thresholds })` runs a scene
without drawing and checks the frames between keyframes. It measures the live
scene from an observer that runs after updaters, tracks and placement hooks, so
IDs are stable and nothing is copied or written.

* **Sampling.** `{ mode: "exact" }` (default, every frame), `stride`, `interval`,
  or `times`; `range: { from, to }`. `proof.everyFrame` says whether all frames
  in the range were measured and `proof.clearanceProven` that none showed a
  problem; the `note` always states that time between rendered frames is not
  proven, and that sampling cannot prove clearance.
* **Layout checks per sample** (`cut`, `off-screen`, `text-overlap`,
  `small-text`) aggregate into one `MotionProblem` per key with `first`, `last`
  and `worst` occurrences (time, frame, camera-space bounds, magnitude), the IDs,
  the number of `samples` and `occurrences`, and `transient` (it began after the
  first sample and ended before the last: clean endpoints, bad middle).
* **Temporal checks** over consecutive frames: `abrupt-move` (a jump above a
  fraction of the visible frame width), `jitter` (consecutive direction
  reversals above a small amplitude), `side-flip` (two nearby objects swapping
  sides repeatedly). They need consecutive frames; with a sparse sampling the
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
* Not covered yet: `crossing` and `covered` (#172) and so occlusion; they are
  listed under `skipped`.
