---
title: Measurement, bounds, spaces, safe areas and frame inspection
description: Read-only measurement of text and objects, coordinate spaces, safe areas and the frame inspector in @johnhenry/ecmanim/measure.
---

# Measurement, bounds, spaces, safe areas and frame inspection

Part of epic [#200](https://github.com/johnhenry/ecmanim/issues/200). Everything on this page is
isomorphic, read-only and independent of any layout solver. Results are frozen
snapshots with stable IDs, so a tool can hold one, compare it with a later
sample and propose a correction without touching the scene.

Related pages: [Placement, reflow and motion checks](placement.md) (the part that
changes the scene), [Native versus constrained placement](measurement-comparison.md)
(recorded numbers), [CLI reference](cli.md) (`ecmanim inspect`) and the
[Studio guide](authoring-studio.md) (corrections in the overlay).

## Find what you need

| I want to... | Go to |
|---|---|
| Know how big a piece of text really is | [Text metrics](#text-metrics) |
| Get the box, edges or anchors of an object | [Bounds and anchors](#bounds-and-anchors) |
| Convert between scene, camera and pixel coordinates | [Spaces](#spaces) |
| Keep content inside a safe area or away from a logo | [Safe areas and exclusion zones](#safe-areas-and-exclusion-zones) |
| Find cut-off, overlapping, crossing or covered content | [Inspection](#inspection), [`ecmanim inspect`](#ecmanim-inspect) |
| Stop labels overlapping | [Placement and the scene hook](placement.md#placement-and-the-scene-hook) |
| Make text fit a width or height | [Text reflow](placement.md#text-reflow) |
| Catch problems that only happen mid-animation | [Motion checks](placement.md#motion-checks) |
| See whether a constraint solver beats native layout | [Native versus constrained placement](measurement-comparison.md) |
| Look up a geometry helper | [Helpers on `./measure`](#helpers-on-measure) |

## Imports

```ts
// Scene-facing entry points are on the root:
import { measureText, measureBounds, inspectScene } from "@johnhenry/ecmanim";
// Everything else (geometry vocabulary, spaces, safe areas, inspection) is a subpath:
import {
  measureAnchors, createSpaceConverter, resolveSafeAreas, frameSpecOf, checkPlacement,
  inspectFrame, snapshotFrame, reinspect, toTopLeftYDown, SPACES, SAFE_AREA_PRESETS,
} from "@johnhenry/ecmanim/measure";
```

A complete program (it runs as written; the test suite executes it):

<!-- runnable -->
```ts
import { Text } from "@johnhenry/ecmanim/node";
import { measureBounds } from "@johnhenry/ecmanim";
import { inspectFrame, resolveSafeAreas, SAFE_AREA_PRESETS, toTopLeftYDown } from "@johnhenry/ecmanim/measure";

const title = new Text("Title", { fontSize: 0.6 }).shift([0, 3, 0]);

const bounds = measureBounds(title);                       // frozen, stamped with its space
console.log(bounds.geometry.ok);                           // true

const frame = { width: 14.222, height: 8, pixelWidth: 1920, pixelHeight: 1080 };
const areas = resolveSafeAreas(frame, SAFE_AREA_PRESETS["broadcast-90-93@1"]);
console.log(areas.diagnostics.length);                     // 0

console.log(inspectFrame([title]).problems.length);        // 0: one label cannot overlap itself

const sceneFrame = { x: -7.111, y: -4, width: 14.222, height: 8 };
console.log(toTopLeftYDown({ x: -1, y: 3, width: 2, height: 1 }, sceneFrame).y);  // 0: top edge of the frame
```

Placement, reflow and motion checks (`planPlacement`, `applyPlacement`,
`attachPlacementHook`, `reflowText`, `inspectMotion` and everything around them)
are on `@johnhenry/ecmanim/measure` **only**, not the root, until their API
settles (the root export is additive-only). The generic helpers (`freezeDeep`,
`frameRect`, `expandRect`, `unionRects`, `makeStamp`, `Point`/`Size`/`Rect`/`Insets`,
...) are not on the root either: they are generic names, and keeping them on
`./measure` leaves the root free of them.

## Geometry contract

ecmanim follows the contract shared with [Constrain](https://github.com/johnhenry/constrain) and
[Window Algebra](https://github.com/johnhenry/window-algebra). The canonical statement is
[the shared contract page](https://github.com/johnhenry/constrain/blob/main/docs/shared-contract.md);
what follows is how ecmanim applies it (spaces, rect rule and failure shape), not a second copy of the rules.

* **Types.** `Point<T>`, `Size<T>`, `Rect<T>` (`Point & Size`), `Insets<T>` are
  structural. `CoordinateSpace = { name, units, origin, yAxis }` is the shared
  structural label; every stamp carries one as `space`.
* **Rect rule.** `Rect.x/y` is the **minimum-coordinate corner** in the rect's
  own space, `width, height >= 0`. In a Y-up space (`local`, `world`, `camera`)
  that is the **bottom-left** corner; in `frame` pixels (Y-down) it is the
  top-left. A scene rect is therefore not a top-left rect; convert with
  `toTopLeftYDown(rect, frame)` (see [Spaces](#spaces)).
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
is `conflict`. `categoryOf(reason)` returns `conflict` for a code not in the table, as in Constrain and Window Algebra. The table is checked against the vendored [`shared-contract.json`](./shared-contract.json), so a reason that other libraries also use carries the same category everywhere (`duplicate-id` and `limit-exceeded` are `conflict`).

| `category` | `reason` |
|---|---|
| `invalid` | `non-finite`, `malformed-proposal`, `size-changed`, `nested-targets`, `invalid-budget`, `min-font-size-required`, `local-origin-required`, `no-plane-given`, `no-depth-support`, `no-camera` |
| `missing` | `unknown-id`, `target-not-in-scene`, `stale-measurement`, `not-specified`, `unknown-target`, `stale-proposal`, `stale-history`, `nothing-to-accept`, `nothing-to-reset`, `nothing-to-undo`, `nothing-to-redo` |
| `conflict` | `solver-failed`, `plan-rejected`, `overlap`, `outside-frame`, `outside-safe-area`, `fixed-item-moved`, `reentrant`, `off-screen`, `behind-camera`, `near-plane`, `plane-not-reached`, `plane-edge-on`, `no-strategy-fit`, `rejected`, `iteration-limit`, `not-optional`, `no-compatible-proposal`, `duplicate-id`, `limit-exceeded` |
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

## Text metrics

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
with `reflowText` ([placement.md](placement.md#text-reflow)).

## Bounds and anchors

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

## Spaces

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

`createSpaceConverter` returns a `SpaceConverter`; `new SpaceConverter(camera, opts)`
is the same thing, and the class is exported for `instanceof` checks and type
annotations. A converter is bound to one camera snapshot: by default it works on a
detached copy of the camera with the renderer's `preRender()` sync applied
(`sync: false` uses the camera as it is). Options: `fixedInFrame`, `nearPlane`
(default `1e-3`, the renderer's own clamp) and `sync`.

| Member | What it does |
|---|---|
| `camera`, `fixedInFrame`, `fixedInFrameRequested`, `nearPlane` | The camera conversions run against, whether the flat fixed-in-frame mapping is in effect (asked for and honored by the renderer), whether it was asked for, and the near-plane clamp |
| `with(opts)` | A converter on the same camera with other options, for example `conv.with({ fixedInFrame: true })` |
| `visible` | `{ width, height }` of the frame the camera shows now, in scene units |
| `worldToFrame(p)`, `frameToWorld(px, { z, depth })` | World point to frame pixels and back (results as described above) |
| `worldToCamera(p)`, `cameraToWorld(p, { z, depth })` | The same through camera space |
| `frameToCamera(px)`, `cameraToFrame(p)` | Frame pixels to camera space and back; pure arithmetic, cannot fail |
| `localToWorld(local, origin)`, `worldToLocal(world, origin)` | An offset from `origin` to a world point and back; translation only |
| `worldDirectionToFrame(dir, at?)`, `frameDirectionToWorld(dir, at, { z })` | A direction at a point, or `null` where it has no image |
| `convertPoint`, `convertRect` | Any space to any space, by name |

Round-trip fixtures: `test/fixtures/measure-spaces-roundtrip.json`.

## Safe areas and exclusion zones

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

## Inspection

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
camera, cut text is a note and the report says so under `notes`.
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
                [--storyboard dir]
```

Runs the scene with no encoding (`inspectMotion`) and prints one block per
problem, repeated findings folded into first/last/worst, naming objects by
`mob.name` (else the class and numeric ID) and by the `file:line` of the
call that first showed them. Default sampling is the settled state at the
end of every play, wait and moveCamera (`{ mode: "segments" }`); `-t` takes scene times and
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

### Storyboards

`ecmanim inspect scene.ts --storyboard out/` writes contact sheets of the frames
the report describes: `out/storyboard-01.png` and so on, six tiles to a sheet,
each tile 960 by 540 with a caption strip, `#idx t=1.50 file:line`. Every sheet
is the same size however many frames it holds (2912 by 1184 with the default
layout), so each one costs a vision model the same.

Which frames: the last frame of every play(), wait() and moveCamera(), with a frame left out
when its pixels equal those of the frame before it (the end of a still wait);
with `-t`, exactly the frames at those times, none left out. With `--from` and
`--to` (or `renderStoryboard`'s `window: { from, to }`), only the frames whose
time is inside the window, ends included. `idx` is the number of the play() or
wait(), as `-n` counts them, and `file:line` is its call. The moveCamera() calls
of a 3D scene have numbers of their own, `camera #0` and so on; in the report's
`segments` they have `kind: "move"`.

Each problem the report saw at a frame is boxed in red there, one box per
measured rectangle, tagged with the problem's number: its place in the report,
from 1, so box 2 is the second problem of the text report and `problems[1]` of
the JSON. The report itself is unchanged by `--storyboard`; stderr lists the
numbers with each problem's `key` and the tiles it is on. A picture equal to the
one before is kept when it shows a problem that one did not. A problem whose
rectangle is off the picture is marked at the edge.

From code, in three steps that are each usable alone:

```js
import { inspectMotion, segmentEnds, storyboardFrames } from "@johnhenry/ecmanim/measure";
import { renderStoryboard, contactSheets, contactSheetLayout, storyboardCaption } from "@johnhenry/ecmanim/node";

const report = await inspectMotion(MyScene, { sampling: { mode: "segments" }, allOccurrences: true });
const board = await renderStoryboard(MyScene, report);
board.sheets.forEach((sheet, i) => writeFileSync(`storyboard-${i + 1}.png`, sheet.png));
```

| Export | From | What it does |
|---|---|---|
| `segmentEnds(segments, sceneDuration?, lastFrame?)` | `./measure` | A report's `segments` record where each play(), wait() or moveCamera() starts. This returns where each ends: `{ index, kind, time, frame, frames, source, animations }`, the end being the next segment's start, or `sceneDuration` for the last. Without a duration the last segment is left out. `frames` is 0, and `frame` null, for a segment that produced no frame |
| `storyboardFrames(report, window?)` | `./measure` | `{ explicit, frames }`: the frames a storyboard of the report shows, each `{ index, frame, time, source }`. `explicit` is true when the report sampled `times`. `window` (`{ from?, to? }`, seconds) keeps only the frames inside it |
| `problemsAtFrame(report, frame)` | `./measure` | The problems the report saw at a frame: `[{ number, key, check, severity, bounds }]`, `number` being the place in `report.problems` from 1 |
| `renderStoryboard(scene, report, options?)` | `./node` | Runs the scene once more at the report's fps, draws only those frames and tiles them. Resolves to `{ sheets, frames, fps, pixelWidth, pixelHeight }`; every entry of `frames` has its `caption`, its `sheet` and `tile` (the rectangle it occupies), or `dropped: "identical"`. Options are `render()`'s, plus `sheet` (the layout below), `dropIdentical`, `window`, and `marks: false` for the pictures without boxes. Each entry's `problems` lists what the report saw there. Without `allOccurrences` in the report a problem is boxed only at its first, last and worst frames. Renders at the tile size unless a size or quality is given. Writes no files |
| `contactSheets(frames, options?)` | `./node` | Tiles any RGBA frames, `{ data, width, height, caption?, boxes? }` (`boxes`: outlines in frame pixels, `{ x, y, width, height, label? }`), onto sheets and resolves to `[{ png, width, height, tiles }]`. A frame of another shape than the tile is fitted inside and centred. Options: `columns` (3), `rows` (2), `tileWidth` (960), `tileHeight` (540), `captionHeight` (40), `gap` (8), `background`, `captionColor`, `captionFontSize`, `captionFontFamily`, `boxColor`, and `raw: true` to get each sheet's pixels as `data` as well |
| `contactSheetLayout(count, options?)` | `./node` | The page size and tile rectangles `contactSheets` would use for `count` frames, without drawing |
| `storyboardCaption({ index, time, source, move?, threeD? })` | `./node` | The caption text, `#3 t=1.50 scenes/intro.ts:42` |

`contactSheets` and `renderStoryboard` draw with `@napi-rs/canvas`, an optional
dependency, and reject with the install command when it is missing. The other
five are pure.

A state that has no frame of its own (an `add()` after the last play() or
wait(), the report's `final` sample) is not drawn. A caption too long for its
tile loses the start of its path, not the line number. Captions are drawn in
a system sans-serif font unless `captionFontFamily` names one; on a machine
with no font at all they are blank.

#### Before and after

`ecmanim inspect scene.ts --storyboard out/ --before scene.old.ts` draws two
versions of a scene side by side, `out/before-after-01.png` and so on: a row for
each moment, the earlier version on the left, three rows to a sheet, captions
`before #3 t=1.50 ...` and `after #3 t=1.70 ...`.

A moment is the end of the play() or wait() call with the same index (the same for
moveCamera()), or with `-t` the same requested time. Adding or removing a call shifts the pairs after
it. A side that has no such frame is an empty tile captioned "no such frame". A
pair is left out when both pictures equal those of the pair before it.

A problem has the same number on both sides. A problem of the new version keeps
its place in the report; those only the earlier version has are numbered after
them. stderr says what became of each:

| | |
|---|---|
| `unresolved` | both versions have it |
| `resolved` | only the earlier one has it, and the new one was inspected at each moment it was seen at |
| `new` | only the new one has it, and the earlier one was inspected there |
| `unknown` | one version has it and the other was not inspected there, or the check was skipped or suppressed. The reason follows |

Like the report itself, `resolved` speaks for the sampled moments and not for the
frames between them.

Object ids such as `Text#12` are numbered per run, so problems are matched by the
check and the objects' names. An object without a `name` goes by its class; when
several problems then look alike they are matched by time and place, and the line
says so. stderr also lists the moments that come earlier or later than before,
and those where the camera shows another view, so that a moved object is not
mistaken for a moved camera.

```js
import { renderStoryboardComparison } from "@johnhenry/ecmanim/node";

const opts = { sampling: { mode: "segments" }, allOccurrences: true };
const { sheets, pairs, problems } = await renderStoryboardComparison(
  { scene: Draft, report: await inspectMotion(Draft, opts) },
  { scene: Fixed, report: await inspectMotion(Fixed, opts) },
);
```

| Export | From | What it does |
|---|---|---|
| `renderStoryboardComparison(before, after, options?)` | `./node` | Draws the pairs. Each side is `{ scene, report }`. Resolves to `{ sheets, pairs, problems }`; a pair has `before` and `after` (each with `frame`, `time`, `source`, `caption`, `tile`, `problems` and `camera`, or null), `sheet`, `samePicture`, `sameCamera` and `timeShift`. Options are `renderStoryboard`'s; `sheet.columns` is 2 and must be even, `sheet.rows` is 3 |
| `compareProblems(before, after)` | `./measure` | What became of each problem of two reports, without pictures: `[{ number, change, check, before, after, reason?, ambiguous? }]` |
| `storyboardPairs(before, after, window?)` | `./measure` | `{ explicit, pairs }`: which frames of two reports show the same moment |
| `comparedProblemsAtFrame(problems, side, frame)` | `./measure` | `problemsAtFrame` for one side of `compareProblems`' result, with its numbers |

#### 3D scenes

A storyboard of a 3D scene has the same pictures and boxes. The checks look at the places in the picture:
what is cut at the edge, text over text, text that is too small. They do not know what is in front of what,
so the caption of such a frame has `3D` after the time, its entry has `threeD: true`, and stderr names the
frames. Look at those pictures for hidden objects.

Structural fixtures for other libraries (for Constrain) live in
`test/fixtures/inspect/shared/inspect-cases.json`: camera-space rectangles by object
name and the problems ecmanim reports. `test/inspect-shared-fixtures.test.ts` pins it.

Source locations come from `Error().stack` at each segment start (`captureSources`).
They name the author's play(), wait() or moveCamera() call, not the line that constructed an
object, and an object added before the first play is credited to that play. A
stack that cannot be read (a minified bundle) gives `null`; nothing is invented.
`ecmanim plan --sources` (`toPlanIR(scene, { sources: true })`) adds the same
`source` and an `animations` list (`Create(Circle#3)`) to each plan segment;
without it the plan is unchanged.

## Helpers on `./measure`

Small geometry, camera and result helpers that the APIs above are built from. They
are exported from `@johnhenry/ecmanim/measure` so a solver, adapter or custom check
can reuse them. All rect helpers take the structural `Rect` (minimum-coordinate
corner plus size, see [Geometry contract](#geometry-contract)) and are pure.

**Building and reading results**

| Helper | What it does |
|---|---|
| `rectOk(rect)` | `{ ok: true, rect }` |
| `rectFail(reason, detail?, message?)` | `{ ok: false, reason, category, detail?, message? }`; `category` comes from `REASON_CATEGORY` |
| `rectResult(rect, reason, detail?)` | `rectOk(rect)` for a rect, else `rectFail(reason, detail)` |
| `rectValue(result)` | The rect of an ok result, else `null` |
| `mobjectId(mob)` | The stable `ClassName#n` ID built from the class and the object's own numeric ID |

**Rect arithmetic**

| Helper | What it does |
|---|---|
| `rectFromMinMax(minX, minY, maxX, maxY)` | Rect from two corners; swapped corners are tolerated |
| `rectFromPoints(points)` | Bounding rect of finite points, `null` for none |
| `rectRight(r)`, `rectMaxY(r)` | The largest x and the largest y (top edge in a Y-up space, bottom edge in a Y-down space) |
| `rectCenter(r)`, `rectCorners(r)` | Center point; four corners counter-clockwise from the minimum corner |
| `rectArea(r)`, `rectIsEmpty(r)` | Area (never negative); true for zero, negative or non-finite size |
| `intersectRects(a, b)` | Intersection, or `null`; touching edges give a zero-size rect |
| `overlapArea(a, b)` | Area of the intersection (0 when none) |
| `rectContains(outer, inner, eps?)` | True when `inner` lies inside `outer`; shared edges count as inside |
| `insetRect(r, insets, yAxis)` | Shrinks by per-side insets in physical terms (`"up"` for world and camera, `"down"` for frame pixels); negative insets expand; size is clamped at zero |
| `subtractRects(base, holes)` | Disjoint rects covering `base` minus the holes, sorted by y then x (how `resolveSafeAreas` builds `usable`) |
| `pointToTopLeftYDown(p, frame)` | Point version of `toTopLeftYDown` |
| `clipSegmentToRect(a, b, r)` | Liang-Barsky: the `[t0, t1]` part of a segment inside a box, or `null` |
| `pointInSubpathsEvenOdd(pt, subpaths)` | Even-odd point-in-polygon over several closed subpaths |
| `subpathsBounds(subpaths)` | Axis-aligned bounds of subpaths, `null` when empty |

**Cameras, zones, fonts and sources**

| Helper | What it does |
|---|---|
| `isThreeDCamera(camera)` | True for a 3D camera |
| `honorsFixedInFrame(camera)` | True only where the renderer draws `_fixedInFrame` objects in flat frame space (see [Spaces](#spaces)) |
| `cameraZoomFactor(camera)` | `camera.zoom` times the camera-effect zoom |
| `cameraIsMoved(camera)` | True when the camera is away from its default view (pan, zoom, roll, effects, frame, tilt) |
| `exclusionAt(zone, t)` | The resolved rect and active state of an exclusion zone at time `t` |
| `getFontReadiness()` | What the font layer looks like right now (readiness and shaping), independent of any one `Text` |
| `callerLocation(stack, cwd?)` | The first stack frame that is not ecmanim's own, as `path:line` |
| `describeAnimation(animation)` | `Create(Circle#3)`: the animation class and the ID of its target |
