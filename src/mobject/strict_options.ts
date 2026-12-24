// Closed ("strict") versions of option types whose public interface carries a
// `[key: string]: any` index signature. The open interfaces accept any key, so
// a misspelled option is silently ignored; these list exactly the options the
// class reads, so a misspelling is a type error. Opt in where you build the
// options:
//
//   new NumberLine({ xRange: [0, 5], inculdeNumbers: true } satisfies StrictNumberLineConfig);
//   //                                ~~~~~~~~~~~~~~ error: did you mean includeNumbers?
//
// Types only: nothing here exists at run time, and the classes still take the
// open interfaces (which stay as they are until 1.0).

import type { NumberLineConfig, AxesConfig, NumberPlaneConfig } from "./coordinate_systems.ts";
import type { ColorLike } from "../core/types.ts";

/** `T` without its index signature: only the keys it declares by name. */
export type ClosedOptions<T> = {
  [K in keyof T as string extends K ? never : number extends K ? never : symbol extends K ? never : K]: T[K];
};

/** Every option `NumberLine` reads, and nothing else. */
export type StrictNumberLineConfig = ClosedOptions<NumberLineConfig>;

/** Every option `Axes` reads, and nothing else. The per-axis configs are strict too. */
export type StrictAxesConfig = Omit<ClosedOptions<AxesConfig>, "axisConfig" | "xAxisConfig" | "yAxisConfig"> & {
  /** Arrow tips on both axes (default true; `axisConfig.includeTip` wins when set). */
  tips?: boolean;
  axisConfig?: StrictNumberLineConfig;
  xAxisConfig?: StrictNumberLineConfig;
  yAxisConfig?: StrictNumberLineConfig;
};

/** Every option `NumberPlane` reads, and nothing else. */
export type StrictNumberPlaneConfig = StrictAxesConfig & {
  backgroundLineStyle?: {
    color?: ColorLike;
    /** manim spelling (stroke_color); same as `color`. */
    strokeColor?: ColorLike;
    strokeWidth?: number;
    strokeOpacity?: number;
  };
  fadedLineRatio?: number;
  fadedLineStyle?: {
    color?: ColorLike;
    strokeColor?: ColorLike;
    strokeWidth?: number;
    strokeOpacity?: number;
  };
};
