/** A complex number as an object; also accepted as a [re, im] tuple. */
export interface Complex {
  re: number;
  im: number;
}

export type ComplexLike = Complex | number[] | number;

/** @internal */
export const isComplex = (value: unknown): value is Complex | number[] => typeof value === "object" && value !== null;

/** @internal */
export function toReIm(value: ComplexLike): [number, number] {
  if (typeof value === "number") return [value, 0];
  if (Array.isArray(value)) return [value[0] ?? 0, value[1] ?? 0];
  return [value.re ?? 0, value.im ?? 0];
}
