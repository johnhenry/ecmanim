// Re-deriving targets after an anchored play()'s hold.
//
// A play() anchored with `at` / `offset` holds (a wait) before it starts. An
// animation that computed its target from a mobject's state when it was
// CONSTRUCTED -- a `.animate` builder, or ApplyFunction / ApplyMatrix /
// ScaleInPlace-style "transform the mobject into a modified copy of itself" --
// would then tween towards where the mobject was before the hold, undoing any
// motion updaters made meanwhile. The anchored play() calls
// retargetAfterHold() on every animation it was given (recursing into
// groups) so each one re-derives its target from the mobject's state at the
// moment the play actually starts: exactly as if it had been built there.
//
// A Succession does the same when the turn of an animation comes, except for
// what Manim CE fixes when it is written: `.animate` and the point of the
// Grow animations.
//
// Internal: not exported from the package barrel.

const HOOK = "_retargetAfterHold";

interface Hook {
  run: () => void;
  /** CE fixes it when the animation is written, so only a hold derives it again. */
  written?: boolean;
  /** What `run` works with and the target as written does not show, such as the function; for the cache key. */
  key?: unknown[];
}

/** Attach a re-derive hook to an animation (non-enumerable, so hashing and
 *  serialization that walk own properties don't see it). */
export function setRetargetAfterHold(anim: any, run: () => void, more: Omit<Hook, "run"> = {}): void {
  Object.defineProperty(anim, HOOK, { value: { run, ...more } satisfies Hook, configurable: true, writable: true, enumerable: false });
}

/** What wraps another animation: Repeat, ChangeSpeed, TransformAnimations. */
const innerOf = (anim: any): any[] => [anim.animation, anim.wrapped, anim.startAnim, anim.endAnim];

/** Calls `visit` with the hook of `anim` and of every animation inside it. */
function eachHook(anim: any, visit: (hook: Hook) => void, seen: Set<any> = new Set()): void {
  if (anim == null || typeof anim !== "object" || seen.has(anim)) return;
  seen.add(anim);
  if (anim[HOOK]) visit(anim[HOOK]);
  if (Array.isArray(anim.animations)) for (const child of anim.animations) eachHook(child, visit, seen);
  for (const inner of innerOf(anim)) eachHook(inner, visit, seen);
}

/** The turn of `anim` in a Succession has come: derive its target from its mobject as it is now, as CE does in `begin()`. */
export function retargetInTurn(anim: any): void {
  eachHook(anim, (hook) => { if (!hook.written) hook.run(); });
}

/** For the cache key of a Succession: what {@link retargetInTurn} works with. */
export function retargetKeys(anim: any): unknown[] {
  const keys: unknown[] = [];
  eachHook(anim, (hook) => { if (!hook.written && hook.key) keys.push(...hook.key); });
  return keys;
}

/**
 * Re-derive `anim`'s target (and every nested child's) from current mobject
 * state. `.animate` builders replay their recorded edits on a fresh copy;
 * animations with a hook run it; groups (`animations`) and wrappers
 * (Repeat, ChangeSpeed, TransformAnimations) are walked. Anything else is left as it is.
 */
export function retargetAfterHold(anim: any, seen: Set<any> = new Set()): void {
  if (anim == null || (typeof anim !== "object" && typeof anim !== "function") || seen.has(anim)) return;
  seen.add(anim);
  if (anim._isAnimateBuilder) {
    anim._retarget?.();
    return;
  }
  anim[HOOK]?.run();
  if (Array.isArray(anim.animations)) for (const child of anim.animations) retargetAfterHold(child, seen);
  for (const inner of innerOf(anim)) if (inner && typeof inner === "object") retargetAfterHold(inner, seen);
}
