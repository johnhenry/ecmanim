---
title: "Manim helper methods"
description: "Small manim (Community and ManimGL) helper methods ported to ecmanim: colour conversions, scene z-order and accessors, 3D camera accessors, fixInFrame, withConfig and Code line-number offsets."
---

# Manim helper methods

Small helpers that manim scripts use and that port one-to-one. Each is
additive: nothing here changes what existing code does. All are exported from
`@johnhenry/ecmanim`.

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
