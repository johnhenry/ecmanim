---
title: "Manim helper methods"
description: "Small Manim CE and ManimGL helpers on mobjects, updaters, matrices, tables, Tex parts, number lines, axes, the complex plane and bar charts, with what each one does and where it differs from manim."
---

# Manim helper methods

Helpers ported from Manim CE and ManimGL so a manim scene needs fewer rewrites. They are
part of the manim parity work tracked in
[#114](https://github.com/johnhenry/ecmanim/issues/114). Everything here is exported from
`@johnhenry/ecmanim`; names are the camelCase form of the manim name.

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
