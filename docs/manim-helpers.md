---
title: "Manim helper methods"
description: "Small Manim CE and ManimGL helpers on mobjects, updaters, matrices, tables, dot clouds, lines, arcs and circles, braces, boolean operations, 3D surfaces, VDict, Tex parts and templates, number lines, axes, the complex plane and bar charts, plus colour conversions, scene z-order, 3D camera accessors, fixInFrame, withConfig, Code line-number offsets and odeSolutionPoints, with what each one does and where it differs from manim."
---

# Manim helper methods

Helpers ported from Manim CE and ManimGL so a manim scene needs fewer rewrites. They are
part of the manim parity work tracked in
[#114](https://github.com/johnhenry/ecmanim/issues/114). Everything here is exported from
`@johnhenry/ecmanim`, except `withConfig`, which is in `@johnhenry/ecmanim/node` with the
rest of the config API; names are the camelCase form of the manim name.

## Arguments by name

Python's `Rotate(square, angle=PI, run_time=2)` is `new Rotate(square, PI, { runTime: 2 })`
here. The name works too, in one options object:

```ts
new Rotate(square, { angle: PI, runTime: 2 });
new ScaleInPlace(square, { scaleFactor: 2 });
square.rotate({ angle: PI / 4, axis: RIGHT }).scale({ scaleFactor: 0.5 }).toEdge(UP, { buff: 0.3 });
```

The same goes for `setX({ x })`, `setWidth({ width })` and `scaleToFitWidth({ width })`, also for
the other axes, `spaceOutSubmobjects({ factor })`, `roundCorners({ radius })`, `setAngle({ angle })` and
`setLength({ length })` of a line, `ChangeDecimalToValue(d, { targetNumber })` and
`CountInFrom(d, { sourceNumber })`. In these places, and in the number options of animations, a
value that is not a number, `NaN` included, is a `TypeError`. Points and directions are not checked.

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

`b.matchStyle(a)` does that and also copies the background stroke and the sheen. With
submobjects on both sides it pairs them up and matches each pair (the shorter list is
stretched over the longer, as CE's `make_even` does); `matchStyle(a, false)` styles only
`b` itself. `setCapStyle("butt" | "round" | "square")` sets how this mobject's stroke ends
are drawn (`getCapStyle()` reads it; the default is `"round"`), and
`setBackstroke(color = black, width = 3)` is ManimGL's short form of `setBackgroundStroke`.

| Method | Returns |
|---|---|
| `getStart()`, `getEnd()` | Copies of the mobject's own first and last points. Throws when it has no points of its own (a group), as manim does. `Line`, `Arc` and the other classes that already had these keep their own. |
| `getAllCorners()` | The eight corners of the bounding box, in ManimGL's order: the four with the lowest y first, and within those min-x min-z, min-x max-z, max-x min-z, max-x max-z. |
| `getBoundingBoxPoint(direction)` | ManimGL's name for `getCriticalPoint(direction)`. |
| `pfp(alpha)` | ManimGL's short name for `pointFromProportion(alpha)`. |
| `lengthOverDim(dim)` | The bounding-box size along axis 0, 1 or 2. |

## Mobject placement and sizing

Frame-relative helpers use the standard 14.222 x 8 frame unless given
`{ width, height }`, as `toEdge` does.

| Method | Does |
|---|---|
| `alignOnBorder(direction, buff = 0.5, frame)` | Moves the edge or corner in `direction` to `buff` inside that frame edge. Only the axes `direction` is non-zero on move. |
| `shiftOntoScreen({ buff = 0.5, frame })` | Moves the mobject back inside each frame edge it sticks out past. |
| `isOffScreen(frame)` | True when the bounding box is wholly outside the frame. |
| `spaceOutSubmobjects(factor = 1.5)` | Scales the mobject, then scales each direct submobject back, so they move apart at their own size. |
| `stretchAboutPoint(factor, dim, point)`, `stretchInPlace(factor, dim)` | `stretch` about a point, or about the centre. |
| `applyToFamily(fn)` | Calls `fn` on every family member that has points. |
| `applyFunctionToPosition(fn)`, `applyFunctionToSubmobjectPositions(fn)` | Moves the centre (or each direct submobject's centre) to `fn(centre)` without changing the shape. |
| `repeat(count)` | Repeats each family member's points `count` times; the drawing is the same. |
| `surround(mobject, { dimToMatch = 0, stretch = false, buff = 0.25 })` | `replace(mobject)`, then scales up so it is `buff` larger along `dimToMatch`. |
| `setDepth(d, stretch)` | As `setWidth`, along z. |
| `setMaxWidth(w)`, `setMaxHeight(h)`, `setMaxDepth(d)` | Shrinks to the limit if larger; otherwise does nothing. A second argument `true` stretches that axis only. |
| `setMinWidth(w)`, `setMinHeight(h)`, `setMinDepth(d)` | Grows to the limit if smaller. |
| `setShape(width, height, depth)` | Stretches to each size given; `null` leaves that axis alone. |
| `arrangeToFitWidth(width, aboutEdge)`, `arrangeToFitHeight`, `arrangeToFitDepth`, `arrangeToFitDim(length, dim, aboutEdge)` | Lays the direct submobjects out along one axis with equal gaps so the whole spans the length. The point at `aboutEdge` (default the centre) stays put. |
| `replicate(n)` | A group of `n` copies: a `VGroup` for a `VMobject`, otherwise a `Group`. |
| `getGrid(nRows, nCols, { height, width, groupByRows, groupByCols, buff, ... })` | That many copies laid out with `arrangeInGrid`. `groupByRows` / `groupByCols` return a group of row or column groups. |

`addBackgroundRectangle({ color, opacity = 0.75, buff })` puts a `BackgroundRectangle`
sized to the mobject behind its submobjects and keeps it in `backgroundRectangle`.
`addBackgroundRectangleToSubmobjects()` and
`addBackgroundRectangleToFamilyMembersWithPoints()` do that for each direct submobject, or
for each family member with points. The rectangle is a submobject, and submobjects are
drawn after their parent, so on a mobject that draws something itself (a shape with points,
raster text) the rectangle covers it. Manim has the same limit. Use it on groups, `MathTex`
and vector `Text`.

`arrangeInGrid` (and `getGrid`) take CE's placement options:

- `flowOrder`: any of `"rd"` (default), `"dr"`, `"ld"`, `"dl"`, `"ru"`, `"ur"`, `"lu"`, `"ul"`.
  The first letter is the direction filled first.
- `cellAlignment`: a direction such as `UL`, the side or corner of its cell each member
  sits at (default centred).
- `colAlignments` (`"l"`, `"c"`, `"r"`, one letter per column from the left) and
  `rowAlignments` (`"u"`, `"c"`, `"d"`, one letter per row from the top). They win over
  `cellAlignment`, and their length sets the number of columns or rows when that is not
  given. A length that does not match throws a `RangeError`.

```js
labels.arrangeInGrid({ colAlignments: "rl", buff: 0.3 }); // two columns that meet in the middle
```

Each column is as wide as its widest member and each row as tall as its tallest, as in CE.
`colWidths` and `rowHeights` override that and set the number of columns or rows when it is
not given. Too few cells for the members throws a `RangeError`. `uniformCells: true` gives
every cell the width of the widest member and the height of the tallest one, which is how
grids were laid out before.

Differences from manim: the grid is centred on the origin, not on where the group was.
`getGrid`'s `width` sets the width (ManimGL sets the height there),
and `arrangeToFitDim` returns the mobject when it has fewer than two submobjects.

### `putStartAndEndOn(start, end)`

Works on every mobject with points of its own: it is scaled, turned and moved, submobjects
included, so that its first point is on `start` and its last on `end`. A closed shape is only
moved to `start`, as in CE, and a group or a 3D solid throws. Three classes have their own:

- `Line` is laid between the two points. One built with `pathArc` keeps its curve, as in CE;
  for a straight one use `setPointsByEnds(start, end)`. Tips move along at their own size.
- `Arrow`, `Vector` and `DoubleArrow` put the start and the tip point exactly on the two
  points: the tip moves along at its own size, and `buff` is not applied again.
- `DashedLine` lays its dashes again, as many as before.

## Line, Arc and Circle

| `Line` method | Does |
|---|---|
| `getVector()`, `getSlope()` | From start to end; rise over run. |
| `getProjection(point)` | The nearest point on the endless line through the two ends. |
| `setAngle(angle, { aboutPoint })` | Turns the line to `angle` radians, around its start by default. |
| `setLength(length)` | Moves both ends so the line has that length; the middle stays. The tips of a straight arrow keep their size. |
| `setPointsByEnds(start, end, { buff = 0, pathArc = 0 })` | Lays the line again between two points or mobjects. A mobject counts from the point of its outline that is furthest towards the other end, or from the middle of a side that faces it squarely; over the 5 degrees beyond that the point moves on to the corner, so that it does not jump when something turns or slides past. The gap between two points of a star counts as a side too. In a group, the line starts on the part that is nearest to the other end, and changes from one to the next when the direction passes the middle; only when both are equally near does it start in the middle between them. CE takes the furthest anchor, which on a circle is one of eight points, and a corner when a side faces the other end. |

| `Arc` method (also `Circle`, `Dot`, `ArcBetweenPoints`) | Does |
|---|---|
| `getArcCenter()`, `getRadius()` | The centre and radius of the arc as it is now. The fields `arcCenter` and `radius` keep what it was built with. |
| `getStartAngle()`, `getStopAngle()` | Where it starts and ends, as angles around the centre from 0 to 2π. CE has the second as `stop_angle()`; the names are ManimGL's. |
| `moveArcCenterTo(point)` | Moves the arc so its centre is on `point`. |

| `Circle` method | Does |
|---|---|
| `pointAtAngle(angle)` | The point in that direction from the centre. After `rotate()` it is still the direction on screen, as in ManimGL; CE counts from the point the circle starts at. |
| `surround(mobject, { bufferFactor = 1.2 })` | Goes around the mobject's bounding box: `bufferFactor` times the box's diagonal wide. `buff` adds a length instead, and `stretch: true` makes an ellipse with the box's proportions. |
| `Circle.fromThreePoints(p1, p2, p3, config)` | The circle through three points. Throws a `RangeError` when they are on one line. |

| Tips, on any `Line` or `Arc` | Does |
|---|---|
| `addTip({ tip, tipShape, tipLength, tipWidth, atStart })` | On every `TipableVMobject`: `Line`, `Arc` and what extends them. A tip at the end, or at the start with `atStart`, in the stroke's colour and 0.35 long. The whole stays as long as it was: the line stops at the back of the tip. A tip that is already there is replaced (CE adds a second one). |
| `addBothTips({ tipShape, tipLength, tipWidth })` | One at each end. |
| `hasTip()`, `hasStartTip()`, `getTip()`, `getTips()` | What there is. `getTip()` throws when there is none. |
| `popTips()` | Takes the tips off and returns them in a group; the line then runs to where their points were. |
| `resetEndpointsBasedOnTip(tip, atStart)` | Cuts the line back to the base of a tip you placed yourself. |

With a tip, `getEnd()` and `getStart()` are the point of that tip.

What a tip looks like is its `tipShape`, a class:
`new Arrow(LEFT, RIGHT, { tipShape: StealthTip })`.

| `tipShape` | |
|---|---|
| `ArrowTriangleFilledTip`, `ArrowTriangleTip` | A triangle, filled (the default) or as an outline |
| `ArrowCircleFilledTip`, `ArrowCircleTip` | A circle, filled or as an outline |
| `ArrowSquareFilledTip`, `ArrowSquareTip` | A square, filled or as an outline |
| `StealthTip` | A narrow kite |

Each also works alone: `new StealthTip({ tipLength: 0.5 })` points to the right.

The dashes of a `DashedLine` are `dashLength` long (default 0.05, as in CE), or a little less, so
a long line has more of them than a short one. `numDashes: 15` gives the look up to 0.28: that many dashes, however
long the line is.

```ts
const curve = new Line(LEFT, RIGHT, { pathArc: PI / 2 }).addTip();
const link = new Line().setPointsByEnds(boxA, boxB, { buff: 0.1 });
const ring = new Circle({ color: YELLOW }).surround(formula);
const mark = new Dot({ point: ring.pointAtAngle(PI / 4) });
```

## Rounded corners

`mobject.roundCorners(radius)` on any `VMobject` replaces each corner between two straight
segments by a circular arc tangent to both, as CE's `Polygram.round_corners` does. Curved
segments and the ends of an open path are left alone. The arc uses at most half of the
shorter edge. An array gives one radius per corner, repeated as needed: `0` keeps a corner
sharp and a negative radius bends it inwards.

`RoundedRectangle` and `SurroundingRectangle` take an array as `cornerRadius`. The order is
CE's: upper left, lower left, lower right, upper right.

```js
new RoundedRectangle({ width: 4, height: 2, cornerRadius: [0.5, 0, 0, 0.5] }); // round on top only
```

The two-segment bevel these drew before is gone. For a chamfer, build a `Polygram` from the
cut points.

## Shape matchers and labelled lines

- `BackgroundRectangle` is filled with `config.background` unless you pass `color` (CE does
  the same). That is the process-wide setting, from a config file, the CLI or `withConfig`;
  a background given only to one `render()` call is not seen.
- `SurroundingRectangle` and `BackgroundRectangle` take an array of mobjects and enclose
  them all (CE takes them as separate arguments). `buff` can be `[x, y]`.
- `Cross` takes `strokeColor`, CE's name; `color` still works.
- `LabeledLine` and `LabeledArrow` take a mobject as `label`, such as a `MathTex`. A string
  is still drawn as `Text`; `labelConfig` has options for it. `boxConfig` styles the box
  behind the label, and `frameConfig` adds an outline around it (`labelFrame`), white and
  0.5 wide unless you say otherwise. CE draws that outline always; here only on request.
- `PURE_YELLOW` is `#FFFF00`, CE's default colour for `SurroundingRectangle`, `Flash` and
  `Circumscribe`. This package's `YELLOW` has the same value; CE's `YELLOW` is `#F7D96F`.

## VectorizedPoint

`new VectorizedPoint([x, y, z])` is a `VMobject` that is one location and draws nothing: an
anchor to place or track things by. `getLocation()` and `setLocation(point)` read and move
it. As in CE, `getWidth()` and `getHeight()` report `artificialWidth` and
`artificialHeight` (0.01), not the size of the box, which is zero.

## VDict

`VDict` is a `VMobject` whose children also have keys (CE's `VDict`):

```ts
const d = new VDict({ sq: new Square(), ci: new Circle() });
d.get("sq").setColor(RED);        // CE: d["sq"]
d.set("ci", new Triangle());      // CE: d["ci"] = ...; replaces the circle
d.addKeyValuePair("dot", new Dot());
d.has("sq");                      // CE: "sq" in d
d.remove("sq");                   // by key; or d.remove(mobject)
```

It takes a plain object, a `Map` or `[key, mobject]` pairs, and so does `add`. `get` returns
`undefined` for an unknown key and `remove` throws. A string given to `remove` is always a
key. `showKeys: true` puts a `Tex` of each key to the left of its mobject.

## Dashes and curve pieces

```ts
new DashedVMobject(new Circle(), { numDashes: 20, dashedRatio: 0.5 });
new CurvesAsSubmobjects(graph).setSubmobjectColorsByGradient(BLUE, RED);
new Polyline([[0, 0, 0], [1, 1, 0], [2, 0, 0]]);   // open, unlike Polygon
new SmallDot({ point: [1, 0, 0] });                // radius 0.04
```

- `DashedVMobject` (CE) draws the outline of any `VMobject` as dashes, each a submobject.
  The dashes are equally long along the curve; `equalLengths: false` gives CE's older rule,
  equal parts of the parameter. `dashOffset: 1` moves them by one dash and one gap.
- It dashes the points of the mobject you pass, not those of its submobjects: for a `Text`
  or a group, dash the parts. Arrow tips are kept, undashed.
- It differs from CE in two ways. The dashes are never filled (CE keeps the fill, which shows
  as a sliver on each dash), and a style given in the config is used (CE ignores it). A shape
  with several outlines, such as an `Annulus`, has no strokes between them.
- `CurvesAsSubmobjects` (CE) makes each curve of an outline a submobject. Its
  `pointFromProportion` goes by length, not by curve.
- `Polyline` and `SmallDot` are ManimGL's.

## Arcs from lines and points

```ts
new TangentialArc(line1, line2, { radius: 1, corner: [1, -1] });
new ArcPolygon([a, b, c], { radius: 2 });
new ArcPolygonFromArcs([arc1, arc2], { fillOpacity: 1 });
```

- `TangentialArc` (CE) rounds a corner between two crossing lines. `corner` has a sign for
  each line: 1 is the side it points to, -1 the side it comes from.
- `ArcPolygon` (CE) joins the vertices with arcs of one `angle` (default 45 degrees) or
  `radius`. `arcConfig` has options for the arcs, one object for all or one per side.
- `ArcPolygonFromArcs` (CE) takes arcs you built, and closes gaps with straight lines.
- As in CE the arcs of both are submobjects (`arcs`), drawn on top with their own style. So
  `color` on an `ArcPolygon` colours its fill and the outline underneath; for the visible
  line, set the colour in `arcConfig` or hide the arcs there with `strokeWidth: 0`.
  `arcConfig` replaces `angle` and `radius`, so repeat them in it.
- `ArcBetweenPoints` takes a negative `radius`, which bends the arc to the other side.

Small marks and lines along a curve:

| Class | |
|---|---|
| `new CurvedDoubleArrow(start, end, config)` | An arc with a tip at each end |
| `new TangentLine(curve, alpha, { length = 1 })` | The line that touches a curve at a share `alpha` of its length |
| `new Elbow({ width = 0.2, angle = 0 })` | A corner mark, as for a right angle |
| `new AnnotationDot({ radius, point })` | A larger dot, blue with a white edge |
| `new LabeledDot(label, { buff, radius })` | A dot around a text or a formula. Without `radius` it is as large as the label needs |

## Curves and outlines from points

| Class | |
|---|---|
| `new CubicBezier({ p0, p1, p2, p3 })`, `new QuadBezier({ p0, p1, p2 })` | One curve, with its control points |
| `new PolyLine({ points, radius = 0, closed = false })` | Straight lines through the points, with round corners for a `radius` |
| `new Path({ data, scale, flipY })` | The `d` of an SVG path |
| `new ConvexHull(points, config)` | The smallest polygon without dents around the points |
| `new Cutout(shape, ...holes)` | A shape with other shapes cut out of it |

## Labels

- `new Label("text", { labelConfig, boxConfig, frameConfig })` (CE) is the framed label of a
  `LabeledLine` on its own: `backgroundRect`, `renderedLabel` and `frame`. A string is drawn
  as `Text` (CE uses `MathTex`); pass any mobject instead of a string. The outline is always
  there, as in CE.
- `new LabeledPolygram(rings, { label: "A", fillOpacity: 0.5 })` (CE) puts a `Label` where a
  polygon has the most room, also with holes. `pole` is that point and `radius` the size of
  the circle that fits there. `precision` is in scene units, default 0.01.
- `polylabel(rings, precision)` finds the point for any rings, and returns
  `{ point, distance }`.

## DotCloud

`DotCloud` (ManimGL) is many dots as one mobject, for when separate `Dot`s are too many:

```ts
const cloud = new DotCloud(points, { radius: 0.04, color: BLUE });
cloud.setColors([BLUE, RED]);     // one per dot; a shorter list is blended along the dots
cloud.setRadii([0.02, 0.1]);      // likewise
new DotCloud().toGrid(20, 30);    // 600 dots
new GlowDot([1, 2, 0]);           // yellow, radius 0.2, fades out to its rim
new TrueDot([0, 0, 0], { radius: 1, color: BLUE }).make3d(); // a ball
```

`GlowDots(points)` is a cloud that glows and `GlowDot(center)` one such dot. Any cloud glows
with the option `glowFactor` or `setGlowFactor(n)`: 0 is a plain dot, and a larger number makes
the bright core smaller. `TrueDot(center)` is a cloud of one dot. `make3d({ reflectiveness,
gloss, shadow })` shades every dot as a ball with the light at the upper left. It is a gradient
that imitates ManimGL's light, and it does not show on dots that glow. The light stays at the
upper left of the picture: it does not follow a 3D camera. Every glowing or shaded dot gets a
gradient of its own, so a cloud of them is slower than a plain one: 20,000 glowing dots take
about 3.4 s a frame on Canvas.

Scaling a cloud, or a group it is in, scales its radii too, so `setWidth()`,
`scaleToFitHeight()` and the like give the size that was asked for. `group.scale(0.5,
{ scaleRadii: false })` moves the centres only. A stretch, in one direction, leaves the radii.

The radius is in scene units. Under a 3D camera a dot further away is drawn smaller, and
far dots are drawn first. `node test/dot-cloud.bench.ts` times a cloud against the same
number of `Dot`s.

- Canvas and SVG draw it, and the Three.js renderer with one instanced quad. In a 3D scene, Canvas
  and SVG draw the cloud over the surfaces, as text and particles are: a surface in front does not
  hide it. The Three.js renderer hides dots behind surfaces. It shades the dots of `make3d()` with
  ManimGL's own formula, so they look slightly different from those of Canvas.
- In a 2D scene the Three.js renderer draws by kind: fills, lines, text, images. A cloud is where it belongs: over what
  was added before it, and under what comes later, by `zIndex` first. Each cloud costs a few draw calls more there, so
  use one cloud with many dots and not many clouds.
- In a `Transform` between clouds with different numbers of dots, each dot of the smaller one
  stands for several, which part or meet on the way. Dots that see through look denser while they
  lie on each other.
- `inspectFrame()`, `measureBounds()` and `pickAt()` count the dots with their radii. A glowing
  dot counts up to its rim, where the glow has faded out.

CE's point clouds are there too. They are `DotCloud`s whose points have a `strokeWidth` (default 4)
instead of a radius, and it stays when the cloud is scaled:

```ts
const disc = new PointCloudDot({ radius: 1, density: 20, color: RED }).thinOut(3);
disc.setColorsByRadialGradient(ORIGIN, 1, WHITE, BLUE); // center, radius, inside, outside
const lines = new Mobject1D({ density: 10 }).addLine([-2, 0, 0], [2, 0, 0], YELLOW);
new PMobject().addPoints([[0, 0, 0], [1, 1, 0]], { colors: [RED, GREEN] });
const both = new PGroup(disc, lines);
```

`Mobject2D` is a base for areas of your own. `PMobject` has `sortPoints()`, `filterOut()`, `thinOut()`, `setColorByGradient()`, `matchColors()`
and `ingestSubmobjects()` as well. The points are round here; CE draws squares.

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
- An updater is called as `(mobject, dt)`, also when it takes one parameter: in
  `addUpdater((dt) => …)` the `dt` is the mobject, and arithmetic with it gives `NaN`. Write
  `addUpdater((_m, dt) => …)`.
- `addUpdater(fn, { index, callUpdater })`: `index` inserts the updater at that position
  instead of appending it; `callUpdater: true` also runs it once straight away with
  `dt = 0`.

Both helpers add an ordinary `dt` updater and return the mobject. Remove it with
`clearUpdaters()`.

### `always` and `fAlways`

```ts
import { always, fAlways, Dot, Square, ValueTracker, UP } from "@johnhenry/ecmanim";

const dot = new Dot();
const label = always(new Square(), "nextTo", dot, UP);   // CE: always(label.next_to, dot, UP)

const x = new ValueTracker(0);
fAlways(dot, "setX", () => x.getValue());                // CE: f_always(dot.set_x, x.get_value)
```

- `always(mobject, methodName, ...args)` calls `mobject[methodName](...args)` on every
  frame. CE reads the mobject off the bound method (`always(mob.next_to, other, UP)`);
  JavaScript cannot, so the mobject and the method name are separate arguments. The
  arguments keep CE's order, and TypeScript checks the name and the arguments against
  the method. Keyword arguments go in the method's own options object
  (`always(label, "nextTo", dot, UP, { buff: 0.5 })`).
- `fAlways(mobject, methodName, ...argGenerators)` is the same with one function per
  argument, each called on every frame to produce the value.

Both add an ordinary updater and return the mobject. As in CE the method is not called
at once; it first runs on the next frame. The updater calls the method on the mobject it
is run for, so it keeps working on a copy made with `keepUpdaters` (below).

ManimGL's form works too: `label.always.nextTo(dot, UP)` and
`dot.fAlways.setX(() => x.getValue())`. Every call adds one updater and gives the builder
back, so calls can be chained. TypeScript does not check these (as with `mob.animate`).

### `turnAnimationIntoUpdater` and `cycleAnimation`

```ts
import { turnAnimationIntoUpdater, cycleAnimation, Rotate, Write, FadeIn } from "@johnhenry/ecmanim";

scene.add(turnAnimationIntoUpdater(new Write(title, { runTime: 3 })));
scene.add(cycleAnimation(new Rotate(gear, 2 * Math.PI, { runTime: 4, rateFunc: (t) => t })));
await scene.play(new FadeIn(chart));   // both go on during this and what follows
```

The animation runs as an updater of its mobject, which is returned, while the scene plays or
waits. `turnAnimationIntoUpdater(animation, { cycle = false, delay = 0 })` stops at the end;
`cycleAnimation(animation, { delay })` starts again, so give it a motion that ends where it
begins (or a rate function like `thereAndBack`).

- The updater belongs to the animation's own mobject. A copy made with `keepUpdaters` gets
  the same updater, which goes on moving the original, not the copy, and twice as fast when
  both are on screen. Animate the copy instead.
- The scene is not changed: add the mobject yourself. After a `FadeOut` it is still in the
  scene, transparent.
- An `AnimationGroup` and its relatives have no mobject of their own and throw a
  `TypeError`: turn the animations inside into updaters one by one.
- Every frame shows the animation at that frame's time, as `play()` does. Manim is one frame
  behind here.
- The position depends only on the time passed, not on the number of frames, so seeking
  (`createFrameSeeker`, `renderFrameAt`), `--workers` and the segment cache give the same
  frames as playing through.

### Reading and copying updaters

- `matchUpdaters(other)` clears this mobject's updaters (family-deep, as
  `clearUpdaters()` does) and adds `other`'s own updaters in order.
- `getFamilyUpdaters()` returns the updaters of the mobject and every family member;
  `getUpdaters()` stays own-only.
- `hasTimeBasedUpdater()` is true when one of the mobject's own updaters takes `dt`. CE
  reads the parameter name; here it is `fn.length >= 2`, which misses an updater that
  declares `dt` with a default value or as a rest parameter.
- `copy()` drops updaters, where CE copies them. `copy({ keepUpdaters: true })` keeps them
  on the copy and on its whole family. The functions are shared, not cloned: an updater
  that works through its `mob` argument drives the copy, and one that closes over the
  original still drives the original (that includes `alwaysRedraw`). `Clip` and the
  particle presets give the copy its own clock either way. A subclass that overrides
  `copy()` should pass the options on to `super.copy(options)`.

## Parts of a group in a scene

A mobject that is part of a group in the scene is drawn once, also when it comes in again:

| | Where the part is drawn |
| --- | --- |
| `FadeIn(part)`, `Create(part)`, `part.animate` | in its place in the group |
| `scene.add(part)`, `scene.bringToFront(part)`, `FadeIn(a, b)` | on top, out of the group |
| `scene.replace(old, part)`, `ReplacementTransform(x, part)` | in the new place |

To put a part on top takes a plain group apart, as `scene.remove(part)` does: the scene has the
other members on their own then, and not the group. **The group's own updaters do not run any
more**; those of its members do. As in Manim the group keeps its members, so you can still move
it as a whole. To keep its updaters running, leave the parts where they are (`FadeIn(part)`
for each), or call `scene.add(group)` after the animation, which brings the group in again. A
shape with points of its own, such as a box with a label, is not taken apart.

## Animations and paths

- `GrowArrow(arrow)` grows an arrow, tip included, out of its start point. It is a
  `GrowFromPoint` and takes the same options.
- The path functions that `Transform`'s `pathFunc` option takes are exported:
  `straightPath()`, `pathAlongArc(angle, axis)`, `clockwisePath()`,
  `counterclockwisePath()`, `pathAlongCircles(angle, circlesCenters, axis)` and
  `spiralPath(angle, axis)`.
- Every animation has `getRunTime()`, `setRunTime(seconds)`, `getRateFunc()`,
  `setRateFunc(fn or name)`, `isRemover()`, `isIntroducer()`, `cleanUpFromScene(scene)`
  and `copy()`. `copy()` is deep: the mobject, a `Transform`'s target and a group's
  children are copied too, so playing the copy leaves the original's mobject alone.
  Functions are shared, so a callback that closes over the original mobject still points
  at it. `cleanUpFromScene` removes what a remover removes; `Scene.play()` already does it.
- `lagRatio` on one animation gives each member of its mobject (each with points, so a
  group itself takes no turn) its own share of the run time, as in CE: 0 is all together, 1
  is one after the other. The time is shared out first and the rate function goes over each
  share, so every member starts and ends slowly. It works for `.animate`, `Transform` and
  what is like it (`FadeIn`, `FadeOut`, `Rotate`, `Indicate`, `GrowFromPoint`), `Create`,
  `Write`, `DrawBorderThenFill` and their opposites, `Homotopy`, `ApplyWave` and
  `ShowPassingFlash`. An animation class of your own uses it when it overrides
  `interpolateSubmobject(member, alpha, index)`.
- `Uncreate` takes the first member away first, `Unwrite` the last one, or with
  `reverse: false` the first. Both as in CE.
- `AddTextLetterByLetter` has a linear rate, and a letter shows from the start of its share
  of the time. `intFunc: Math.floor` shows it at the end of it.
- `Broadcast` makes rings of a mobject without a fill, such as a plain `Circle`, and discs of
  one with a fill.
- `reverseRateFunc: true` plays an animation backwards. `Uncreate`, `Unwrite`,
  `RemoveTextLetterByLetter` and `UntypeWithCursor` have it built in, and keep it with a rate
  function that is set later: by `setRateFunc()`, by `scene.play(anim, { rateFunc })` or by a
  `Timeline`'s `defaults`. On a group (`AnimationGroup`, `Succession`, `LaggedStart`) it plays
  the whole group backwards; Manim CE ignores it there.
- `FadeIn` and `FadeOut` take `targetPosition`, a point or a mobject (its centre): `FadeIn`
  starts there and moves into place, `FadeOut` ends there. It replaces `shift`. Both
  take several mobjects before the optional config, as manim's `FadeIn(*mobjects)` does:
  `new FadeIn(a, b, c, { shift: UP })` fades them as one `Group`, so `shift`, `scale` and
  `targetPosition` apply to the group as a whole. Each mobject is added to the scene (or
  removed from it) as its own top-level entry, not as a group; `anim.fadeMobjects` lists
  them. One mobject is used as is. Only these two take several mobjects: any other
  animation still throws a `TypeError` on a second positional mobject, so wrap those in a
  `Group`.
- `FadeInFromPoint(mobject, point)` and `FadeOutToPoint(mobject, point)` (ManimGL) fade
  while growing out of, or shrinking into, a point.
- `VFadeIn(mobject)`, `VFadeOut(mobject)` and `VFadeInThenOut(mobject)` (ManimGL) change
  fill and stroke opacity only. They do not touch the points and leave the mobject's
  updaters running, so they can play while something else moves the mobject. The two that
  end invisible remove the mobject and then put its opacities back, as `FadeOut` does.
- `MaintainPositionRelativeTo(mobject, tracked)` keeps `mobject` at the offset from
  `tracked` it had when the animation was built. List it after the animation that moves
  `tracked` in the same `play()`.
- `CountInFrom(decimal, sourceNumber = 0)` (ManimGL) counts a `DecimalNumber` or
  `ValueTracker` from `sourceNumber` to the value it has now.
- `Wait(runTime = 1)` does nothing for that long, for a pause inside a `Succession`.
  `Add(...mobjects)` adds mobjects without animating them (run time 0), for a "now show
  this" step: `new Succession([new Create(a), new Wait(0.5), new Add(b)])`. A `Succession`
  adds them when their turn comes. Another group adds its children's mobjects to the scene when
  the group starts, so `Add` keeps its mobjects invisible until its own turn. CE's `stop_condition` and `frozen_frame` on the `Wait`
  animation are not taken; `scene.wait()` has both (see below).
- Rate functions: ManimGL's `overshoot(t, pullFactor = 1.5)` (also by name,
  `rateFunc: "overshoot"`), and `rushInto(t, inflection = 10)` / `rushFrom(t, inflection = 10)`
  take CE's `inflection`. They are in the `rate_functions` namespace.

- `timeSpan: [start, end]` on any animation (ManimGL's `time_span`): the animation does all
  of its motion inside that window of its run time, in seconds. Before `start` it stays at
  its beginning and after `end` at its end; its rate function is spread over the window.
  The run time is never shorter than the window: it is `max(runTime, end)`, also when
  `play(..., { runTime })` overrides it, which then extends the segment instead of cutting
  the window short (ManimGL's rule). `play(..., { until })` that ends before the window
  throws. The window applies however the animation is driven (`play`, a spawned task, a
  group, by hand) and is part of the cache key.

  ```js
  await this.play(
    new FadeIn(title, { runTime: 3 }),
    square.animate({ timeSpan: [1, 2] }).shift(RIGHT),   // waits 1 s, moves for 1 s, rests 1 s
  );
  ```

  `timeSpannedAlpha(alpha, runTime, timeSpan)` is the remapping as a function. Classes that
  lay out their own cycles from the run time (`Repeat`, tween chains) are not adjusted for a
  window of their own; put the window on the animations inside them.
- `FlashAround(mobject)` and `FlashUnder(mobject)` (ManimGL) run a flash once around a
  rectangle about the mobject, or along a line under it. Options: `buff` (0.1), `color`
  (yellow), `strokeWidth` (4), `timeWidth` (1), and the animation options. The path is
  temporary: added when the animation starts, removed when it ends. ManimGL's `taper_width`
  is not ported. `ShowCreationThenFadeOut(mobject)` draws the mobject, fades it out and
  removes it; `ShowCreationThenDestruction(mobject)` draws it and then erases it from its
  start. `ShowPassingFlashAround`, `ShowCreationThenDestructionAround` and
  `ShowCreationThenFadeAround` do the same with a rectangle about the mobject, and
  `CircleIndicate(mobject, { scaleFactor: 1.2 })` grows a circle about it and shrinks it
  again. `WiggleOutThenIn` is ManimGL's name for `Wiggle`. As in ManimGL the rectangle of
  the three `...Around` classes moves with a mobject that moves meanwhile, and keeps its
  size; `suspendMobjectUpdating: true` keeps it where it began. The path of `FlashAround`,
  `FlashUnder` and `CircleIndicate` stays where the mobject was when the animation was made.
- `FlashyFadeIn(mobject)` (ManimGL) fades the mobject in while a flash runs along its
  outlines. Options: `strokeWidth` (2), `timeWidth` (1), `fadeLag` (0, the fraction of the
  time before the fade starts), and `rateFunc`, which is that of the fade.
- `TurnInsideOut(mobject)` (ManimGL) moves every point to the place of its opposite number
  on the same outline, along an arc (`pathArc`, default 90 degrees). It looks the same at
  the end.

CE's options on the indication animations, with CE's defaults:

| Animation | Option | Does |
|---|---|---|
| `Flash` | `lineStrokeWidth` | Stroke width of the rays (default 3). |
| `Flash` | `timeWidth` | Length of the flash that runs along each ray, as a fraction of it (default 1). `null` fades the rays instead. |
| `Wiggle` | `scaleAboutPoint`, `rotateAboutPoint` | The points it scales and turns about (default the centre). |
| `ApplyWave` | `waveFunc`, `ripples` | CE's wave: `ripples` ripples, alternately up and down, with flanks of the shape `waveFunc` (defaults 1 and `smooth`). `wavelength` without either draws the older sine wave instead. |
| `Circumscribe` | `shape` | `Rectangle` or `Circle` (the class). |
| `Circumscribe` | `strokeWidth` | Stroke width of the shape. |
| `Circumscribe` | `timeWidth` | Length of the flash that runs around the shape (default 0.3). `null` draws the shape and holds it. |
| `Circumscribe` | `fadeOut` | Draws the shape, then fades it out. |
| `Circumscribe` | `fadeIn` | Fades the shape in, then undraws it from its start; with `fadeOut: true`, fades it out. |

`Circumscribe` ignores `timeWidth` when the shape fades. `Wiggle`, `ApplyWave` and `FocusOn`
run for 2 seconds. Still different from CE: `Wiggle` is linear in time (CE: `smooth`), and
`FocusOn` starts from a circle of radius 2 (CE: from outside the frame).

### Small animations by name

| Animation | |
|---|---|
| `new ShowIncreasingSubsets(group)` | The members appear one after the other, at once and not faded |
| `new ShowSubmobjectsOneByOne(group)` | Only one of them shows at a time, and the last one stays |
| `new AddTextWordByWord(text, { timePerChar = 0.1 })` | Whole words, one after the other |
| `new Untype(text)` | Takes letters away from the end |
| `new Swap(a, b)`, `new CyclicReplace(a, b, c)` | Each goes to the place of the next one, in an arc (`pathArc`) |
| `new CounterclockwiseTransform(a, b)` | A `Transform` in a half circle |
| `new FadeTransformPieces(a, b)` | `FadeTransform` for each pair of members |
| `new FadeToColor(mobject, color)`, `ScaleAnim(mobject, factor)` | The same as `.animate.setColor()` and `.animate.scale()` |
| `new ShowPassingFlashWithThinningStrokeWidth(line, { timeWidth })` | A flash that runs along a line, and gets thinner at its ends |

### Letters that keep their shape in a Transform

```js
await scene.play(new Transform(new Text("S"), new Text("T"), { matchStarts: true }));
```

`Transform` moves the first point of an outline to the first point of the target's outline.
Where one letter starts at the top and the other at the bottom, the shape twists and gets thin
on the way. With `matchStarts: true`, every closed outline of the target starts where its points
are nearest to those of the outline it comes from, each measured from its own middle. Above
without the option, below with it:

![The letter S turning into a T in six steps, twice. Without the option it folds over and gets thin in the middle; with matchStarts it stays about as thick as the letters.](assets/transform-match-starts.png)

- It is off by default, because a turn is lost with it: a square moved to itself a quarter turn
  on does not move at all, also with `square.animate({ matchStarts: true }).rotate(Math.PI / 2)`
  or `ApplyMatrix`. Leave it out for turns, or use `Rotate`.
- It works with `Transform` and the classes made from it, such as `ReplacementTransform`,
  `TransformFromCopy`, `ClockwiseTransform` and `ApplyMatrix`, with the `TransformMatching...`
  classes (for the parts they morph) and with `.animate({ matchStarts: true })`.
  `TransformAnimations`, `FadeIn`, `FadeTransform`, `ApplyMethod` and `matchTex` ignore it.
- Open lines keep their start, and so does an outline drawn with a stroke that stops short of its
  start. Where a stroke has dashes (`setDash()`) or is drawn in part (`strokeStart`, `strokeEnd`)
  when the animation begins, on either side, nothing is moved, as the dashes would jump. Outlines that run in opposite directions are not turned round, so those still fold over.
- After the animation the outlines start where the target's do, so a `Create` that follows is the
  same as without it.

### Matching strings, and two animations in one

```js
await scene.play(new TransformMatchingStrings(new Text("the morse code"), new Text("here come dots")));
await scene.play(new TransformMatchingStrings(eq1, eq2, { keyMap: { a: "c" }, pathArc: Math.PI / 2 }));
await scene.play(new TransformAnimations(new Rotate(square, Math.PI), circle.animate.shift([0, 1, 0])));
```

`TransformMatchingStrings` (ManimGL) moves the runs of symbols two texts or formulas have in
common, longest run first. What is left shrinks into the other side's centre, or grows out of
it.

After any matching animation (`TransformMatchingTex`, `Shapes`, `Auto` and `Strings`) the target
is in the scene and the source is not, and the source looks as it did before, as in CE. Go on
with the target: moving or fading the source changes nothing on screen. When the source is part
of groups in the scene, the target takes its place in each of them; CE takes the group apart. A
field of the group that names the source, such as `group.title`, still names the source, so set
it yourself: `group.title = b`.

They can follow each other in one play. In a `Succession`, `AnimationGroup` or `LaggedStart`, one
that comes after the others starts from what the one before it left:

```ts
await scene.play(new Succession([
  new TransformMatchingShapes(a, b),
  new TransformMatchingShapes(b, a),   // ends with a
]));
```

When they overlap in time instead, as with a `lagRatio` below 1, the picture in between shows
both, and the end is that of the last one. In an overlapping `LaggedStart`,
the next target appears part way through its own step.

- Formula glyphs are compared by outline, at any size, so nothing has to be isolated.
  `TransformMatchingTex` still pairs whole parts by their TeX.
- `matchedPairs`, `keyMap` and `matchedKeys` are paired before the rest. In a formula, a key is
  the TeX of an isolated part. Keys that are not found are ignored.
- The run time is 1 second by default, as for the other matching animations here; ManimGL's is 2.

`TransformAnimations` (CE) plays two animations at once and turns the picture of the first into
that of the second, by default in the middle fifth of the time (`rateFunc`). Each animation must
have one mobject, so groups of animations are refused. The first mobject stays in the scene; the
second is only read. In CE 0.22.1 the class raises an `AttributeError` when played, so this
follows its documentation, not its output.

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
- `Table.create(options)` returns the animation that builds a table up, as in CE: the
  grid lines are drawn (`Create`), then the body entries (`Create`), then the labels
  (`Write`), then anything else in the table such as highlighted cells (`FadeIn`).

  ```ts
  const table = new Table([["a", "b"], ["c", "d"]], { rowLabels: ["r1", "r2"] });
  await this.play(table.create());
  ```

  Options: `lagRatio` (default 1), `lineAnimation`, `elementAnimation`, `labelAnimation`
  and `entryAnimation` (each an animation class or a function `(mobject, config) =>
  animation`), and `elementZIndex`; anything else (`runTime`, `rateFunc`) goes to every
  step. The returned `TableCreation` adds the table itself to the scene, so it does not
  matter whether the table was added before. Unlike CE it does not change the entries'
  z-index unless `elementZIndex` is given (CE always sets 2).
- `Table.getHighlightedCell(pos, color, opacity)` returns the highlight that
  `addHighlightedCell` adds, without adding it.
- `Table.addBackgroundToEntries(color = black, opacity = 0.75)` and
  `Matrix.addBackgroundToEntries(color, opacity)` put a `BackgroundRectangle` behind every
  entry and keep it as the entry's `backgroundRectangle`. For a vector entry (`MathTex`,
  vector `Text`) it is the entry's first submobject, as in CE. For an entry that draws
  itself (raster text such as `DecimalMatrix` numbers) it is added to the back of the table
  or matrix instead, so that it is not drawn over the entry.
- `table.scale(factor, { scaleStroke: true })` also scales the grid lines' stroke widths.
  `scale()` also scales `h_buff` and `v_buff`, as in CE, so `Table.getCell()` and the
  highlights fit the scaled grid; that includes `table.animate.scale(factor)` and other
  animations between two states of a table. Scaling a group that contains the table, or
  `stretch()`, does not change them, so `getCell()` is then still padded with the old values.
- `Table` and `Matrix` take camelCase config keys as well as the snake_case ones:
  `vBuff`, `hBuff`, `rowLabels`, `colLabels`, `topLeftEntry`, `includeOuterLines`,
  `lineConfig`, `bracketHBuff`, `bracketVBuff`, `leftBracket`, `rightBracket`,
  `elementAlignmentCorner`, `elementToMobject`, `elementToMobjectConfig`. If both
  spellings are given the snake_case one is used.
- `IntegerTable` and `DecimalTable` are tables of numbers, and `MobjectMatrix` is a matrix of mobjects that
  you made. `matrix_to_mobject(rows)` is `new Matrix(rows)`. `get_det_text(matrix, determinant)`
  returns the two bars around a matrix, and "= determinant" if you pass it.
- `matrixToTexString(rows)` returns the LaTeX for a bracketed array (CE
  `matrix_to_tex_string`). `TexMatrix` is ManimGL's name for a matrix of TeX strings and is
  the same class as `Matrix`.
- `Matrix.swapEntriesForEllipses(rowIndex, colIndex, { heightRatio, widthRatio })`
  (ManimGL) replaces a row with vertical dots and / or a column with horizontal dots; the
  entry where they cross becomes diagonal dots. Indices are 0-based, negative counts from
  the end, and `null` skips that direction. `swapEntryForDots(entry, dots)` replaces one
  entry, and `getEllipses()` returns the replaced entries, which leave `getEntries()`.
  The horizontal dots are `\cdots`.

## Tex parts

`getPartsByTex`, `getPartByTex`, `setColorByTex` and `setOpacityByTex` take a substring
(as before), a `RegExp` tested against each part's TeX source, or an array of either:

```ts
const eq = new MathTex("x^2", "+", "y^2", "=", "z^2");
eq.setColorByTex(/\^2$/, YELLOW);   // the three squares
eq.setColorByTex(["+", "="], GREY); // either operator
```

A part is one of the strings the `MathTex` was built from, so these methods pick whole
parts. For a place inside one string there are ManimGL's methods, which need no isolated
strings:

```ts
const eq = new MathTex("x^2 + y^2 = \\frac{x}{2}");
eq.setPartsColor("x", BLUE);                // every x
eq.setPartsColorByDict({ "y^2": YELLOW, "=": GREY });
await this.play(new Indicate(eq.selectPart("\\frac{x}{2}")));
eq.selectParts(/[xy]\^2/);                  // a VGroup with a part for each match
eq.selectPart("x", -1);                     // the last one, or null
eq.selectParts([0, 3]);                     // characters 0 to 2 of eq.getTex()
```

The glyphs are those of the formula, so a color or an animation shows in it, and nothing
moves. A text that is found inside the name of a command (the `t` of `\theta`) is left out;
a range that cuts through a command is an error. Each place has the formula typeset once
more, so keep the result of `selectParts()` when you need it in every frame.

`makeNumberChangeable()` (ManimGL's `make_number_changeable`) puts a `DecimalNumber` in the place of a
number, which looks the same and can count:

```js
const speed = new MathTex("v = 12.5\\,\\text{m/s}");
const number = speed.makeNumberChangeable(12.5); // null when it is not there
await scene.play(new ChangeDecimalToValue(number, 80));
```

Its left edge stays, and what is to the right of it does not move, so a number that gets more digits
can reach its neighbor. With `{ index: 1 }` it takes the second such number, and with
`{ replaceAll: true }` every one, as a `VGroup`. Other options go to the `DecimalNumber`.

`TexText` is ManimGL's name for the text-mode class and is the same class as `Tex`.

## Lines, fonts and lists in a Tex

`Tex` takes LaTeX's text mode:

```js
new Tex(String.raw`{\Large \textbf{A title}} \\ and a line with \textit{italic} and $x^2$`);
new Tex(String.raw`\begin{itemize}\item first \item second\end{itemize}`);
```

- **Lines:** `\\`, also with a gap as in `\\[1em]`, `\newline`, `\par` and an empty line. They are in the
  middle, as in Manim; `\raggedright`, `\raggedleft` and the environments `flushleft`, `flushright` and
  `center` change that. Lines do not break by themselves.
- **Fonts:** `\textbf`, `\textit`, `\emph`, `\texttt`, `\textsf`, `\textsc`, `\underline` and `\textcolor`,
  and `\bfseries`, `\itshape` and the like for the rest of a group.
- **Colors**, also in `MathTex`: `\color{red}`, `\textcolor{red!50!blue}{…}`, `\textcolor[HTML]{FF8800}{…}` and `\definecolor`, in the
  text or in the preamble of a `TexTemplate`. An unknown color gives a warning.
- **Formulas:** `$…$` in the line; `$$…$$`, `\[…\]`, `align`, `gather` and `equation` on a line of their own. Tables (`tabular`) do not work.
- **Sizes:** `\tiny` to `\Huge`. `\footnotesize` is as large as `\small`.
- **Lists:** `itemize`, `enumerate` and `description`, also in each other. The lines of a list begin at the left.
- **Signs:** `\%`, `\&`, `\#`, `\_`, `\$`, `~`, `--`, `---`, quotes as ` ``a'' ` and accents as `\'e`. A `%` alone is
  a percent sign, not a comment, and `&`, `_`, `^` and `#` alone are drawn as they are.

`fontSize` is the height of the highest line, so a second line does not make the letters smaller.
MathJax sets it in its own font. For a real LaTeX see `mathTex()` below.

## TexTemplate

`TexTemplate` is CE's LaTeX document with a placeholder: `preamble`, `documentclass`,
`postDocCommands`, `addToPreamble(txt, prepend?)`, `addToDocument(txt)`,
`getTexcodeForExpression(expression)`, `getTexcodeForExpressionInEnv(expression, env)` and
`copy()`. Pass one as `texTemplate` to `MathTex` or `Tex`:

```ts
const template = new TexTemplate().addToPreamble("\\newcommand{\\R}{\\mathbb{R}}");
new MathTex("f : \\R \\to \\R", { texTemplate: template });
```

`MathTex` typesets with MathJax, which has no preamble, so it takes only the macro
definitions from the template: `\newcommand`, `\renewcommand`, `\providecommand`, `\def`,
`\let`, `\DeclareMathOperator`, `\DeclarePairedDelimiter`, `\newenvironment` and
`\renewenvironment`. They hold for that mobject only. A definition written in an expression
itself still stays defined for every later `MathTex`, as before. The document class, fonts
and `addToDocument` text have no effect there, and a package MathJax has no counterpart for
warns once. `mathTexDvisvgm(tex, { texTemplate })`, which runs a real LaTeX, uses the whole
document.

`TexTemplate.fromFile("tex_template.tex")` reads a whole document with the placeholder
`YourTextHere` in it (Node only); `new TexTemplate({ body })` takes the text itself. Such a
body is fixed: `addToPreamble` and `addToDocument` warn and change nothing.

`TexTemplateLibrary` has CE's `default`, `threeb1b`, `ctex` (Chinese, xelatex) and `simple`, and
`TexFontTemplates` its 52 fonts, in camelCase: `comicSans`, `palatino`, `frenchCursive`. Every
read gives a new template. **The fonts show only with a real LaTeX** that has them installed;
MathJax has its own font. With TeX Live 2025, 42 of these 56 templates gave the same outlines as
Manim CE; the other 14 failed in both, for fonts that were not installed.

`mathTex(tex, options)` from `@johnhenry/ecmanim/node` is async and takes the renderer as an option:

```ts
const eq = await mathTex("x^2", { renderer: "latex", texTemplate: TexFontTemplates.palatino });
```

`"mathjax"`, the default, gives a `MathTex`; `"latex"` gives a `MathTexDvisvgm`, and throws when
LaTeX or `dvisvgm` is not installed. `mathTexDvisvgmOrFallback` falls back to MathJax, and warns
when LaTeX is there but failed. The formula has the `color`, white by default, except
what `\textcolor` colors in it, as in CE. For an outline give a `strokeWidth`; `strokeColor` alone
shows none. Fraction bars from a PDF have no outline and keep their thickness. The color holds for `mathTex` only: `mathTexDvisvgm` and
`mathTexDvisvgmOrFallback` are black without a `color`, a `color` there also covers `\textcolor`,
and with PDF output they draw fraction bars black and thin whatever the `color`. TeX runs without shell escape. The
compiler is the template's `texCompiler` (`latex`, `pdflatex`, `xelatex`, `lualatex` or `luatex`)
with its `outputFormat`. Without `latex`, the default, `pdflatex` is taken. `luatex` is plain TeX,
which knows neither `\documentclass` nor `\[`, so it needs a template with a `body` that does
without the one and defines the other. With a list, `["lualatex", "lualatex"]`, they run one after the
other in the same folder, for a document that needs more than one run.

`MathTex.getTex()` (ManimGL) and `getTexString()` (Manim CE) return the TeX source, the
same string as the `tex` field. `Text.getText()` returns the `text` field.

## Text: colour by substring, `fontSize` as a property

`text.setColorByText(substring, colour)` colours every occurrence of a substring after
construction, as the `t2c` option does at construction;
`setColorByTextToColorMap({ substring: colour })` takes several. Both need vector text (a
loaded font) and leave a substring that does not occur alone.

`fontSize` on `Text` and `MathTex` can be assigned. It is in scene units, the same unit as
the `fontSize` option (default 0.7, which is `fontSizePt(48)`), so a port of Manim's
`text.font_size = 96` is:

```ts
const title = new Text("Title");          // fontSize 0.7
title.fontSize = fontSizePt(96);          // twice the size, about its centre
const eq = new MathTex("e^{i\\pi} + 1 = 0");
eq.fontSize = 1.4;                        // the formula's height: 0.7 -> 1.4
```

Assigning scales the built mobject about its centre by `new / old`; a size that is not a
positive finite number throws a `RangeError`. For `MathTex` the size is the height the
whole formula is scaled to, not a per-glyph size, as for its option. Unlike Manim CE, the
value read back is the size last given: `scale()` does not change it. `RasterText` (and so
`RasterDecimalNumber`) keeps `fontSize` as a plain field; the `fontSize` of `DecimalNumber`,
`Integer` and `VectorDecimalNumber` can be assigned ([docs/primitives.md](primitives.md#vectordecimalnumber)). `measureText()` reports `fontSize: 0`
for a formula, as before.

## Typed `.animate` and closed option types

`mob.animate` is typed `any`. `animateOf(mob)` is the same builder typed as `Animate<M>`:
the mobject's own methods with their parameter types, so a misspelled method is an error.

`NumberLineConfig`, `AxesConfig` and `NumberPlaneConfig` accept any key, so a misspelled
option is ignored. `StrictNumberLineConfig`, `StrictAxesConfig` and `StrictNumberPlaneConfig`
list only the options that are read; opt in with `satisfies`:

```ts
animateOf(circle, { runTime: 2 }).shift([1, 0, 0]).scale(2);
new NumberLine({ xRange: [0, 5], includeNumbers: true } satisfies StrictNumberLineConfig);
```

`ClosedOptions<T>` removes the index signature from any options type. All of these are
types only, except `animateOf`.

## NumberLine

| Method | Does |
|---|---|
| `getTickMarks()` | Returns the tick group built at construction. |
| `getTick(x, size)` | Builds a tick at `x`, perpendicular to the line as it is now. Not added. |
| `getNumberMobject(x)`, `getNumberMobjects(...xs)` | Build labels placed as `includeNumbers` places them. Not added. `getNumberMobject(x, { direction, buff, fontSize, color })` takes its own side, distance and look. |
| `addNumbers(xValues, { excluding })` | Builds the labels and adds them, replacing earlier ones. |
| `addLabels({ value: label }, { direction, buff, fontSize, color, labelConstructor })` | Puts a custom label beside the line at each value and keeps them in `labels`, replacing earlier ones. A mobject is used as it is, a string becomes `MathTex`, a number becomes `Text`; `labelConstructor(label)` overrides that. A `Map` works too. |
| `addTicks()` | Rebuilds the tick marks for the line as it is now (after a rotation, or a change to `tickSize`), replacing the current ones. |
| `getUnitVector()` | The world-space step for one unit along the line as it is now. |
| `rotateAboutNumber(x, angle, axis)`, `rotateAboutZero(angle, axis)` | Rotate the line about the point for a number. |

Config keys: `includeTicks` (default true), `longerTickMultiple` (default 2, the length
of the `numbersWithElongatedTicks` ticks), `unitSize` (default 1, used when `length` is
not given), and `labelDirection` / `lineToNumberBuff`: the side of the line that the
number labels go on, and how far from it. The defaults are those of CE: DOWN and 0.25; LEFT
for the y-axis of `Axes` and the y- and z-axis of `ThreeDAxes`; and `DR` with 0.1 for both
axes of a `NumberPlane` or `ComplexPlane`. `addLabels` uses them too. A `labelDirection` in
`axisConfig` is for the x-axis; set that of the y-axis in `yAxisConfig`. (On a
`NumberPlane` the one in `axisConfig` is for both.) To have the numbers where versions
up to 0.28 had them, as good as: `{ lineToNumberBuff: 0.1 + 0.35 / 2 }`.

The label of a negative number has a real minus sign (U+2212), where the font has it, and its
digits are under the tick, as in CE.

How the numbers look, also on the axes of `Axes`, `ThreeDAxes`, `NumberPlane` and
`ComplexPlane` (in `axisConfig`, `xAxisConfig` and so on):

- `decimalNumberConfig`: `numDecimalPlaces`, `includeSign`, `groupWithCommas` (default
  true), `showEllipsis` and `unit`, as on `DecimalNumber`. Without `numDecimalPlaces` every
  number keeps the decimals it has, where CE writes two. Without the key, numbers are
  written as before: at most three decimals and no commas.
- `labelConstructor(text, { fontSize, color })`: builds the label from the written number,
  in which a minus is the "-" of the keyboard, so that TeX and `Number()` understand it.
  The default is a `Text`. CE takes a class here; this is a function. `addLabels` uses it
  too, unless the call has its own.

```ts
new NumberLine({ xRange: [0, 1, 0.25], includeNumbers: true, decimalNumberConfig: { numDecimalPlaces: 2 } });
new Axes({ yAxisConfig: { includeNumbers: true, decimalNumberConfig: { unit: "%" } } });
new NumberLine({ includeNumbers: true, labelConstructor: (text, { color }) => new MathTex(text, { color }) });
```

`rotation` turns a `NumberLine` around its middle, in radians, before the numbers are added,
so they stay upright; set `labelDirection` to choose their side. The axes classes turn their
own lines and ignore it.

### `Slider`

ManimGL's `Slider` shows the value of a `ValueTracker` on a small number line:

```js
import { Slider, ValueTracker } from "@johnhenry/ecmanim";

const x = new ValueTracker(0);
this.add(new Slider(x, { xRange: [-2, 2], varName: "x" }).toCorner(UL));
await this.play(x.animate.setValue(1.5));   // the tip and "x = 1.50" follow
```

Options: `xRange` ([-5, 5]), `varName` (TeX, default none), `width` (3), `arrowWidth` and
`arrowLength` (0.15), `arrowColor` (yellow), `fontSize` (0.25), `labelBuff` (0.1),
`numDecimalPlaces` (2), `tickSize` (0.05), `angle`, `labelDirection` (the side of the tip),
`addTickLabels` (true), `tickLabelFontSize` (0.17), and `numberLineConfig`,
`arrowTipConfig` and `decimalConfig` for the parts. The parts are `numberLine`, `tip`, `label`
and `decimal`. The number is drawn as glyph outlines, so in
the browser set a font first (`setDefaultFont`). Sizes are in scene units; ManimGL's font sizes are in points. A value outside
the range is shown beyond the end of the line. The picture depends on the tracker's value
alone, so a slider is as seek-safe as its tracker. To turn it use `angle`: the name and the
value stay upright then, while `rotate()` later turns the name and not the value. With a
logarithmic line (`numberLineConfig: { scaling: new LogBase(10) }`) range and value must be above 0;
give the range a step or set `addTickLabels: false`, because 1 to 1000 has 1000 labels otherwise.
It is not a control for the mouse.

## Axes

- `plotDerivativeGraph(graph, config)` plots the derivative of a plot or function, in
  CE's green unless `config.color` says otherwise.
- `plotAntiderivativeGraph(graph, { yIntercept = 0, samples = 50, ...config })` plots
  `yIntercept` plus the integral from 0 to x, by the trapezoid rule over `samples`
  points, as CE does.
- `getTangentLine(x, graph, { length = 5, color })` returns a line centred on the graph
  at `x`, at the tangent's on-screen angle.

- `plot(fn, { xRange, useSmoothing, discontinuities, dtForDerivative, ...style })` returns a
  `ParametricFunction`: a smooth curve through samples, by default 200 of them. A function
  with corners or jumps needs `useSmoothing: false` (straight lines between the samples) or
  `discontinuities: [x, ...]`, or it swings past them. `plotParametricCurve` and
  `plotPolarGraph` join their samples with straight lines.
- `plotImplicitCurve(fn, { n = 60, useSmoothing = false, ...style })` returns one
  `VMobject`, with a subpath for each branch of the curve.
- `getRiemannRectangles(graph, options)` has the defaults of CE: `dx: 0.1`, `color: [BLUE,
  GREEN]` with `gradient: true`, `strokeColor: BLACK`, `showSignedArea: true` (what goes down
  has the inverted color), `widthScaleFactor: 1.001`, over the range of the graph.
  `boundedGraph` measures from another graph, and `blend` gives the borders the color of the
  rectangle. The picture of versions up to 0.28: `{ dx: 1, color: "#58C4DD", blend: true,
  showSignedArea: false, widthScaleFactor: 1 }`, with the step of the x-axis as `dx`.
- `getSecantSlopeGroup(x, graph, { dx, dxLabel, dyLabel, includeSecantLine })` returns a group
  with the properties `dxLine`, `dfLine`, `secantLine`, `dxLabel` and `dfLabel`. As in CE `dx`
  is a tenth of the x-axis by default, and the labels are made small enough for their lines.

**Difference from CE:** `plotDerivativeGraph` plots the derivative in data space, so it is
the true dy/dx. CE derives it from the on-screen tangent angle, which gives a different
curve when the x and y unit sizes differ.

Lines from an axis to a point, and label options:

- `getLineFromAxisToPoint(index, point, { lineFunc, lineConfig, color, strokeWidth })`
  draws a line from the foot of `point` on the x-axis (`index` 0) or the y-axis
  (`index` 1) to `point`. As in CE it is a white `DashedLine` of stroke width 2
  unless the options say otherwise.
- `getHorizontalLine`, `getVerticalLineToPoint` and `getLinesToPoint` take
  `lineFunc` (a line class such as `DashedLine`) and `lineConfig` (options for
  it), as `getVerticalLine` already did. Without them they build a solid `Line`
  in the axes' colour, as before; CE's default for these is a dashed line.
- `getXAxisLabel` and `getYAxisLabel` take `edge` (place the label beside that
  edge of the axis, for example `{ edge: LEFT, direction: LEFT }`) and
  `rotation` in radians, with `rotationAxis`.
- `getGraphLabel(graph, label, { dot: true, dotConfig })` adds a `Dot` on the
  graph at the labelled point and sets it as `label.dot`.

Scatter plots, live graphs and surfaces:

- `getScatterplot(xValues, yValues, dotConfig)` (ManimGL) returns a `VGroup` with one
  `Dot` per pair of data values. ManimGL returns a `DotCloud`; here the dots are separate
  mobjects, so very large data sets are slower. A pair with a non-finite value gets no dot.
- `bindGraphToFunc(graph, func, { jagged })` (ManimGL) redraws `graph` from `func` now and
  on every frame, at the x values it was sampled at, so a function that reads a
  `ValueTracker` keeps its graph up to date. The points are joined by a smooth curve, or by
  straight segments with `jagged: true`. ManimGL's `get_discontinuities` is not
  supported: the graph is one path.
- `ThreeDAxes.getAxisLabels(x, y, z)`: a string becomes `MathTex` just past the positive end
  of its axis (a mobject is centred on the end), as on 2D `Axes`. `getZAxisLabel(label)`
  builds one, `addAxisLabels(x, y, z)` also adds them to the axes. String labels need
  MathJax: outside `render()`, and in the browser, call `await initMathTex()` first or they
  throw. The labels are flat in the
  xy-plane; `scene.addFixedOrientationMobjects(...labels.submobjects)` turns them to the
  camera.
- `ThreeDAxes.plotSurface(func, { uRange, vRange, colorscale, colorscaleAxis, ... })` (CE)
  returns the `Surface` z = `func(x, y)` in the axes' coordinates. The ranges default to
  the axes' x and y ranges, `colorscale` colours the faces by height (or by x or y with
  `colorscaleAxis` 0 or 1), and other options go to `Surface`. It is on `ThreeDAxes` only.

```js
import { Axes, ValueTracker } from "@johnhenry/ecmanim";

const axes = new Axes({ xRange: [-3, 3, 1], yRange: [-2, 2, 1] });
const a = new ValueTracker(1);
const wave = axes.bindGraphToFunc(axes.plot(Math.sin), (x) => Math.sin(a.getValue() * x));
// in construct(): this.add(axes, wave); await this.play(a.animate.setValue(3));
```

## NumberPlane faded lines

`fadedLineRatio: n` divides every grid step in `n` and draws the lines in between (CE's
`faded_line_ratio`). The default is 1, no such lines, which is also CE's default.
`fadedLineStyle` takes `strokeColor`, `strokeWidth` and `strokeOpacity`; by default they are
the grid lines' colour, half their width and half their opacity. The lines are in
`plane.fadedLines`.

## Vectors on a plane, curves on `ThreeDAxes`

```js
plane.getVector([2, 1], { color: "#FFFF00" });       // an Arrow from the plane's origin
polarPlane.getVector([2, Math.PI / 4]);              // [radius, azimuth]; CE takes x and y here

const axes = new ThreeDAxes();
axes.plotParametricCurve((t) => [Math.cos(t), Math.sin(t), t / 4], { tRange: [0, 4 * Math.PI, 0.05] });
axes.plot((x) => Math.sin(x), { xRange: [-3, 3] });  // y = f(x), in the xy-plane
```

All of them return the mobject without adding it. For z = f(x, y) use `axes.plotSurface()`.
`axes.inputToGraphPoint(x, graph)` (`i2gp`) is the point of a graph of `plot` at `x`. The option
`zNormal: [0, -1, 0]` lays the ticks of the z-axis along x, as in Manim CE; without it they lie
along y. ManimGL's `plane.getLinesParallelToAxis(axis1, axis2)` builds the grid lines along one
axis again, and those between them, as two groups.

## PolarPlane

```js
const plane = new PolarPlane({ size: 6, radiusMax: 3, azimuthStep: 12 }).addCoordinates();
const rose = plane.plotPolarGraph((a) => 2 * Math.sin(3 * a));
const tip = plane.i2gp(Math.PI / 6, rose);
const petal = plane.getArea(rose, { thetaRange: [0, Math.PI / 3] });
```

- `radiusMax` is 4 by default and `size`, the width, twice that, so a radius of 1 is 1 unit
  long. `azimuthStep` is the number of lines in a full turn, by default that of CE for the
  units: 20 for `"PI radians"` and `"TAU radians"`, 36 for `"degrees"`, 40 for `"gradians"`,
  and 1 for `azimuthUnits: null`, which writes plain parts of the turn. It need not be whole.
  The plane of versions up to 0.28 was `{ size: 6, radiusMax: 3 }`, with 12 lines for degrees.
- `addCoordinates(rValues, aValues)` writes the radii along the axis to the right, and the
  azimuths as TeX around the circle, in place of the plain ones a new plane has. `aValues` are
  parts of a full turn. `getCoordinateLabels()` returns the same two groups without adding them.
  `getRadianLabel(0.25)` is the label for a quarter turn.
- `azimuthUnits` chooses what is written. `azimuthCompactFraction: false` puts π behind the
  fraction. `azimuthLabelBuff` is the gap to the circle, and `radiusConfig` has `NumberLine`
  options for the radii.
- `azimuthOffset` (radians) and `azimuthDirection: "CW"` turn the lines and the labels. As in
  Manim CE they do not change `polarToPoint()` and the graphs.
- All these methods, `polarToPoint()` and `pointToPolar()` among them, work on the plane as it is
  when you call them, also after it was moved, scaled or turned.

## ComplexPlane

`getCoordinateLabels(...numbers)` returns the labels `addCoordinates(...numbers)` would
add, without adding them. `getDefaultCoordinateValues()` returns the values used when no
numbers are given: the real axis's ticks, then the imaginary axis's non-zero ticks.

## BarChart

`changeBarValues(values, { updateColors = true })` reshapes the existing bars when the
number of values is unchanged, so references to the bars stay valid and
`chart.animate.changeBarValues(values)` interpolates the heights. `updateColors`
re-applies `barColors`. A different number of values rebuilds the bar group.
`updateColors()` does only that.

```js
import { BarChart } from "@johnhenry/ecmanim";

const chart = new BarChart([5, -2, 3], {
  yRange: [-4, 6, 2],
  barNames: ["one", "two", "three"],
  includeBarNames: true,                    // write them at the x axis, as Manim does
  barWidth: 0.8,                            // Manim's name for barWidthRatio
  yAxisConfig: { includeNumbers: true },    // Manim has the numbers unless told otherwise
});
scene.add(chart, chart.getBarValueLabels());
```

The names stand below the axis, and above it for a negative bar. `getBarValueLabels()`
is Manim's `get_bar_labels()`: the value of each bar, in the colour of the bar.
`getBarLabels()` is something else here: the names, as a group of its own.
`labelConstructor: (text) => new MathTex(text)` makes the labels in another way.

## SampleSpace

```js
import { SampleSpace, initMathTex } from "@johnhenry/ecmanim";

await initMathTex();
const space = new SampleSpace();
space.divideHorizontally(space.completePList(0.3));          // 0.3 and the rest, 0.7
space.getSideBracesAndLabels(["P(A)", "P(\\bar A)"]);
space.addBracesAndLabels();
scene.add(space);
```

`getSideBracesAndLabels(labels, direction = LEFT)` is for the parts of
`divideHorizontally()`, `getTopBracesAndLabels(labels)` and `getBottomBracesAndLabels(labels)`
for those of `divideVertically()`. Each returns a group of the braces and the labels, and
`addBracesAndLabels()` adds what was made last for each of the two. A label is a string, set
as a formula, or a mobject. Unlike in Manim, a list of probabilities is not completed by
itself: without `completePList()` its parts fill the whole space.

## Graph layouts

`Graph` and `DiGraph` take the name of a layout, an explicit `{ id: [x, y, z] }` object, or
a function. These names need or take something in `layout_config`:

| `layout` | `layout_config` |
| --- | --- |
| `"tree"` | `root_vertex` (needed), `orientation: "up"` with the root at the bottom, `vertex_spacing: [x, y]` instead of the scale |
| `"partite"` | `partitions` (needed): one array of vertices for each column, from the bottom up; `align: "horizontal"` makes rows |
| `"kamada_kawai"` | `dist: { u: { v: 3 } }`, the distances that are wanted; otherwise the number of edges on the way |
| `"spiral"` | `resolution` (default 0.35), `equidistant` |
| `"spring"`, `"random"` | `seed`; `"spring"` also `iterations` and `k` |
| `"spectral"`, `"circular"` | nothing |

```js
import { Graph } from "@johnhenry/ecmanim";

const tree = new Graph([1, 2, 3, 4, 5], [[1, 2], [1, 3], [2, 4], [2, 5]], {
  layout: "tree", layout_config: { root_vertex: 1 }, labels: true,
});
scene.add(tree);
await scene.play(tree.animate.changeLayout("circular", { layout_scale: 3 }));
```

`graph.animate.addVertices(4)`, `addEdges([1, 4])`, `removeVertices(2)` and `removeEdges([1, 3])` draw what is new
with `Create` and take away what goes with `Uncreate`; `graph.animate({ animation: FadeIn, runTime: 2 })` changes
that. Each has to be the only method in its `.animate`. The play adds the graph when it is not there yet.

A new vertex goes to its place in `{ positions: { 4: [1, 2, 0] } }`, given as the last argument, or to the one that it had or that a
`layout` with places has for it, and otherwise to the middle of the graph.

`changeLayout(layout, { layout_scale, layout_config })` moves the vertices and takes the
edges along. The children of a vertex in a tree stand from left to right in the order of
the edges. `layout_scale` can be one number for each axis, as `[4, 2]`.

A function of your own gets `(vertices, edges, scale, layout_config)` and returns an object
or a `Map` with the place of each vertex. `Graph.from({ nodes, links })` reads the data that
d3 uses and that networkx writes with `node_link_data()`.

A vertex whose label is a text is big enough to hold it (a `LabeledDot`), as in Manim. With
`vertex_type: Dot` it is a small dot, and a label that is a mobject stays on its dot as it is.

The edges are below the vertices and their labels. An arrow of a `DiGraph` lies on the line
between the middles of its vertices and goes from outline to outline, less the `buff` in
`edge_config` (default 0), also after `updateEdges()`. A text counts by its box, and a label
that is larger than its vertex counts too. `edge_config: { buff: 0.1 }`
leaves a gap.
In a `ThreeDScene` seen from an angle what is nearer is drawn later, so an edge can be above
a vertex. There `graph.getEdgeMobjects().forEach((edge) => edge.setZIndex(-1))` puts the
edges below everything else.

`"kamada_kawai"` is slow for large graphs: about 1 second for 200 vertices and 5 for 400.

Two of the names are not what networkx does:

- **`"planar"` is the spring layout.** No planar embedding is computed, so edges can
  cross even when the graph is planar.
- **`"shell"` on its own is the circular layout**: one ring, which is also what
  networkx's `shell_layout` gives without `nlist`.

Pass the shells to get the real multi-ring layout:

```js
import { Graph } from "@johnhenry/ecmanim";

const graph = new Graph([1, 2, 3, 4, 5, 6, 7], [[1, 2], [2, 3], [4, 5]], {
  layout: "shell",
  layout_config: { nlist: [[1], [2, 3], [4, 5, 6, 7]] },   // innermost ring first
});
```

With `nlist`, ring radii step by `1 / nlist.length` of `layout_scale` (the first ring
is at the centre when it holds one vertex), and each ring starts `rotate` radians
further round than the one inside it (default `pi / nlist.length`), as networkx
does. `nlist` must name every vertex exactly once; otherwise the constructor throws.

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

Reading and building colours, as in CE's `ManimColor`:

```js
const c = Color.fromIntRgb([51, 102, 153], 0.5); // 0 to 255; alpha is 0 to 1
Color.fromRgb([0.2, 0.4, 0.6], 0.5);             // the same, 0 to 1
c.toRgb();                      // [0.2, 0.4, 0.6]; toRgba() has the alpha too
c.toIntRgb();                   // [51, 102, 153]; toIntRgba() has the alpha too
c.toHex(true);                  // "#33669980"; toHex() leaves the alpha out
Color.fromIntRgba([51, 102, 153, 128]);
```

CE tells integers and floats apart by their type. JavaScript cannot (`1` and
`1.0` are the same number), so there are two functions. `toIntRgb()` and
`toHex()` round to the nearest integer; CE rounds down.

`contrasting()` compares the luminance `0.2126 r + 0.7152 g + 0.0722 b` with
the threshold (default 0.5), as Manim Community's `ManimColor.contrasting`
does. `interpolateColorByHsl` moves hue, saturation and lightness linearly, as
ManimGL's `interpolate_color_by_hsl` does, so the hue does not take the shorter
way round the colour wheel; `Color.lerp` and `interpolateColor` stay in RGB.

`RandomColorGenerator` (Manim CE's class of the same name) picks colours from a
fixed list. Give it a seed in a scene, so the scene renders the same each time:

```js
import { RandomColorGenerator, RED, GREEN, BLUE } from "@johnhenry/ecmanim";

const pick = new RandomColorGenerator({ seed: 42, sampleColors: [RED, GREEN, BLUE] });
pick.next(); // a Color; the same sequence on every run with the same seed
```

Without `sampleColors` it picks from the named palette (`RED`, `BLUE_D`, ...);
without `seed` it follows the seed of the scene (below). The picks are not the ones CE makes for
the same seed, because CE uses Python's `random` and a longer default list.

A scene can have a seed: `new Scene({ seed: 7 })`, the config key `seed`, or
`ecmanim render --seed 7`. Then `randomColor()`, `randomBrightColor()`,
`shuffle()`, `RandomColorGenerator` without a `seed` and `random()` give the same
numbers each time `construct()` runs. `random()` is a number from 0 to 1 for your
own code; `Math.random()` does not follow the seed. Without a seed they all are
different each time. `scene.randomSeed` says which one is used.

```js
import { Scene, Dot, random, randomColor } from "@johnhenry/ecmanim";

class Stars extends Scene {
  async construct() {
    for (let i = 0; i < 50; i++) this.add(new Dot({ color: randomColor() }).moveTo([12 * random() - 6, 7 * random() - 3.5, 0]));
    await this.wait(1);
  }
}
new Stars({ seed: 7 });
```

### Colouring a group

| Method | Does |
|---|---|
| `setSubmobjectColorsByGradient(...colors)` | Gives the family members one flat colour each, evenly spaced along the gradient. |
| `setColorsByRadialGradient(center, radius = 1, inner = white, outer = black)`, `setSubmobjectColorsByRadialGradient(...)` | Colours each family member by its centre's distance from `center` (default the mobject's own centre). |
| `fadeTo(color, alpha, family = true)` | Moves each member's own colour the fraction `alpha` of the way to `color`. |
| `toOriginalColor()` | Gives the whole family this mobject's own colour. |

These count every family member that draws something, raster `Text` included.
`setColorByGradient` on a group does the same as `setSubmobjectColorsByGradient`; on a shape
it is one smooth gradient across the shape.

## Debugging: `indexLabels`, `familyTree`, `printFamily`

`indexLabels(mob)` (Manim CE's `index_labels`) returns a `VGroup` with one small
number per submobject of `mob`, each centred on its submobject. Use it to find
which index a glyph or part has, for example before `TransformMatchingTex` or
when picking parts of an SVG, then remove it:

```js
import { MathTex, indexLabels } from "@johnhenry/ecmanim";

const formula = new MathTex("e^{i\\pi} + 1 = 0");
this.add(formula, indexLabels(formula.submobjects[0]));
```

Options: `labelHeight` (default 0.15), `backgroundStrokeWidth` (default 5) and
`backgroundStrokeColor` (default black) for the outline that keeps a digit
readable on top of the shape it labels, and `raster`. Other options (`color`,
`font`, ...) go to each label.

Each label is a vector `Text`. `{ raster: true }` builds `RasterInteger` labels
instead, which are canvas text: cheaper when there are hundreds of parts, but
canvas text has no outline. `Text` is also canvas text when no vector font is
loaded (in the browser before a font has loaded, or in Node outside `render()`
without `loadVectorFont()`), and then the outline is missing too. Only direct
submobjects are labelled; pass a submobject to label its parts.

`familyTree(mob)` returns the family as an indented outline, and
`printFamily(mob)` (manim's `print_family`) logs it:

```js
import { VGroup, Circle, Square, Dot, familyTree } from "@johnhenry/ecmanim";

familyTree(new VGroup(new Circle(), new VGroup(new Square(), new Dot())));
// VGroup (2 submobjects)
//   [0] Circle
//   [1] VGroup (2 submobjects)
//     [0] Square
//     [1] Dot
```

A mobject's `name` is shown in quotes when it differs from its class. manim
prints each mobject's `repr` and `id`; here the index in the parent is shown
instead, since that is what you index with.

## Braces

`Brace` draws Manim CE's brace: a filled outline with thick shoulders and thin
ends. `glyph: "stroke"` draws the curly line of constant width it was up to 0.28.

```js
import { Brace, BraceLabel, ArcBrace, LineBrace, Square, Arc, Line, UP } from "@johnhenry/ecmanim";

const box = new Square();
const brace = new Brace(box);                      // CE's outline
const round = new Brace(box, { sharpness: 1 });    // rounder curls (default 2)
const line = new Brace(box, { glyph: "stroke" });  // a curly line, strokeWidth 4
brace.getTip();             // where the point is
brace.getBraceDirection();  // CE's get_direction(): the way it points

const arc = new Arc({ radius: 2, startAngle: 0, angle: 2 });
const outside = new ArcBrace(arc);                  // along the arc, on the outside
const along = new LineBrace(new Line([0, 0, 0], [3, 1, 0]));  // on the left of the line
```

- `sharpness` has no effect on the `"stroke"` glyph. `strokeWidth` and
  `fillOpacity` work on both; a filled brace has them at 0 and 1.
- `ArcBrace(arc, { direction })` is on the outside with `RIGHT` (the default) and
  on the inside with `LEFT`, as in CE. `LineBrace(line, { direction })` is
  ManimGL's: `UP` (the default) is the left side going from start to end.
- `getDirection()` on a brace is `VMobject`'s winding (`"CW"` or `"CCW"`), so CE's
  `get_direction()` is `getBraceDirection()` here. For a slanted filled brace it is
  square to the brace; CE's is a few degrees off.

`BraceLabel` has CE's methods for changing it later:

```js
const label = new BraceLabel(box, "x", { braceConfig: { sharpness: 1 } });
label.shiftBrace(new Square().shift([2, 0, 0]));  // brace something else; or several: [a, b]
label.changeLabel("y");                             // new text at the tip
label.changeBraceLabel(box, "z");                   // both
await scene.play(label.creationAnim());             // GrowFromCenter + FadeIn
```

## Boolean operations: `curves`

The outline that `Union`, `Intersection`, `Difference` and `Exclusion` return is made
of pieces of the inputs' own curves, as in Manim CE, so it is smooth at any size. With
`{ curves: false }` as the last argument it is a polygon with 6 straight sides per input
curve, as up to 0.28:

```js
import { Union, Circle, Square } from "@johnhenry/ecmanim";

const shape = new Union(new Circle(), new Square().shift([0.5, 0.5, 0]), { fillOpacity: 1 });
```

- Straight sides stay straight, corners stay sharp, and a curve that is only cut
  keeps its exact shape. Corners between two curves are found to within floating-point
  precision; where curves only touch, or run almost on top of each other, to about
  1/20000 of the shapes' size.
- An input with several subpaths fills even-odd, as it is drawn: letters keep
  their holes, and separate parts all count. With `curves: false`, separate parts in one
  input can be dropped.
- The number and order of points differ from the polygon's, so a `Transform` between
  the two kinds of result still works but moves differently.

## Surfaces and solids

ManimGL's 3D helpers, and CE's surface options:

```js
import {
  Sphere, SurfaceMesh, Disk3D, Square3D, VCube, VPrism, VGroup3D, Prismify, Circle, OUT,
} from "@johnhenry/ecmanim";

const ball = new Sphere({ center: [1, 0, 0], surfacePieceConfig: { strokeWidth: 0.5 } });
const wires = new SurfaceMesh(ball, { resolution: [21, 11], strokeWidth: 1 });
const disk = new Disk3D({ radius: 2 });
const tile = new Square3D({ sideLength: 2 });
const cube = new VCube({ sideLength: 2 });
const slab = new VPrism({ width: 3, height: 2, depth: 1 });
const coin = new Prismify(new Circle({ fillOpacity: 1 }), { depth: 0.2, direction: OUT });
```

- `SurfaceMesh(surface, options)` draws smooth lines of constant u, then of constant
  v, lifted `normalNudge` (0.01) off the surface. It is built from the surface as it
  is at that moment and does not follow it later; group them to move both.
- `Prismify(shape, options)` extrudes a flat shape, a shape with holes, or a group.
  Curves are cut into `curveSegments` (8) flat walls each.
- `VGroup3D(...faces, { shade, lightDirection })` shades each flat face by its
  direction; `applyShading()` does it again after a change. `VCube`, `VPrism` and
  `Prismify` are ones.
- The parameters of `Sphere` and `Cylinder` are CE's: on a sphere u is the angle
  around the z axis and v the angle from the bottom (0) to the top (pi); on a
  cylinder u is the height and v the angle. So
  `new Sphere({ vRange: [Math.PI / 2, Math.PI] })` is the upper half.
- Every surface takes `surfacePieceConfig` (the style of each face) and has
  `setURange(range)` and `setVRange(range)`, which rebuild it from its function:
  a move or turn made since it was created is undone, while a `point` option is
  kept, as the middle of the part shown. The ends of a `Cylinder` follow its range of
  u and the base of a `Cone` its range of v, given as an option or set later, and a
  part of a turned one sits where it is on the whole. `Sphere` takes `center`, the
  middle of the whole sphere even when only a patch is shown.
- `resolution` counts faces here and points in ManimGL: ManimGL's `(21, 11)` for a
  surface is `[20, 10]`. For `SurfaceMesh` it counts lines in both.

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

### Field of view (`fovy`)

```js
import { ThreeDCamera, DEGREES } from "@johnhenry/ecmanim";

const camera = new ThreeDCamera({ fovy: 45 * DEGREES }); // focalDistance 9.657 for a frame height of 8
camera.getFovy();                // 45 * DEGREES
camera.setFovy(30 * DEGREES);    // focalDistance 14.93
```

`fovy` is ManimGL's vertical field-of-view angle, in radians. It is another way to
write the focal distance, with ManimGL's own conversion:
`focalDistance = frameHeight / (2 * tan(fovy / 2))`, and `getFovy()` is the inverse.
It is not an alias: `fovy: 45 * DEGREES` is a focal distance of about 9.66, not 0.785.

- The default is unchanged. With neither option the focal distance is 20, which is a
  `fovy` of about 22.6 degrees for the default frame height of 8 (ManimGL's default is
  45 degrees).
- When both `fovy` and `focalDistance` are given to the constructor, `focalDistance` wins.
- `zoom` is not part of the angle: here zoom scales the projected picture and leaves the
  focal distance alone, so `getFovy()` does not change when you zoom.
- `setFovy` throws a `RangeError` outside (0, pi). `moveCamera()` and
  `setCameraOrientation()` take `focalDistance`, not `fovy`.

### `reorient()` and `setEulerAngles()`

```js
this.reorient(-30, 70);                       // ManimGL's frame.reorient(-30, 70)
this.reorient(0, 0, 0, [2, 1, 0], 4);         // front view, centred on (2, 1), 4 units high
this.camera.setEulerAngles({ phi: 70 * DEGREES });
```

Both take **ManimGL's angles**. ManimGL counts `theta` from the plain front view, where the
field `theta` here, as in Manim CE, is -90 degrees: `reorient(-30, 70)` is
`setCameraOrientation({ theta: -120 * DEGREES, phi: 70 * DEGREES })`. `reorient` takes degrees,
in the order theta, phi, gamma; an argument that is left out or null keeps what is set.
`center` is `frameCenter`. `height` is how many units the frame shows from top to bottom and
sets `zoom`; the perspective stays the same, while in ManimGL it goes with the height.

### `SpecialThreeDScene`

The 3D scene with ready-made settings of Manim CE 0.19.0 (CE's main branch no longer has it):

```js
import { SpecialThreeDScene } from "@johnhenry/ecmanim";

class Demo extends SpecialThreeDScene {
  async construct() {
    this.setCameraToDefaultPosition();             // phi 70, theta -110 degrees
    this.add(this.getAxes(), this.getSphere());    // radius 2, resolution [24, 48]
    await this.moveCamera({ ...this.getDefaultCameraPosition(), zoom: 2 });
  }
}
```

Change the settings with the fields `threeDAxesConfig`, `sphereConfig` and
`defaultAngledCameraPosition`, or with the constructor options of the same names.
`getSphere({ radius: 1 })` changes one sphere. CE's `cut_axes_at_radius` and
`low_quality_config` are not ported.

## `VectorScene` and `LinearTransformationScene`

```js
import { LinearTransformationScene } from "@johnhenry/ecmanim";

class Shear extends LinearTransformationScene {
  async construct() {
    this.addUnitSquare();                         // moves with the matrices
    this.addTitle("A shear");
    const v = this.addVector([2, 1]);
    this.labelVector(v, "v");
    await this.applyMatrix([[1, 1], [0, 1]]);
    await this.applyInverse([[1, 1], [0, 1]]);    // back again
    await this.applyNonlinearTransformation(([x, y]) => [x + Math.sin(y), y + Math.sin(x), 0]);
  }
}
```

On both scenes:

- `getVectorLabel(vector, label, config)` makes a name for a vector and `labelVector()` also adds
  it. A string is TeX, and one letter is set as a vector name. `config`: `atTip`, `direction`
  (`"left"` or `"right"` of the vector), `rotate` (turn it with the vector), `color`,
  `labelScaleFactor` (0.8). `getVectorLabel([x, y])` is still the column of components.
- `getBasisVectors({ iHatColor, jHatColor })`, `addBasisVectors()` and `getBasisVectorLabels()`.
- `await writeVectorCoordinates(vector)` writes the column of its coordinates beside the tip and
  returns it (`integerLabels: false` for decimals). `await coordsToVector([x, y])` plays the way
  from a column to the vector and leaves the scene as it was, unless you pass `cleanUp: false`.
- `await showGhostMovement(vector)`: a grid of dots appears, moves by the vector and is gone.
- `lockInFadedGrid()` puts a faded plane at the very back and returns it. In CE it goes into
  the background of the camera instead, where `clear()` does not reach it.
- CE's `vector_to_coords` animation is not ported: `vectorToCoords(vector)` returns the
  coordinates.

On `LinearTransformationScene`:

- `getUnitSquare({ color, opacity, strokeWidth })` and `addUnitSquare()`, which puts it under
  the vectors.
- `addTitle(title, { scaleFactor })`: at the top edge and above everything else.
- `applyInverse(matrix)` and `applyInverseTranspose(matrix)`. A matrix without an inverse
  throws a `RangeError`.
- `applyFunction(fn)` moves every point `p` to `fn(p)`; vectors stay straight.
  `applyNonlinearTransformation(fn)` first cuts the lines of the plane in short pieces, so
  that they bend. Both take 3 seconds unless you pass `runTime`.

Unlike Manim CE's, the `add...` methods and `labelVector` have no `animate` option and return
what they added; play an animation of the `get...` form instead, for example
`play(new Write(this.getVectorLabel(v, "v")))`.

What else can go with the matrices:

- `addTransformableLabel(vector, "v")`: the label goes with its vector and becomes "L(v)".
  `transformationName` is the "L"; `newLabel` is another text. A label from `labelVector()`
  stays where it is.
- `addMovingMobject(mob, target?)`: the center is transformed and the shape stays; with
  `target` it becomes that on the way.
- `addBackgroundMobject(...mobs)`: stays where it is, below everything that is transformed.
- `new LinearTransformationScene({ leaveGhostVectors: true })` leaves a faded copy of the
  vectors, their labels and the moving mobjects at every transformation, under the vectors.
  `getGhostVectors()` has one group for each.

## `fixInFrame()` and `fixOrientation()` on a mobject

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

Both calls apply to the mobject and all its submobjects. The flag is read
under a 3D camera by the Canvas renderer's z-buffer path and by the Three/WebGL
renderer, the same as `addFixedInFrameMobjects`. A 2D camera, and a 3D camera
with `disableZBuffer` on the Canvas renderer, draw the mobject through the
camera as usual.

`fixOrientation()` is the same for a label at a point in space: its centre
moves with the camera, and it stays turned to the viewer. It sets the flag of
`ThreeDScene.addFixedOrientationMobjects()`; `unfixOrientation()` and
`isFixedOrientation()` go with it. A group, such as a formula, is placed as one,
by the centre of the outermost mobject with the flag, and keeps its shape. A mobject with both flags is drawn as fixed
in the frame. A highlight about one glyph of such a label, or about a part of a mobject that is fixed in the frame
(`Circumscribe`, `Flash`, `FocusOn` and the like), is placed as the label is.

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
mobject (that is `Mobject.replace`).

`remove()`, and so `bringToFront` and `bringToBack`, take a mobject out of the
group that holds it, as in Manim Community. The other members take the place of
the group in `scene.mobjects`. The group object keeps all its members, but the
scene does not have it any more: its updaters do not run, and what you add to
it is not drawn, until you add the group again.

A shape with an outline of its own, such as a square with a label added to it,
stays. The label stays in its `submobjects` and moves with it, and is not drawn
until it is added again. `getMobjectFamilyMembers()` leaves it out. If you draw
a scene yourself, give the renderer `scene.mobjects` itself, not a copy of the
list: the list knows which parts are out.

## Subcaptions, updaters and background of a scene, `skip()`

```ts
scene.addSubcaption("Hello square!", { duration: 2 });   // from now on, for 2 seconds
await scene.play(new Create(square), { subcaption: "It is drawn." }); // for as long as the play
```

`render()` writes them beside the video as `<name>.srt`, which players show over it when asked
to. `subcaptionDuration` and `subcaptionOffset` change the time, and `scene.subcaptions` is the
list, in the form that `serializeSrt()` takes. They are not drawn into the picture; for that see
[captions](captions-audio.md). With a range of animations (`-n`) the times are those of the shorter
video, and what was said outside of it is left out. A render without subcaptions writes no file and
deletes none, so an `.srt` of an earlier render stays: delete it yourself.

- `scene.addUpdater((dt) => ...)` runs in every frame, after the updaters of the mobjects.
  `scene.removeUpdater(fn)` takes it out. Such a scene draws every frame of a `wait()` and keeps
  none for the next render, unless the function has a `hashExtra`.
- `scene.setBackgroundColor("#123456")` changes the background from the next frame on. It takes what
  other colors take, and `#rrggbbaa` for an opacity; a text that is no color is an error. Whether the
  video has transparency is decided before the scene runs, by `background` or `transparent`.
- `await scene.skip(async () => { ... })` runs the plays in it at once: every animation goes to
  its end, nothing is drawn, and the clock does not move. Sounds and subcaptions that it adds are
  left out. A `wait()` in it calls the updaters once, with its whole time as `dt`. One with a stop
  condition, also `waitUntil(fn)`, goes step by step and ends when the condition is met.
- `scene.getMobjectCopies()` gives a copy of each mobject of the scene.

## `wait()` with a stop condition, `waitUntil(fn)`, frozen holds

```js
// Hold until the tracker passes 3, and for 10 seconds at the most.
await this.wait(10, { stopCondition: () => tracker.getValue() >= 3 });
await this.wait({ duration: 10, stopCondition: () => tracker.getValue() >= 3 }); // the same
await this.waitUntil(() => tracker.getValue() >= 3, 10);                         // the same (ManimGL; default limit 60 s)

await this.wait(2, { frozenFrame: true });  // hold the picture: updaters and spawned tasks do not run
```

The condition is called after each frame, so the hold is at least one frame long and ends
on the frame where it turns true. `waitUntil("name")` with a string is still the named time
event.

A hold with a stop condition is **never taken from the partial-movie cache**: its length is
only known by running it, so it is rendered on every render (other segments are still
reused). The condition also runs on passes that draw nothing (a frame range, a parallel
worker's other segments, a seek, `discoverSegments`), so the hold has the same length
everywhere; it must depend only on scene state, not on the clock of the machine. A backend
that implements `scene.onSegment` sees `uncached: true` on such a segment and must not
answer it from a cache of its own.

`frozenFrame: true` does not run updaters or spawned tasks during the hold; the scene clock
still advances. It is ignored together with a `stopCondition`, as in Manim CE, and a frozen
hold is cached like any other.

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

## `Code` languages

`language` picks the keywords and the comment, string and number syntax:

| `language` | also |
|---|---|
| `js` (default), `ts`, `python` | `javascript`, `typescript`, `py` |
| `json` | |
| `bash` | `sh`, `shell`, `zsh` |
| `rust` | `rs` |
| `c` | `h` |
| `cpp` | `c++`, `cc`, `cxx`, `hpp` |
| `go` | `golang` |
| `java` | |
| `sql` | |
| `html` | `htm` |
| `xml` | `svg` |
| `css` | |

In `html`, `<script>` is coloured as `js` and `<style>` as `css`; `xml` treats them as any
other element. Tag names, CSS properties and `@` rules have the keyword colour, attribute
values the string colour.

Any other name is coloured as `js`. Block comments and strings that span lines (Rust and
C++ raw strings, Go backquotes, Java text blocks) are followed from line to line, except
in `js`, `ts` and `python`, which are read one line at a time and have no block comments.

```js
new Code("fn main() {\n    let mut n = 1_000u32; // count\n}", { language: "rust" });
```

## `Code` themes, background and files

```js
new Code(source, { theme: "github-dark" });
new Code(source, {
  theme: "solarized-light",
  backgroundConfig: { buff: 0.5, cornerRadius: 0.2, strokeWidth: 1, strokeColor: "#93a1a1" },
  paragraphConfig: { fontSize: 0.4, lineSpacing: 0.2 },
});

import { loadCode } from "@johnhenry/ecmanim/node";
const code = await loadCode("src/main.rs", { theme: "nord" }); // language from .rs
```

- `theme` (CE's `formatter_style`) sets the token colours, the line numbers and the
  background. `Code.themes` lists the names: `monokai`, `github-dark`, `dracula`, `nord`,
  `one-dark`, `gruvbox-dark`, `solarized-dark`, `material`, `vim`, `default`,
  `solarized-light`, `gruvbox-light`, `friendly`, `vs` and `xcode`. The colours are those of
  Pygments, which CE uses; `Code` knows five kinds of token, so a theme has fewer colours
  here. Any other name throws. Without `theme` the colours are as before: close to
  `monokai`, with a darker comment.
- `style`, `backgroundColor` and `backgroundConfig.fillColor` win over the theme. `style`
  takes `lineNumber` too.
- `backgroundConfig` (CE's `background_config`) has the options of the background's
  `Rectangle`, and `buff`, the room around the code (default 0.3).
- `paragraphConfig` (CE's `paragraph_config`) has the `Text` options; it is the same as
  giving them directly, and wins over those. A colour in it is ignored, as in CE.
- `loadCode(path, config)` (CE's `code_file`) reads a file in Node (or fetches an
  `http(s)` URL) and fetches a URL in the browser. `codeLanguageOf(fileName)` is how it picks the language.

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

## `StreamLines` with CE's Euler stepping

`StreamLines` integrates each line with 4th-order Runge-Kutta over `xRange` /
`yRange` (default -3 to 3). `integrator: "euler"` builds the lines the way
Manim CE does instead, so a ported scene gets the same curves:

```js
import { StreamLines } from "@johnhenry/ecmanim";

const field = ([x, y]) => [Math.sin(y / 2), Math.cos(x / 2), 0];
const lines = new StreamLines(field, { integrator: "euler", strokeWidth: 2 });
```

With `"euler"`:

- `xRange` and `yRange` default to the frame rounded outwards (-8 to 8 and -4 to
  4), with step 0.5, and include their upper end.
- Each start point is moved by up to `noiseFactor / 2` per coordinate
  (`noiseFactor` defaults to half the y step). The offsets come from the same
  generator CE uses (NumPy's `default_rng(0)`), so they are the same on every
  run and equal to CE's.
- A line takes steps of `p + dt * func(p)` for `virtualTime`, and stops before
  the first point further than `padding` (default 3) outside the ranges.
- At most about `maxAnchorsPerLine` points are kept, joined by a smooth curve.
- `zRange`, or `threeDimensions: true`, starts lines at several depths.

`noiseFactor`, `padding`, `zRange` and `threeDimensions` are read only with
`"euler"`. The default integrator is unchanged.

**Differences from CE that remain:** each line has one colour, from the average
field strength along it (CE samples a background image, or colours per anchor
in 3D), and there is no single-colour `color` option or `opacity` option. The
start offsets include a small z offset even for a flat field, as in CE.

## Scene input events: `scene.on()`

A scene keeps a list of input listeners, the base of ManimGL's `on_mouse_*` /
`on_key_*` handlers. Event names follow the DOM: `pointerdown`, `pointermove`,
`pointerup`, `wheel`, `keydown` and `keyup`; any other string works for events
of your own.

```js
class Demo extends Scene {
  async construct() {
    const dot = new Dot();
    this.add(dot);
    const stop = this.on("pointermove", (event) => {
      if (event.point) dot.moveTo(event.point);   // scene coordinates
    });
    this.on("keydown", (event) => { if (event.key === "Escape") stop(); });
    await this.wait(10);
  }
}
```

- `on(type, handler)` returns a function that removes the listener;
  `off(type, handler)` removes one, `off(type)` all of that type, and
  `listenerCount(type)` counts them.
- The handler gets one event object: `type`, `time` (scene time in seconds),
  `scene`, and whatever applies of `point`, `pixel`, `button`, `buttons`,
  `deltaX`, `deltaY`, `key`, `code`, the modifier keys and `originalEvent`.
- `scene._emit(type, data)` delivers an event. It is what an input source
  calls, and what a test calls to drive a listener by hand.

**What is not built yet:** nothing turns real pointer or key input into these
events. The browser player, `<manim-player>` and Studio do not emit them, and
there are no mobject-level listeners (`mob.on("click")`); `onClick` / `onHover`
of `attachInteractiveCamera` are unchanged. Until that wiring exists a listener
only runs when your own code calls `_emit`. A Node render never emits, so
listeners there do nothing and the output is the same with or without them.

While a recording runs (`record`, `recordVideo`, `recordMp4`, `recordGif`, ...)
events are ignored, so the file does not depend on what was pressed during the
recording. Pass `liveInput: true` to the recorder to deliver them anyway. The
switch is `scene.acceptsEvents`.

`camera.fromPixel([px, py])` is the inverse of `camera.toPixel()` for a 2D
camera: canvas pixels to scene coordinates on the z = 0 plane, with zoom, roll
and camera effects taken into account. A `ThreeDCamera` returns `null`, because
a pixel is a whole line of 3D points there; `camera.rayFromPixel([px, py])`
returns that line as `{ origin, direction }`. A `MappingCamera` returns `null`.

## `registerFont(source, family)`

Manim CE's `register_font`: give a font a family name, then use the name as a
`Text` font.

```js
import { registerFont, Text } from "@johnhenry/ecmanim/node";

await registerFont("./fonts/Inter-Regular.ttf", "Inter");
const title = new Text("Hello", { font: "Inter" });   // Inter's outlines
```

There are two versions with the same name.

- **`@johnhenry/ecmanim/node`**: `source` is a font file path, font bytes
  (`ArrayBuffer` or a typed array), an `http(s):` URL, or a parsed opentype.js
  font. The family is registered for vector text and also with the canvas
  (`@napi-rs/canvas` `GlobalFonts`), so text the canvas draws (`RasterText`,
  `RasterDecimalNumber`, `Text`'s raster fallback) uses the same font for the same
  name. The canvas is loaded lazily, so the canvas registration is queued and
  applied when a render, a frame seeker, a parallel worker or the CLI sets up
  its fonts (at once if that has already happened). `registerFontSync(source, family)` does the same without a
  promise (it cannot take a URL).
- **`@johnhenry/ecmanim`** (browser-safe): `source` is a URL to fetch, font
  bytes, or a parsed font. Vector text only; it knows nothing about a canvas.
  `registerFontSync(font, family)` takes a parsed opentype.js font.

Also exported: `getRegisteredFont(family)` (the parsed font or `undefined`) and
`unregisterFont(family)`.

What it does and does not do:

- Family names are matched case-insensitively. Registering a name again
  replaces the font; mobjects built earlier keep the font they were built with.
- A string `font` that is **not** registered behaves as before: vector `Text`
  uses the default font, and the string reaches only the raster path.
- `Text`, `VText`, `DecimalNumber` and `VectorDecimalNumber` resolve a string `font` through the
  registry. One family name maps to one font file: `weight` and `slant` do not
  pick another file (register the bold file under its own name).
- A parsed font that does not carry its bytes cannot be handed to the canvas;
  it is registered for vector text only.
- `renderParallel` passes the main thread's registrations to its workers.
- Register before calling `render()` (or at the top of the scene module). The
  registered fonts are then part of the partial-cache key, so changing the file
  behind a name re-renders; a font first registered inside `construct()` is
  drawn, but is not part of that render's key.
- `unregisterFont` removes the vector registration; a family already given to
  the canvas stays there for the life of the process.
- `Text.fontList()` gives the registered names in alphabetical order. Manim's
  `font_list()` has the fonts of the system as well; vector text cannot use
  those before they are registered, so they are not listed.
- `new Text("Hi", { font: "Intr", warnMissingFont: true })` warns, once for each
  name, that the name is not registered. In Manim this is on by default; here
  it is off, because a name such as `"sans-serif"` is not registered either.
- `t2f` gives occurrences of a substring a font of their own, by registered name
  or as a parsed font: `new Text("let x = 1", { t2f: { x: "Fira Code" } })`. There
  is no kerning across the change of font.

### `MarkupText` tags

`MarkupText` reads the tags of Manim CE. Each styles the text between it and its
closing tag only; inside another one the inner one counts.

| Tag | Effect |
|---|---|
| `<b>`, `<i>` | bold and italic, both emulated from the one font |
| `<u>`, `<s>` | a line under or through the text, where the font says |
| `<sub>`, `<sup>` | 0.7 times the size, lowered or raised |
| `<big>`, `<small>` | 1.2 times larger or smaller |
| `<tt>` | the font registered as `monospace`; without one the font around it |
| `<color col="RED">` | colour |
| `<gradient from="RED" to="BLUE">` | colours from the first to the last glyph |
| `<span ...>` | `foreground` (or `color`), `font_family` (or `face`), `font_size` (or `size`), `font_weight`, `font_style`, `underline`, `strikethrough` |

`font_size` takes points (`"24pt"`), 1024ths of a point (`"24576"`), a
percentage, `larger`, `smaller`, or a name from `xx-small` to `xx-large`, which
counts from the size of the whole text. Write `&lt;` for `<` and `&amp;` for `&`;
`&gt;`, `&quot;`, `&apos;`, `&nbsp;` and numbers such as `&#955;` work as well.

`underline` of a `<span>` draws one line for every value but `none`, so `double`
looks like `single`, and `underline_color` has no effect.

The lines of `<u>` and `<s>` come after the glyphs in `submobjects` and are not
in `chars`; so `setColorByT2c()` colours the glyphs and leaves the lines, while
`setColor()` and the option `t2c` colour both. With `width` lines are broken by the sizes of plain text. Without a
vector font the tags are only left out.

`Paragraph` has `setAllLinesAlignments("right")` and `setLineAlignment("center", 0)`
(both work with `.animate`), and `paragraph.chars.get(1).get(0)` is the first
glyph of its second line.

## `scene.saveState()` and `scene.restoreState()`

ManimGL's scene checkpoint (`SceneState`): take a snapshot of the whole scene
and rewind to it later.

```js
scene.add(title, group);
await scene.wait(1);
const state = scene.saveState();

await scene.play(group.animate.shift([2, 0, 0]));
scene.add(extra);

scene.restoreState(state);   // or scene.restoreState(): the latest saveState()
```

A state holds a copy of every scene mobject, the draw order, the foreground
list, the camera and the scene clock. `restoreState()` puts all of it back:

- **Mobjects.** The original mobjects are kept and get their saved data back,
  member by member. References your code holds stay valid, including
  references to the children of a group, and updaters stay attached. Mobjects
  added since the save leave the scene; removed ones come back. (This is not
  `mobject.become()`, which replaces a mobject's children with copies.)
- **Camera.** The camera's plain fields (`frameCenter`, `frameWidth`,
  `frameHeight`, `zoom`, `rotation`, a `ThreeDCamera`'s `phi` / `theta` /
  `gamma` / `focalDistance`, and so on) and a `MovingCameraScene`'s frame
  mobject. The camera object itself is not replaced. Also whether an ambient camera rotation
  of a `ThreeDScene` is on.
- **Clock.** `scene.time`, `scene.frameCount` and `scene.playCount`, and the
  play, time-event and sound records made since the save are dropped. Running
  the same steps again after a restore lands on the same times and frames.

Limits:

- **It throws while a render is writing frames** (`render()`,
  `renderParallel()`, the browser recorders): frames already written cannot be
  rewound. `scene.writingFrames` says whether that is the case. It is meant
  for previews and checkpoint-style live coding. To put single mobjects back
  during a render, use `mobject.saveState()` and `mobject.restore()` or the
  `Restore` animation; they do not touch the clock.
- Not restored: sections, background tasks started with `spawn()`, observers,
  function tracks, markers and camera effects.
- `saveState()` copies every mobject, so call it at checkpoints, not every
  frame. The copies do not use up mobject ids.
- Not done yet (tracked in #159): the Studio cell mode.

`scene.checkpoint(name)` takes a snapshot under a name, and `scene.restoreState(name)` goes
back to it. Any number of them can exist; the same name again replaces the old one.

`scene.undo()` rewinds to where the last step started: a `play()`, a `wait()` or a
`ThreeDScene`'s `moveCamera()`. `scene.redo()` takes that back until the next step. Both return
whether there was anything to do.
They need a number of steps first, because each step copies every mobject:

```js
scene.undoDepth = 20;
await scene.play(new Create(circle));
await scene.play(circle.animate.shift(RIGHT));
scene.undo();   // circle is back in the middle, and so is the clock
scene.undo();   // circle is gone
scene.redo();
```

- A `play()` that waits for an anchor (`at`) counts as two steps, the wait and the play.
- What the animations of a step change goes back too when it is not in the scene, such as a
  `ValueTracker`: after `undo()` of `scene.play(t.animate.setValue(2))`, `t` has its old value.
  An object that only an updater or your own code changes cannot be found: add it to the scene.
  `saveState()` and `checkpoint()` know no animations, so for them add a tracker to the scene.
- What `restoreState()` does not restore otherwise, `undo()` does not either.
- A lower `undoDepth` drops the older steps, 0 all of them, at the next step, `undo()` or `redo()`. While a file is rendered nothing is
  remembered.
- `undo()`, `redo()` and `restoreState()` throw during a `play()`, `wait()` or `moveCamera()`
  that has not ended, so await it first. Only the `stopCondition` of a `wait()` may call
  `restoreState()`.

## `TimeVaryingVectorField`

ManimGL's `TimeVaryingVectorField`: an arrow field whose function also takes a
time, `func(point, time)`. It extends `ArrowVectorField` and takes the same
options (`xRange`, `yRange`, `step`, colours, `lengthFunc`, ...).

```js
import { TimeVaryingVectorField, ValueTracker } from "@johnhenry/ecmanim";

const swirl = ([x, y], t) => [Math.cos(t) - y, Math.sin(t) + x, 0];

// 1. As in ManimGL: it animates by itself.
const field = new TimeVaryingVectorField(swirl);
scene.add(field);
await scene.wait(3);            // field.time goes 0 -> 3

// 2. Driven by a clock you pass in.
const clock = new ValueTracker(0);
const pure = new TimeVaryingVectorField(swirl, { time: clock });
scene.add(clock, pure);
await scene.play(clock.animate.setValue(3), { runTime: 3 });
```

There are two modes, chosen by the `time` option:

| | Default (no `time`) | `time: ValueTracker` or `() => number` |
|---|---|---|
| Where time comes from | The field's own `time`, starting at 0; an updater adds each frame's `dt` (`incrementTime(dt)`) | The clock, read at construction and on every frame |
| Seek-safe | **No.** The state depends on every earlier frame, so seeking to a time means replaying from the start | **Yes**, if the clock is: the arrows are a function of the clock's value alone |
| Use it for | Code ported from ManimGL | Studio scrubbing, `renderParallel`, anything that seeks |

In both modes the updater carries `hashExtra`, so a cached hold is not reused
for a different time. The field function and a function used as clock cannot be
read, so holds of such a field are drawn on every render unless the function
has a `hashExtra` property ([cli.md](cli.md), "Segments that are drawn every
time").

- `field.time` reads the time the arrows are drawn at; `setTime(t)` (or
  assigning `field.time`) redraws at `t`, and `incrementTime(dt)` adds to it.
  In clock mode the next frame reads the clock again, so the clock wins.
- `updateVectors()` redraws every arrow from the function at the current
  time. Each arrow keeps its place in `field.submobjects`; its tip is rebuilt.
- `field.usesClock` is `true` in clock mode.
- `copy()` gives the copy its own time and its own time updater.
- ManimGL's constructor takes a coordinate system as its second argument; here
  the second argument is the `ArrowVectorField` options.

## What a vector field can do

`VectorField`, `ArrowVectorField` and `StreamLines` have the methods of Manim CE:

```js
import { ArrowVectorField, VectorField } from "@johnhenry/ecmanim";

const swirl = ([x, y]) => [-y, x, 0];
const field = new ArrowVectorField(swirl, { xRange: [-4, 4, 1], yRange: [-2, 2, 1] });

field.nudge(dot, 0.5);                     // move the dot along the field for half a second
dot.addUpdater(field.getNudgeUpdater());   // all the time; getNudgeUpdater(2) is twice as fast
field.startSubmobjectMovement();           // the arrows themselves drift, until
field.stopSubmobjectMovement();
field.fitToCoordinateSystem(axes);         // its points are coordinates of the axes
new ArrowVectorField(VectorField.shiftFunc(swirl, [1, 0, 0])); // the field moved by 1
new ArrowVectorField(VectorField.scaleFunc(swirl, 2));         // swirl of 2 * point
```

- `nudge(mob, dt = 1, substeps = 1, pointwise = false)` takes `substeps` Runge-Kutta steps. With
  `pointwise` every point flows, so the shape changes. `nudgeSubmobjects()` does it to each arrow.
- `color` gives the whole field one color, and `zRange` more than one layer of arrows.
- Different from CE: `colorScheme` gets the point, not the vector there; the arrows cover -3 to 3 unless
  you give ranges, not the whole frame; and the default `lengthFunc` makes weak vectors shorter.
  CE's is `(norm) => 0.45 / (1 + Math.exp(-norm))`.

## Moving along a vector field

ManimGL's three functions. Each adds an updater to the mobject and returns the mobject:

```js
import { moveAlongVectorField, moveSubmobjectsAlongVectorField, movePointsAlongVectorField } from "@johnhenry/ecmanim";

const swirl = ([x, y]) => [-y, x, 0];
moveAlongVectorField(dot, swirl);               // the dot moves with velocity swirl(its center)
moveSubmobjectsAlongVectorField(dots, swirl);   // each child of the group on its own
movePointsAlongVectorField(square, (x, y) => [-y, x], axes); // every point: the shape changes
this.add(dot, dots, square);
await this.wait(3);
```

- The function of the first two gets a point `[x, y, z]`, like that of `ArrowVectorField`.
  That of `movePointsAlongVectorField` gets and returns coordinates of the axes.
- Each frame is one step of `velocity * dt`, as in ManimGL. A higher frame rate follows the
  field more closely.
- **Not seek-safe:** the place depends on every earlier frame, so seeking to a time means
  replaying from the start.
- Children more than a frame width or height away from the origin stop. Where the field has no
  finite value nothing moves.
- `mobject.clearUpdaters()` stops it.

## `AnimatedStreamLines`

ManimGL's stream lines that keep flowing by themselves:

```js
import { StreamLines, AnimatedStreamLines } from "@johnhenry/ecmanim";

const lines = new StreamLines(([x, y]) => [-y, x, 0], { virtualTime: 2 });
this.add(new AnimatedStreamLines(lines, { lagRange: 1 }));   // not `lines` itself
await this.wait(4);
```

Options: `lagRange` (4: each line first waits up to that many seconds), `rateMultiple` (1, the
speed) and `lineAnimConfig` (options of the flash of each line, default
`{ rateFunc: linear, timeWidth: 1 }`). One run of a line takes `virtualTime / rateMultiple`
seconds. The waits are the same on every render. The picture depends only on `elapsed`, the
seconds it has been flowing; that is counted by an updater, so seeking means replaying.

`StreamLines.startAnimation()` is Manim CE's form of the same idea. ManimGL thins the flash
towards its ends; here it has one width.

