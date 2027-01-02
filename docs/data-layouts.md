---
title: "Layouts and shapes for data"
description: "Hierarchies (treemap, pack, tree), links, chords, contours, maps, flocks, noise, and the small number and date helpers around them, with the results of d3."
---

# Layouts and shapes for data

These functions turn data into numbers: places, radii, angles and points. They draw nothing. You make
the mobjects from the result, so every part of a chart can be animated on its own. Most of them
are ports of d3 with the same results. Everything here is exported from the package root. For scales and colours, see
[Colours and constants](colors-and-constants.md#scales-for-data).

## Hierarchies

`hierarchy(data, children?)` and `stratify({ id, parentId })(rows)` make a tree of `HierarchyNode`s. A
layout then writes the places into the nodes.

```ts
const root = hierarchy(files).sum((d) => d.bytes ?? 0).sort((a, b) => b.value! - a.value!);
treemap().size([10, 6]).tile(treemapBinary).padding(0.05)(root);
for (const leaf of root.leaves()) {
  const w = leaf.x1! - leaf.x0!, h = leaf.y1! - leaf.y0!;
  scene.add(new Rectangle({ width: w, height: h }).moveTo([leaf.x0! + w / 2 - 5, 3 - leaf.y0! - h / 2, 0]));
}
```

A node has `data`, `parent`, `children`, `depth`, `height` and, after `sum()` or `count()`, `value`.

| Method | |
|---|---|
| `sum(value)`, `count()` | Set `value`: the sum over the node and all below it, or the number of leaves |
| `sort(compare)` | Order the children |
| `each`, `eachBefore`, `eachAfter`, `find` | Visit the nodes: by level, parents first, children first; the first match |
| `descendants()`, `leaves()`, `ancestors()`, `path(other)`, `links()` | Lists of nodes, and of `{ source, target }` |

| Layout | Writes | Needs `sum()` |
|---|---|---|
| `treemap()` | `x0`, `y0`, `x1`, `y1`: nested rectangles | yes |
| `partition()` | the same: one band for each level (an icicle; a sunburst when read as angles) | yes |
| `pack()` | `x`, `y`, `r`: circles in circles | yes |
| `tree()`, `cluster()` | `x`, `y`: a tidy tree; `cluster()` puts all leaves on one level | no |

`y` grows downwards in all of them, as in d3.

How a treemap divides a rectangle is its `tile()`:

| Tile | |
|---|---|
| `treemapSquarify` | Rectangles close to the golden ratio. The default |
| `treemapBinary` | Halves of about the same value, again and again |
| `treemapDice` | Children side by side |
| `treemapSlice` | Children under each other |
| `treemapSliceDice` | One of the two, in turn for each level |

`packSiblings(circles)` places circles that have an `r` close together around the origin, and
`packEnclose(circles)` gives the smallest circle `{ x, y, r }` around placed ones:

```ts
const dots = packSiblings([{ r: 1 }, { r: 1 }, { r: 0.5 }]);   // adds x and y
const around = packEnclose(dots)!;
```

## Lines between points

| Function | Returns |
|---|---|
| `linkHorizontalPoints(from, to)` | The four points of a cubic curve that leaves and arrives horizontally, for `new CubicBezier()` |
| `linkVerticalPoints(from, to)` | The same, vertically: for a tree from top to bottom |
| `linkRadialPoints({ angle, radius }, { angle, radius }, samples = 16)` | Points along such a curve around the origin |
| `radialPoint(angle, radius)` | The point at an angle that starts at 12 o'clock and runs clockwise, as all angles in d3 |
| `basisBeziers(points)` | A smooth curve *near* the points (a B-spline), which begins and ends on them |
| `bundleBeziers(points, beta = 0.85)` | The same, pulled towards the straight line: 0 is the line, 1 is `basisBeziers()` |
| `bezierChainMobject(chain, style?)` | A mobject from the result of the last two |

Edges that run together along a tree are `bundleBeziers()` over `a.path(b)`:

```ts
const way = a.path(b).map((n) => radialPoint(n.x!, n.y!));
scene.add(bezierChainMobject(bundleBeziers(way), { strokeColor: BLUE, strokeWidth: 1 }));
```

## Chords

`chord({ padAngle })(matrix)` gives the groups and chords of a matrix of flows.
`ribbonPoints({ source, target, radius })` is the outline of one chord as four segments, `"arc"` or
`"quad"`, each with `from` and `to`. `chordAngleToPoint(angle, radius)` turns an angle of a group into
`[x, y]`.

## Contours

`contours({ size: [w, h] }).contour(values, threshold)` gives the areas where a grid of values is at
least the threshold. `contourThresholds(values, count)` picks about `count` round thresholds for them.

## Maps

`loadGeoJSON(textOrObject, options)` returns a `GeoMap`, a group with one member for each feature.

```ts
const map = loadGeoJSON(await readFile("countries.geojson", "utf8"), { width: 12, projection: "equirectangular" });
map.byName("Kenya").setFill(RED, 1);
scene.add(map, new Dot(map.project([36.8, -1.3])));   // longitude, latitude
```

- `hasRegion(name)` and `byName(name)` find a feature by its property `name`, or the one that
  `nameProperty` says. `byName()` throws when there is none, with a list of the names.
- The projections are `mercator`, which is the default and is cut at ±85.05°, and `equirectangular`. You can pass a
  function `(longitude, latitude) => [x, y]` instead, and `"none"` for data that is already flat.
- `width` is 8 by default. `simplifyTolerance` leaves out points, in scene units.

## Flocks

`boidsSimulation({ count, seed, bounds, ... })` is a `BoidsSimulation`: birds that keep apart, fly in the same
direction and stay together. `step(dt)` moves them on. `positions()`,
`velocities()` and `headings()` (angles) say where they are. The same `seed` gives the same flight.

## Noise

All of them take a seed and give the same numbers each time. The results lie between about -1 and 1.

| Function | |
|---|---|
| `valueNoise1D(seed)` | `(x) => number`, smooth: for something that drifts over time |
| `simplex2D(seed)` | `(x, y) => number`, smooth: for terrain and flow |
| `fbm(noise, { octaves = 4, lacunarity = 2, gain = 0.5 })` | Adds finer layers to a 2D noise |

## Arrays, ticks and number formats

| Function | |
|---|---|
| `descending(a, b)` | For `sort()`; the other way round is `ascending` |
| `rangeOf(start, stop, step = 1)` | Numbers from `start` up to, but without, `stop`. With one argument, from 0 |
| `rollups(values, reduce, key)` | Groups by `key`, each reduced to one value, as `[key, value]` pairs; `rollup()` gives a `Map` |
| `tickStep(start, stop, count)` | The distance between about `count` round ticks |
| `tickIncrement(start, stop, count)` | The same, but below 1 as a negative inverse: -10 means 0.1. That avoids rounding errors |
| `niceExtent(start, stop, count)` | The range, widened to whole ticks |
| `formatSpecifierAuto(a, b, count)` | The specifier for `format()` that shows those ticks with just enough decimals |
| `LinearBase` | The scale of an axis that is not logarithmic. Pass a `LogBase` as `scaling` for one that is |

```ts
rangeOf(0, 1, 0.25);            // [0, 0.25, 0.5, 0.75]
niceExtent(0.3, 9.7, 5);        // [0, 10]
format(formatSpecifierAuto(0, 1, 5))(0.2);   // "0.2"
```

## Dates in UTC

`utcDay`, `utcMonday`, `utcSunday`, `utcMonth` and `utcYear` have the methods of d3's intervals, and
ignore the time zone of the computer:

```ts
utcMonth.floor(new Date("2027-03-17T12:00Z"));          // 2027-03-01
utcMonday.ceil(new Date("2027-03-17T12:00Z"));          // 2027-03-22
utcMonth.offset(new Date("2027-01-01T00:00Z"), 2);      // 2027-03-01
utcDay.count(new Date("2027-01-01"), new Date("2027-02-01"));   // 31
utcYear.range(new Date("2025-01-01"), new Date("2028-01-01"));  // three dates
```
