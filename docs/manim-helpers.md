---
title: "Manim helper methods"
description: "Small Manim CE and ManimGL helpers on mobjects, updaters, matrices, tables, Tex parts, number lines, axes, the complex plane and bar charts, plus colour conversions, scene z-order, 3D camera accessors, fixInFrame, withConfig, Code line-number offsets and odeSolutionPoints, with what each one does and where it differs from manim."
---

# Manim helper methods

Helpers ported from Manim CE and ManimGL so a manim scene needs fewer rewrites. They are
part of the manim parity work tracked in
[#114](https://github.com/johnhenry/ecmanim/issues/114). Everything here is exported from
`@johnhenry/ecmanim`, except `withConfig`, which is in `@johnhenry/ecmanim/node` with the
rest of the config API; names are the camelCase form of the manim name.

## Mobject getters

| Method | Returns |
|---|---|
| `getCriticalPoint(direction)`, `getEdgeCenter(direction)` | The bounding-box point picked per axis by the sign of `direction` (minimum, centre or maximum). Same result as `getBoundaryPoint`. |
| `getZenith()`, `getNadir()` | The centres of the bounding box's +z and -z faces. |
| `getNumPoints()`, `hasPoints()`, `hasNoPoints()` | The mobject's own points (a group has none of its own). |
| `familyMembersWithPoints()` | The family members that have points. |
| `nonemptySubmobjects()` | The direct submobjects that have points or submobjects. |
| `getFillColor()`, `getFillOpacity()` | The fill of this `VMobject` (not its family). Colours are copies. |
| `getStrokeColor(background)`, `getStrokeWidth(background)`, `getStrokeOpacity(background)` | The stroke, or the background stroke when `background` is true. The width is never negative. |
| `getStyle()` | `fillColor`, `fillOpacity`, `strokeColor`, `strokeWidth`, `strokeOpacity`, the three `backgroundStroke*` values, `sheenFactor` and `sheenDirection`. |

`setStyle` takes the first five keys of `getStyle()`, so this copies fill and stroke from
one mobject to another:

```ts
b.setStyle({ ...a.getStyle(), family: false });
```

## Updaters

```ts
import { alwaysShift, alwaysRotate, Square, RIGHT, PI } from "@johnhenry/ecmanim";

const square = alwaysShift(new Square(), RIGHT, 0.5); // 0.5 units per second
alwaysRotate(square, PI / 4);                         // 45 degrees per second
```

- `alwaysShift(mobject, direction = RIGHT, rate = 0.1)` moves the mobject along the
  normalized `direction` at `rate` units per second.
- `alwaysRotate(mobject, rate = 20 degrees, { axis, aboutPoint })` rotates it at `rate`
  radians per second.
- `addUpdater(fn, { index, callUpdater })`: `index` inserts the updater at that position
  instead of appending it; `callUpdater: true` also runs it once straight away with
  `dt = 0`.

Both helpers add an ordinary `dt` updater and return the mobject. Remove it with
`clearUpdaters()`.

## Animations and paths

- `GrowArrow(arrow)` grows an arrow, tip included, out of its start point. It is a
  `GrowFromPoint` and takes the same options.
- The path functions that `Transform`'s `pathFunc` option takes are exported:
  `straightPath()`, `pathAlongArc(angle, axis)`, `clockwisePath()`,
  `counterclockwisePath()`, `pathAlongCircles(angle, circlesCenters, axis)` and
  `spiralPath(angle, axis)`.

## Matrix and Table

- `Matrix.getRow(i)` and `Matrix.getColumn(j)` return one row or column (0-based) as a
  `VGroup`, and throw a `RangeError` when out of range. `Matrix.setRowColors(...colors)`
  colours row `i` with `colors[i]`, as `setColumnColors` does for columns.
- `Table.setRowColors(...colors)` and `Table.setColumnColors(...colors)` colour whole
  rows and columns, labels included.
- `Table.getLabels()` returns the top-left entry (if one was given), then the column
  labels, then the row labels. `Table.getEntriesWithoutLabels()` returns the body
  entries; `getEntriesWithoutLabels([row, col])` returns one of them, counted from 1
  within the body.

## Tex parts

`getPartsByTex`, `getPartByTex`, `setColorByTex` and `setOpacityByTex` take a substring
(as before), a `RegExp` tested against each part's TeX source, or an array of either:

```ts
const eq = new MathTex("x^2", "+", "y^2", "=", "z^2");
eq.setColorByTex(/\^2$/, YELLOW);   // the three squares
eq.setColorByTex(["+", "="], GREY); // either operator
```

A part is one of the strings the `MathTex` was built from, so a selector picks whole
parts. Selecting a span inside one string is not supported.

`TexText` is ManimGL's name for the text-mode class and is the same class as `Tex`.

## NumberLine

| Method | Does |
|---|---|
| `getTickMarks()` | Returns the tick group built at construction. |
| `getTick(x, size)` | Builds a tick at `x`, perpendicular to the line as it is now. Not added. |
| `getNumberMobject(x)`, `getNumberMobjects(...xs)` | Build labels placed as `includeNumbers` places them. Not added. |
| `addNumbers(xValues, { excluding })` | Builds the labels and adds them, replacing earlier ones. |
| `getUnitVector()` | The world-space step for one unit along the line as it is now. |
| `rotateAboutNumber(x, angle, axis)`, `rotateAboutZero(angle, axis)` | Rotate the line about the point for a number. |

Labels are still placed below a horizontal line; they do not follow CE's `labelDirection`
on a rotated line.

## Axes

- `plotDerivativeGraph(graph, config)` plots the derivative of a plot or function, in
  CE's green unless `config.color` says otherwise.
- `plotAntiderivativeGraph(graph, { yIntercept = 0, samples = 50, ...config })` plots
  `yIntercept` plus the integral from 0 to x, by the trapezoid rule over `samples`
  points, as CE does.
- `getTangentLine(x, graph, { length = 5, color })` returns a line centred on the graph
  at `x`, at the tangent's on-screen angle.

**Difference from CE:** `plotDerivativeGraph` plots the derivative in data space, so it is
the true dy/dx. CE derives it from the on-screen tangent angle, which gives a different
curve when the x and y unit sizes differ.

## ComplexPlane

`getCoordinateLabels(...numbers)` returns the labels `addCoordinates(...numbers)` would
add, without adding them. `getDefaultCoordinateValues()` returns the values used when no
numbers are given: the real axis's ticks, then the imaginary axis's non-zero ticks.

## BarChart

`changeBarValues(values, { updateColors = true })` reshapes the existing bars when the
number of values is unchanged, so references to the bars stay valid and
`chart.animate.changeBarValues(values)` interpolates the heights. `updateColors`
re-applies `barColors`. A different number of values rebuilds the bar group.

## Colour: HSL, invert, integer, contrast

```js
import { Color, interpolateColorByHsl } from "@johnhenry/ecmanim";

const c = Color.parse("#336699");
c.toHsl();                      // [0.5833, 0.5, 0.4], each channel in [0, 1]
Color.fromHsl(0.5833, 0.5, 0.4); // back to #336699; an optional 4th argument is alpha
c.invert();                     // RGB complement, alpha kept; invert(true) inverts alpha too
c.toInteger();                  // 0x336699 (alpha dropped)
c.contrasting();                // white on a dark colour, black on a light one
c.contrasting(0.4, "#eee", "#111"); // threshold, light and dark choices

interpolateColorByHsl("#ff0000", "#0000ff", 0.5); // #00ff00
```

`contrasting()` compares the luminance `0.2126 r + 0.7152 g + 0.0722 b` with
the threshold (default 0.5), as Manim Community's `ManimColor.contrasting`
does. `interpolateColorByHsl` moves hue, saturation and lightness linearly, as
ManimGL's `interpolate_color_by_hsl` does, so the hue does not take the shorter
way round the colour wheel; `Color.lerp` and `interpolateColor` stay in RGB.

## 3D camera accessors

`ThreeDCamera` keeps `phi`, `theta`, `gamma`, `zoom` and `focalDistance` as
plain fields. The manim-style accessors read and write the same fields, so
ported code runs unchanged. Angles are radians.

```js
import { ThreeDScene, DEGREES } from "@johnhenry/ecmanim";

class Demo extends ThreeDScene {
  async construct() {
    this.setCameraOrientation({ phi: 70 * DEGREES, theta: -45 * DEGREES });
    this.camera.getPhi();                       // 70 * DEGREES
    this.camera.setZoom(1.5).setFocalDistance(12);
    this.camera.incrementTheta(10 * DEGREES);   // ManimGL's increment_theta
  }
}
```

Getters and setters: `getPhi`/`setPhi`, `getTheta`/`setTheta`,
`getGamma`/`setGamma`, `getZoom`/`setZoom`,
`getFocalDistance`/`setFocalDistance`. Increments: `incrementTheta`,
`incrementPhi`, `incrementGamma`. The setters change the camera at once; to
animate a camera move use `moveCamera()`.

## `fixInFrame()` on a mobject

ManimGL's `mob.fix_in_frame()` keeps a mobject in screen space while the 3D
camera moves. `fixInFrame()` sets the flag that
`ThreeDScene.addFixedInFrameMobjects()` sets, without adding the mobject to a
scene:

```js
const title = new Text("Orbit").toEdge(UP).fixInFrame();
this.add(title);          // stays put while the camera orbits
title.unfixFromFrame();   // back to a normal 3D mobject
title.isFixedInFrame();   // false
```

Both calls apply to the mobject and all its submobjects. The flag is read by
the Canvas renderer's 3D z-buffer path only, the same as
`addFixedInFrameMobjects`: a 2D camera, a 3D camera with `disableZBuffer`, and
the Three/WebGL renderer draw the mobject through the camera as usual.

## Scene z-order and mobject accessors

A scene draws `scene.mobjects` in list order, later ones on top. These methods
reorder or query that list; all return the scene except the two accessors.

```js
this.bringToFront(a, b);     // a and b drawn last, b on top (one mobject worked before; several is new)
this.bringToBack(grid);      // grid drawn first, under everything
this.removeAllExcept(title); // clear the scene, keep title
this.replace(oldDot, newDot); // newDot takes oldDot's place in the draw order

this.getTopLevelMobjects();      // scene mobjects not nested inside another scene mobject
this.getMobjectFamilyMembers();  // every scene mobject and submobject, each once
```

`replace()` looks through the scene's mobjects and then their submobjects, and
throws if the old mobject is not found. It does not move or restyle the new
mobject (that is `Mobject.replace`). `remove()`, and so `bringToFront` and
`bringToBack`, act on top-level scene mobjects only: unlike Manim Community
they do not pull a mobject out of a group that holds it.

## `withConfig(overrides, fn)`

Manim's `tempconfig`: run a function with some config values changed, then put
the process-wide `config` back as it was.

```js
import { render, withConfig } from "@johnhenry/ecmanim/node";

await withConfig({ quality: "low", background: "#0d1117" }, () =>
  render(MyScene, { output: "preview.mp4" }));
// config is restored here, also if render() threw
```

- Returns what `fn` returns. With an async `fn`, the restore happens when its
  promise settles.
- Names may be snake_case or camelCase, and a `quality` preset expands to
  dimensions and fps unless the overrides set those, as in a
  [config file](cli.md#config-file-format).
- Changes `fn` makes to `config` itself are undone as well.
- `config` is one shared object, so two overlapping async `withConfig()` calls
  see each other's values. Run them one after the other, or pass per-call
  options to `render()` instead.

## `Code` line numbers from an offset

`lineNumbersFrom` (manim's `line_numbers_from`) sets the number shown beside
the first line, for an excerpt from the middle of a file. The default is 1.

```js
new Code(excerpt, { language: "ts", lineNumbersFrom: 120 }); // 120, 121, 122, ...
```

It has no effect with `lineNumbers: false`. `setCode()` and the edit
animations keep the offset.

## `odeSolutionPoints`

ManimGL's `ode_solution_points`: sample the solution of
`dstate/dt = func(state)` from a starting state. It returns the state at
`t = 0, dt, 2dt, ...` for every `t < time`.

```js
import { odeSolutionPoints, VMobject } from "@johnhenry/ecmanim";

const lorenz = ([x, y, z]) => [10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z];
const points = odeSolutionPoints(lorenz, [10, 10, 10], 10, 0.01); // 1000 points
const curve = new VMobject().setPointsAsCorners(points);
```

The state may have any length. It is a pure function, so a curve built from it
is the same on every run and at any seek position. Integration is fixed-step
4th-order Runge-Kutta with step `dt` (default 0.01); ManimGL uses SciPy's
adaptive RK45, so the two agree to solver accuracy, not bit for bit.
