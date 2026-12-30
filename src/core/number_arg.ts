// Checks for arguments that must be numbers. Without them a wrong value ends
// up as NaN points: the mobject is gone from the picture, with no error.

/**
 * True when arithmetic with `v` gives a finite number. A string such as "2"
 * and `null` always did (JavaScript converts them), so they still pass.
 */
export function isNumeric(v: unknown): boolean {
  return typeof v === "number" ? v - v === 0 : v != null ? typeof v !== "symbol" && Number.isFinite(Number(v)) : v === null;
}

const shown = (v: unknown): string =>
  typeof v === "string" ? JSON.stringify(v) : Array.isArray(v) ? "an array" : typeof v === "function" ? "a function"
    : v !== null && typeof v === "object" ? `an object${Object.keys(v).length && Object.keys(v).length < 5 ? ` with ${Object.keys(v).join(", ")}` : ""}` : String(v);

/** The error for a value that is not a number. `what` names it, e.g. "rotate(): the angle". */
export function notANumber(what: string, v: unknown): TypeError {
  return new TypeError(`${what} must be a finite number, got ${shown(v)}.`);
}

/** Throws a TypeError unless `v` is a number; returns it as it is. */
export function numberArg<T>(v: T, what: string): T {
  if (!isNumeric(v)) throw notANumber(what, v);
  return v;
}

/** Throws a RangeError unless `step` is above 0 and the ends of `range` are finite: else a loop over it never ends. */
export function rangeArg(what: string, range: readonly number[], step: number = range[2]): void {
  if (!(step > 0) || !Number.isFinite(range[1] - range[0])) {
    // JSON would write null for NaN and Infinity.
    throw new RangeError(`${what} must be [min, max, step > 0], got [${[range[0], range[1], step].join(", ")}].`);
  }
}

/** Checks the options `keys` of `config` that are given (not null or absent). */
export function numberOptions(name: string, config: any, ...keys: string[]): void {
  for (const k of keys) {
    const v = config?.[k];
    if (v != null && !isNumeric(v)) throw notANumber(`${name}: ${k}`, v);
  }
}

/** An options object in the place of a number: `rotate({ angle: PI })`, as `rotate(angle=PI)` in Manim CE. */
export function isNamed<T>(v: T): v is Exclude<Extract<T, object>, readonly any[]> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !Array.isArray((v as any).submobjects);
}

/**
 * The number given by name, or the value itself. `{ angle: PI }` with `key`
 * "angle" gives PI; an object without that key is returned as it is, for the
 * check that follows to refuse.
 */
export function byName<T>(v: T | Record<string, any>, key: string): T {
  return (isNamed(v) && (v as any)[key] !== undefined ? (v as any)[key] : v) as T;
}
