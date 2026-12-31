// Putting values into an ffmpeg filter graph. A filter graph is one string
// with its own syntax, so a value from outside goes through one of these two.
// Pure and node-free.

/**
 * `value` as the value of an ffmpeg filter option, read back exactly as given.
 * ffmpeg unescapes it twice: once as a part of the filter graph and once as an
 * option of the filter.
 */
export function filterValue(value: string): string {
  const option = value.replace(/[\\':\s]/g, "\\$&");
  return option.replace(/[\\'[\],;\s]/g, "\\$&");
}

/** `value` as a finite number; throws an Error naming `what` for anything else. */
export function filterNumber(what: string, value: unknown): number {
  const n = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(n)) throw new Error(`${what} must be a number, got ${JSON.stringify(value) ?? String(value)}`);
  return n;
}
