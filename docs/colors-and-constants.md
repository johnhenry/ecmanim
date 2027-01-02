---
title: Colours and constants
description: "Every named colour with its hex value, the D3 colour scales, the colour conversion functions, and the direction, spacing and default constants."
---

# Colours and constants

Everything here is exported from `@johnhenry/ecmanim` (and so from the `/node`,
`/browser` and `/browser-three` entry points).

A colour option takes any of: a hex string (`"#58C4DD"`, with an optional alpha
pair), a CSS name (`"steelblue"`) or function (`"rgb(88 196 221 / 50%)"`,
`"hsl(191, 66%, 61%)"`), a name from the tables below as a string (`"BLUE_C"`), an
`[r, g, b]` array or `{ r, g, b }` object with channels from 0 to 1, or a
`Color`. The constants below are plain hex strings.

```js
import { Circle, BLUE_C, Color } from "@johnhenry/ecmanim";

new Circle({ color: BLUE_C });
new Circle({ color: "BLUE_C" });          // the same
Color.parse(BLUE_C).lighter(0.3).toHex(); // "#8ad6e7"
```

A name written in capitals is looked up in the tables here first, so `"RED"` is
manim's `#FC6255` and `"red"` is CSS's `#ff0000`.

## Named colours

### Families, light to dark

Each family has five shades, `_A` the lightest and `_E` the darkest. The name
without a letter is the `_C` shade.

| Family | `_A` | `_B` | `_C` | `_D` | `_E` |
|---|---|---|---|---|---|
| `BLUE` | `BLUE_A` `#C7E9F1` | `BLUE_B` `#9CDCEB` | `BLUE_C` `#58C4DD` | `BLUE_D` `#29ABCA` | `BLUE_E` `#1C758A` |
| `TEAL` | `TEAL_A` `#ACEAD7` | `TEAL_B` `#76DDC0` | `TEAL_C` `#5CD0B3` | `TEAL_D` `#55C1A7` | `TEAL_E` `#49A88F` |
| `GREEN` | `GREEN_A` `#C9E2AE` | `GREEN_B` `#A6CF8C` | `GREEN_C` `#83C167` | `GREEN_D` `#77B05D` | `GREEN_E` `#699C52` |
| `YELLOW` | `YELLOW_A` `#FFF1B6` | `YELLOW_B` `#FFEA94` | `YELLOW_C` `#FFFF00` | `YELLOW_D` `#F4D345` | `YELLOW_E` `#E8C11C` |
| `GOLD` | `GOLD_A` `#F7C797` | `GOLD_B` `#F9B775` | `GOLD_C` `#F0AC5F` | `GOLD_D` `#E1A158` | `GOLD_E` `#C78D46` |
| `RED` | `RED_A` `#F7A1A3` | `RED_B` `#FF8080` | `RED_C` `#FC6255` | `RED_D` `#E65A4C` | `RED_E` `#CF5044` |
| `MAROON` | `MAROON_A` `#ECABC1` | `MAROON_B` `#EC92AB` | `MAROON_C` `#C55F73` | `MAROON_D` `#A24D61` | `MAROON_E` `#94424F` |
| `PURPLE` | `PURPLE_A` `#CAA3E8` | `PURPLE_B` `#B189C6` | `PURPLE_C` `#9A72AC` | `PURPLE_D` `#715582` | `PURPLE_E` `#644172` |
| `GRAY` | `GRAY_A` `#DDDDDD` | `GRAY_B` `#BBBBBB` | `GRAY_C` `#888888` | `GRAY_D` `#444444` | `GRAY_E` `#222222` |

`GREY`, `GREY_A`, `GREY_B`, `GREY_C`, `GREY_D` and `GREY_E` are the same values as `GRAY` and its shades.

### Single colours

