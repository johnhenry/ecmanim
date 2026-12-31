// Type tests for #179: the typed `.animate` accessor and the closed option types.
// Compiled (never run) by `npm run type-check` via tsconfig.test-types.json. A
// line marked @ts-expect-error must be a type error: if it stops being one,
// the compile fails here.

import { Circle, NumberLine, Axes, NumberPlane, animateOf } from "../../src/index.ts";
import type {
  Animate, StrictNumberLineConfig, StrictAxesConfig, StrictNumberPlaneConfig, ClosedOptions,
  NumberLineConfig, AxesConfig, NumberPlaneConfig, Transform,
} from "../../src/index.ts";

type IsEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;

// --- Animate<M> / animateOf ---------------------------------------------------
const circle = new Circle();
const a = animateOf(circle);
export type _animateOfType = Expect<IsEqual<typeof a, Animate<Circle>>>;

// Methods chain, with the mobject's own parameter types.
export const chained: Animate<Circle> = a.shift([1, 0, 0]).scale(2).setColor("#ff0000");
export const built: Transform = a.shift([1, 0, 0]).build();
// The call form: options, or a function on the animated copy (typed as the mobject).
export const withOptions: Animate<Circle> = animateOf(circle, { runTime: 2 }).shift([1, 0, 0]);
export const called: Animate<Circle> = a({ runTime: 2 });
export const withFn: Animate<Circle> = a((c) => c.scale(2));

// @ts-expect-error a method the mobject does not have
a.shfit([1, 0, 0]);
// @ts-expect-error wrong argument type
a.scale("big");
// @ts-expect-error a field is not a builder method
a.points;
// @ts-expect-error the function receives the mobject type
a((c) => c.noSuchMethod());

// `mob.animate` itself is unchanged: still `any`, so existing code compiles as before.
export type _animateStaysAny = Expect<IsEqual<Circle["animate"], any>>;
export const untyped: number = circle.animate.anything.goes(1);

// --- closed option types --------------------------------------------------------
// Everything the open interfaces declare is still accepted.
export const line = {
  xRange: [0, 5, 1], length: 6, includeNumbers: true, numbersToExclude: [0], labelDirection: [0, -1, 0],
} satisfies StrictNumberLineConfig;
export const axes = {
  xRange: [0, 5], yRange: [0, 3], xLength: 6, tips: false,
  axisConfig: { includeNumbers: true }, xAxisConfig: { fontSize: 0.3 }, yAxisConfig: { includeTip: false },
} satisfies StrictAxesConfig;
export const plane = {
  xRange: [-4, 4], backgroundLineStyle: { strokeColor: "#29ABCA", strokeWidth: 2, strokeOpacity: 0.5 },
} satisfies StrictNumberPlaneConfig;

// A strict config goes wherever the open one is expected.
new NumberLine(line);
new Axes(axes);
new NumberPlane(plane);

// @ts-expect-error misspelled option
export const badLine = { xRange: [0, 5], inculdeNumbers: true } satisfies StrictNumberLineConfig;
// @ts-expect-error misspelled option
export const badAxes = { xRnage: [0, 5] } satisfies StrictAxesConfig;
// @ts-expect-error misspelled option inside a per-axis config
export const badAxis = { axisConfig: { includeNumber: true } } satisfies StrictAxesConfig;
// @ts-expect-error misspelled option
export const badPlane = { backgroundLineStyles: {} } satisfies StrictNumberPlaneConfig;
// @ts-expect-error misspelled key of the background line style
export const badStyle = { backgroundLineStyle: { strokeColour: "#fff" } } satisfies StrictNumberPlaneConfig;
// @ts-expect-error wrong value type
export const badType = { includeNumbers: "yes" } satisfies StrictNumberLineConfig;

// The open interfaces are unchanged: an unknown key is still accepted there.
export const open1: NumberLineConfig = { anythingElse: 1 };
export const open2: AxesConfig = { somePluginOption: true };
export const open3: NumberPlaneConfig = { somePluginOption: true };

// ClosedOptions removes only the index signature.
export type _closed = Expect<IsEqual<ClosedOptions<{ a?: number; [key: string]: any }>, { a?: number }>>;
export type _closedKeys = Expect<IsEqual<keyof StrictNumberLineConfig, (
  "xRange" | "range" | "length" | "color" | "tickSize" | "includeNumbers" | "numbersToInclude" | "numbersWithElongatedTicks" | "includeTip" |
  "fontSize" | "scaling" | "numbersToExclude" | "excludeOriginTick" | "includeTicks" | "longerTickMultiple" | "unitSize" | "labelDirection" | "lineToNumberBuff" |
  "rotation" | "labelConstructor" | "decimalNumberConfig"
)>>;
