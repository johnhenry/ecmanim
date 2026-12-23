---
title: "Manim helper methods"
description: "Small manim (Community and ManimGL) helper methods ported to ecmanim: colour conversions, scene z-order and accessors, 3D camera accessors, fixInFrame, withConfig, Code line-number offsets and odeSolutionPoints."
---

# Manim helper methods

Small helpers that manim scripts use and that port one-to-one. Each is
additive: nothing here changes what existing code does. They are exported from
`@johnhenry/ecmanim`, except `withConfig`, which is in `@johnhenry/ecmanim/node`
with the rest of the config API.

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
