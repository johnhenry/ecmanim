// The random numbers that follow the seed of a scene (#146). Everything here
// that would call Math.random() calls random() instead: without a seed it is
// Math.random(), with one the sequence is the same each time a scene is built.
import { config } from "../_config.ts";
import { currentSceneRun } from "./noise.ts";

/** By scene run: the seed of its scene, and how far its sequence is. */
const runs = new WeakMap<object, { seed: number | null; state: number }>();
/** Outside of a run: the fields and the constructor of a scene, or a script of its own. */
let outside: { seed: number | null; state: number } | null = null;

/** The seed as a number, or null when none is set. Throws for something else. */
export function checkSeed(seed: unknown, what = "seed"): number | null {
  if (seed === undefined || seed === null) return null;
  if (!Number.isSafeInteger(seed)) throw new TypeError(`${what} must be a whole number, got ${typeof seed === "number" ? seed : JSON.stringify(seed) ?? typeof seed}`);
  return seed as number;
}

const start = (seed: number | null) => ({ seed, state: (seed ?? 0) >>> 0 });

/** @internal Start the sequence of the scene run that is going on. */
export function startRandom(seed: number | null): void {
  const run = currentSceneRun();
  if (run) runs.set(run, start(seed));
}

/** @internal A scene, or a file with scenes, is made: its fields and its constructor draw from the start too, unless it is made inside a run. */
export function startRandomOfFields(seed: number | null): void {
  if (!currentSceneRun()) outside = start(seed);
}

/**
 * A random number from 0 up to 1, that follows the seed: the option `seed` of
 * the `Scene`, else the config key `seed`. Each run of `construct()` starts the
 * sequence again, so a scene that is built twice, or in several workers, draws
 * the same. Without a seed it is `Math.random()`.
 */
export function random(): number {
  const run = currentSceneRun();
  let at = run ? runs.get(run) : outside;
  if (!at || (!run && at.seed === null)) {
    at = start(checkSeed(config.seed, "config: seed"));
    if (run) runs.set(run, at);
    else outside = at;
  }
  if (at.seed === null) return Math.random();
  // mulberry32
  const s = at.state = (at.state + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