| Name | Value |
|---|---|
| `WHITE` | `#FFFFFF` |
| `BLACK` | `#000000` |
| `LIGHTER_GRAY`, `LIGHTER_GREY` | `#DDDDDD` |
| `LIGHT_GRAY`, `LIGHT_GREY` | `#BBBBBB` |
| `DARK_GRAY`, `DARK_GREY` | `#444444` |
| `DARKER_GRAY`, `DARKER_GREY` | `#222222` |
| `GRAY_BROWN`, `GREY_BROWN` | `#736357` |
| `LIGHT_BROWN` | `#CD853F` |
| `DARK_BROWN` | `#8B4513` |
| `DARK_BLUE` | `#236B8E` |
| `ORANGE` | `#FF862F` |
| `PINK` | `#D147BD` |
| `LIGHT_PINK` | `#DC75CD` |
| `PURE_RED` | `#FF0000` |
| `PURE_GREEN` | `#00FF00` |
| `PURE_BLUE` | `#0000FF` |
| `PURE_CYAN` | `#00FFFF` |
| `PURE_MAGENTA` | `#FF00FF` |
| `PURE_YELLOW` | `#FFFF00` |
| `LOGO_WHITE` | `#ECE7E2` |
| `LOGO_GREEN` | `#87C2A5` |
| `LOGO_BLUE` | `#525893` |
| `LOGO_RED` | `#E07A5F` |
| `LOGO_BLACK` | `#343434` |

### Large palettes

Each is an object of name to hex string. As a string, a name takes the palette
as a prefix: `X11.CORAL` is also `"X11_CORAL"`. Every key is in capitals.

| Object | Colours | From |
|---|---|---|
| `X11` | 504 | the X11 colour names |
| `XKCD` | 922 | the xkcd colour survey |
| `SVGNAMES` | 151 | the SVG names of LaTeX's `xcolor`; a few differ by one step from CSS |
| `DVIPSNAMES` | 68 | the `dvips` names of LaTeX's `xcolor` |
| `BS381` | 287 | British Standard 381C, by number and by name |
| `AS2700` | 206 | Australian Standard 2700, by code and name |

`registerColors()` puts the names of this page in the plugin registry, where
`Color.parse` finds them. Importing the package has already called it, and a
second call does nothing. For names of your own, see [Plugins](plugins.md).

## Scales for data

The categorical schemes are arrays of hex strings; a scale function takes a
number from 0 to 1 (clamped) and returns a hex string. The names and values
follow D3.

| Name | Is |
|---|---|
| `schemeCategory10`, `schemeTableau10`, `schemeObservable10` | Ten colours for categories. |
| `schemeBlues` | `schemeBlues[k]` is a light-to-dark list of `k` blues, for `k` from 3 to 9. |
| `interpolateBlues`, `interpolateBuPu` | One direction, light to dark. |
| `interpolateViridis`, `interpolateTurbo` | One direction, through several hues. |
| `interpolatePiYG`, `interpolateBrBG`, `interpolateSpectral` | Two directions around a pale middle. |
| `interpolateRainbow` | Cyclic: 0 and 1 are the same colour. |
| `interpolateTerrain` | Green through yellow to near white, for height maps. |
| `makeInterpolator(stops)` | A scale of your own, through evenly spaced hex stops, mixed in RGB. |
| `interpolateHcl(a, b)` | A scale between two colours in LCh, the short way round the hues, so the middle does not turn grey or dark. |
| `interpolateHsvLong(hsv(h, s, v), hsv(h, s, v))` | A scale in HSV that does not take the short way: the hue runs straight from one number to the other. `hsv()` makes its arguments: hue in degrees, the rest from 0 to 1. |

```js
import { interpolateTurbo, makeInterpolator, interpolateHcl } from "@johnhenry/ecmanim";

interpolateTurbo(0.5);                                 // "#95fb51"
makeInterpolator(["#000000", "#ff0000", "#ffffff"])(0.75); // "#ff8080"
interpolateHcl("#ff0000", "#0000ff")(0.5);             // "#fa0080"
```

## Converting and mixing

Each takes any colour a colour option takes, unless the table says otherwise.

| Function | Returns |
|---|---|
| `colorToRgb(c)`, `colorToRgba(c)` | `[r, g, b]` or `[r, g, b, a]`, each from 0 to 1. |
| `colorToIntRgb(c)` | `[r, g, b]` as whole numbers from 0 to 255. |
| `rgbToColor([r, g, b])`, `rgbaToColor([r, g, b, a])` | A `Color`, from channels from 0 to 1. |
| `hexToRgb(hex)`, `rgbToHex([r, g, b])` | Between a hex string and channels from 0 to 1. |
| `invertColor(c)` | The RGB complement, alpha kept. |
| `averageColor(...colors)` | The mean of each channel, alpha included. White for no colours. |
| `colorGradient(colors, length)` | `length` colours evenly spaced along the given stops, both ends included. |
| `getShadedRgb(rgb, point, unitNormal, lightSource)` | Manim's shading of a surface: `rgb` moved up to half way to white where the surface faces the light, and darkened by up to half where it faces away. |

