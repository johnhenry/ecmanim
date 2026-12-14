# Measurement, bounds, spaces, safe areas and frame inspection

Epic [#200](https://github.com/johnhenry/ecmanim/issues/200). Everything here is
isomorphic, read-only, and independent of any layout solver. Results are
frozen snapshots with stable IDs, so a tool can hold one, compare it with a
later sample, and propose a correction without touching the scene.

```ts
import {
  measureText, measureBounds, measureAnchors, createSpaceConverter,
  resolveSafeAreas, checkPlacement, inspectFrame, snapshotFrame, reinspect,
  toTopLeftYDown, SPACES, SAFE_AREA_PRESETS,
} from "@johnhenry/ecmanim";
```

## Geometry contract

`Point<T>`, `Size<T>`, `Rect<T>` and `Insets<T>` are structural
(`{ x, y }`, `{ width, height }`, `Rect = Point & Size`), the same shape
Constrain and Window Algebra use, so no shared dependency is needed. A bare
`Rect` does not say where its numbers live, so every measurement carries a
`Stamp`: `id`, `space`, `units`, `origin`, `yAxis`, `anchor`, `time`, `frame`.

| Space | Units | Origin | +y | Meaning |
|---|---|---|---|---|
| `local` | scene | object anchor | up | offsets from an object's anchor (translation only) |
| `world` | scene | scene origin | up | the scene plane (z = 0 unless a depth is given) |
| `camera` | scene | view center | up | what the viewer sees: pan, zoom, roll, perspective applied |
| `output` | px | top-left | down | rendered pixels, fractional, never rounded |

* A `Rect`'s `x`/`y` is its **minimum corner** in its own space's axes. In a
  Y-up space `y` is the bottom edge; in output pixels `y` is the top edge.
* Convert to a top-left, Y-down rectangle with
  `toTopLeftYDown(rect, frame)` (`frame` is the Y-up rect that becomes the
  origin region, e.g. `{ x: -7.111, y: -4, width: 14.222, height: 8 }`).
  `fromTopLeftYDown` is its inverse.
* Measurements are deeply frozen. IDs are `Name#n` from the mobject's own ID
  and stay the same across samples. Re-measure after a change; never mutate.
* Note that `Camera.zoom` > 1 shows MORE of the world (it zooms out).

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

Not covered: browser painted-output comparison (the Node comparison is in
`test/measure-text-metrics.test.ts`), and math (`MathTex`) fallback metrics.

## Bounds and anchors (#202)

`getBoundingBox()` is unchanged. `measureBounds(mob, { camera, clearance, clip })`
adds `geometry` (control-point box, same as `getBoundingBox`), `ink` (true curve
extents of visible members), `stroke`, `effects`, `collision` (effects plus
clearance) and `projected` (output pixels: painted and ink envelopes, on-screen
part, visible fraction, unprojectable count). Hidden members are excluded from
ink, a child reachable twice is counted once, and every approximation (miter
joins, effect spill, partially drawn paths, clip rectangles, 3D stroke scale) is
listed under `approximations`.

`measureAnchors(mob, { basis, samples })` returns center, edges, corners,
path start/end, centroid and evenly sampled path points in world space.
Undefined anchors (empty mobject, no path) are listed with reasons.

## Spaces (#203)

`createSpaceConverter(camera, { fixedInFrame })` converts points, directions and
rectangles between `local`, `world`, `camera` and `output`. Forward conversion
calls `camera.toPixel`; inverses are solved against it, so rolled, zoomed,
shifted, mapping and 3D cameras agree with the renderer.

* `worldToOutput` reports `behind-camera`, `near-plane` or `non-finite`
  instead of a bogus point.
* `outputToWorld(px, { z })` returns a point; without a plane under a 3D
  camera it returns a `ray`; an edge-on plane returns a `ray` with reason
  `plane-edge-on`; a singular camera returns `unsupported`.
* `convertRect` returns both the enclosing `envelope` and the exact `quad`,
  with `exact: true` only when no rotation or perspective bends it.
* Fixed-in-frame overlays use the renderer's flat frame mapping.

Round-trip fixtures: `test/fixtures/measure-spaces-roundtrip.json`.

## Safe areas and exclusion zones (#204)

`resolveSafeAreas(frame, spec, exclusions, time)` resolves named `frame`,
`title`, `action` and `caption` regions (asymmetric insets in `fraction`,
`scene` or `px` units, or an explicit rect) in camera space, then subtracts
active exclusion zones from the action region to give `usable` rectangles.
Zones can be static, time-windowed (`from` / `to`), moving (`keyframes`),
expanded, `include` or `exclude`, and may list content IDs allowed to overlap
(`allowOverlap`). Invalid, empty or out-of-frame inputs produce diagnostics, not
guesses. `checkPlacement(rect, areas, { contentId })` reports partial
off-screen, region containment and collisions (shared edges do not collide).
Presets are versioned (`broadcast-90-93@1`, `vertical-social@1`,
`square-feed@1`); the social numbers are approximate defaults, override them
for a specific platform.

## Inspection (#172)

`inspectFrame(mobjects, { camera, time, frameIndex })` runs `cut`, `off-screen`,
`text-overlap` and `small-text` checks and returns a versioned JSON report:
stable problem keys, object IDs, optional `file:line` (via `locations` or
`mob._source`), time, frame, camera-space bounds, thresholds and evidence.
Intentional overlaps and scoped suppressions appear under `suppressed`;
`crossing` and `covered` appear under `skipped` with reasons.
`snapshotFrame` + `runChecks` split measuring from checking, and
`reinspect(snapshot, corrections)` re-runs the checks as if translations had
been applied, leaving the scene untouched.
