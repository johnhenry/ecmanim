---
title: "Manim helper methods"
description: "Small Manim CE and ManimGL helpers on mobjects, updaters, matrices, tables, Tex parts, number lines, axes, the complex plane and bar charts, with what each one does and where it differs from manim."
---

# Manim helper methods

Helpers ported from Manim CE and ManimGL so a manim scene needs fewer rewrites. They are
part of the manim parity work tracked in
[#114](https://github.com/johnhenry/ecmanim/issues/114). Everything here is exported from
`@johnhenry/ecmanim`; names are the camelCase form of the manim name.

## Animations and paths

- `GrowArrow(arrow)` grows an arrow, tip included, out of its start point. It is a
  `GrowFromPoint` and takes the same options.
- The path functions that `Transform`'s `pathFunc` option takes are exported:
  `straightPath()`, `pathAlongArc(angle, axis)`, `clockwisePath()`,
  `counterclockwisePath()`, `pathAlongCircles(angle, circlesCenters, axis)` and
  `spiralPath(angle, axis)`.
