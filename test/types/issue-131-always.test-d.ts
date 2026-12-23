// #131: always() / fAlways() check the method name and its arguments.
// Compiled (never run) by `npm run type-check`.

import { always, fAlways, Square, Dot } from "../../src/index.ts";
import type { Mobject } from "../../src/index.ts";

const square = new Square();
const dot = new Dot();

// The mobject comes back with its own type.
const same: Square = always(square, "nextTo", dot, [0, 1, 0]);
void same;
always(square, "nextTo", dot, [0, 1, 0], { buff: 0.5 });
always(square, "setOpacity", 0.5);
fAlways(square, "nextTo", () => dot, () => [0, 1, 0]);
fAlways(square, "setOpacity", () => 0.5);
// Works through the base type too.
const anyMob: Mobject = square;
always(anyMob, "moveTo", [0, 0, 0]);

// @ts-expect-error not a method name
always(square, "noSuchMethod");
// @ts-expect-error a field, not a method
always(square, "points");
// @ts-expect-error wrong argument type
always(square, "setOpacity", "half");
// @ts-expect-error fAlways takes functions, not values
fAlways(square, "setOpacity", 0.5);
// @ts-expect-error the generator returns the wrong type
fAlways(square, "setOpacity", () => "half");