`interpolateColor`, `interpolateColorByHsl`, HSL conversions, `contrasting()`
and `RandomColorGenerator` are in
[Manim helper methods](manim-helpers.md#colour-hsl-invert-integer-contrast).

## Directions and angles

Points and directions are `[x, y, z]`: x to the right, y up, z out of the screen.

| Name | Value |
|---|---|
| `ORIGIN` | `[0, 0, 0]` |
| `UP`, `DOWN` | `[0, 1, 0]`, `[0, -1, 0]` |
| `RIGHT`, `LEFT` | `[1, 0, 0]`, `[-1, 0, 0]` |
| `OUT`, `IN` | `[0, 0, 1]`, `[0, 0, -1]` |
| `UL`, `UR` | `[-1, 1, 0]`, `[1, 1, 0]` |
| `DL`, `DR` | `[-1, -1, 0]`, `[1, -1, 0]` |
| `X_AXIS`, `Y_AXIS`, `Z_AXIS` | `[1, 0, 0]`, `[0, 1, 0]`, `[0, 0, 1]`: the same as `RIGHT`, `UP` and `OUT`, for an `axis` option. |
| `PI`, `TAU` | Half a turn and a whole turn, in radians. |
| `DEGREES` | One degree in radians: `45 * DEGREES`. |

`UL`, `UR`, `DL` and `DR` are not unit vectors; their length is the square root of 2.

## The frame, spacing and defaults

Lengths are in scene units; the default frame is 8 units high.

| Name | Value | Is |
|---|---|---|
| `FRAME_HEIGHT`, `FRAME_WIDTH` | `8`, `14.222` | The default 16:9 frame. |
| `FRAME_Y_RADIUS`, `FRAME_X_RADIUS` | `4`, `7.111` | Half of each. |
| `TOP`, `BOTTOM` | `[0, 4, 0]`, `[0, -4, 0]` | The middle of the upper and lower edge of that frame. |
| `LEFT_SIDE`, `RIGHT_SIDE` | `[-7.111, 0, 0]`, `[7.111, 0, 0]` | The middle of the left and right edge. |
| `SMALL_BUFF` | `0.1` | |
| `MED_SMALL_BUFF` | `0.25` | |
| `MED_LARGE_BUFF` | `0.5` | |
| `LARGE_BUFF` | `1` | |
| `DEFAULT_MOBJECT_TO_MOBJECT_BUFFER` | `0.25` | Manim's gap for `nextTo`. |
| `DEFAULT_MOBJECT_TO_EDGE_BUFFER` | `0.5` | Manim's gap for `toEdge` and `toCorner`. |
| `DEFAULT_STROKE_WIDTH` | `4` | |
| `DEFAULT_DOT_RADIUS` | `0.08` | |
| `DEFAULT_ARROW_TIP_LENGTH` | `0.35` | |
| `DEFAULT_FONT_SIZE` | `48` | In points, as in manim. `Text` takes scene units: `fontSizePt(DEFAULT_FONT_SIZE)` is its default 0.7. |
| `DEFAULT_FRAME_RATE` | `60` | Manim's. `render()` uses the `fps` of the quality instead. |
| `EPSILON` | `1e-8` | |

These are values to use in your own scenes. They follow the default frame and do
not change with a camera or a render size, and changing a default of the
library is done with its options, not here.

`QUALITIES` holds the render presets by name, each `{ pixelWidth, pixelHeight, fps }`:

| `quality` | Size | fps |
|---|---|---|
| `low` | 854 x 480 | 15 |
| `medium` (default) | 1280 x 720 | 30 |
| `high` | 1920 x 1080 | 60 |
| `fourk` | 3840 x 2160 | 60 |
| `production` | 2560 x 1440 | 60 |

Every backend reads this table: Node, the browser, `renderGL()` and the `Player`.
A name that is not in it is ignored, with one warning on the console.
