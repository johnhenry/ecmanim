// Shared fast-check generators for the property tests (#177). Import by path
// from a test file; nothing here is part of the package.
//
// Values are kept in the range scenes use (coordinates within +-100 scene
// units, parameters in [0, 1]) so a tolerance can be stated in absolute terms.

import * as fc from "fast-check";

/** Runs per property. Small enough for `npm test`; raise it locally with FC_NUM_RUNS. */
export const NUM_RUNS = Number(process.env.FC_NUM_RUNS) || 200;

/**
 * fc.assert with this repo's defaults. Await it: fast-check 5 reports a
 * failure through the returned promise. The seed is fixed so a run is the
 * same on every machine; set FC_SEED to explore other inputs. A failure
 * prints the seed and the shrunk counterexample.
 */
export async function check<Ts>(property: fc.Property<Ts>, params: fc.Parameters<Ts> = {}): Promise<void> {
  await fc.assert(property, { numRuns: NUM_RUNS, seed: Number(process.env.FC_SEED) || 20261223, ...params });
}

/** True when two numbers are equal, treating -0 and 0 as the same (assert.equal does not). */
export const same = (a: number, b: number): boolean => a === b;

/**
 * Numbers spread evenly over [min, max], ends included. `fc.double` picks
 * evenly among all floating point numbers, and most of those are next to 0 (#499).
 */
export const even = (min: number, max: number): fc.Arbitrary<number> =>
  fc.integer({ min: 0, max: 2 ** 30 }).map((k) => min + ((max - min) * k) / 2 ** 30);

/** A parameter in [0, 1], ends included. */
export const unit = (): fc.Arbitrary<number> => even(0, 1);

/** A parameter strictly inside (0, 1), away from the ends by `margin`. */
export const interior = (margin = 1e-3): fc.Arbitrary<number> => even(margin, 1 - margin);

/** A finite scene coordinate. */
export const coord = (limit = 100): fc.Arbitrary<number> => even(-limit, limit);

/** A point [x, y, z]. */
export const point = (limit = 100): fc.Arbitrary<number[]> => fc.tuple(coord(limit), coord(limit), coord(limit)).map((p) => [...p]);

/** The four control points of a cubic Bezier. */
export const cubic = (limit = 100): fc.Arbitrary<number[][]> =>
  fc.tuple(point(limit), point(limit), point(limit), point(limit)).map((c) => [...c]);

/** Two parameters with t0 < t1, at least `gap` apart, both in [0, 1]. */
export const orderedPair = (gap = 1e-3): fc.Arbitrary<[number, number]> =>
  fc.tuple(unit(), unit())
    .map(([a, b]): [number, number] => (a <= b ? [a, b] : [b, a]))
    .filter(([a, b]) => b - a >= gap);

/** Largest absolute difference between two points. */
export function distance(a: number[], b: number[]): number {
  let d = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d = Math.max(d, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return d;
}
