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
// Internal: not exported from the package barrel. Only anchored plays whose
// hold moved the clock call it, so un-anchored scenes are unchanged.

const HOOK = "_retargetAfterHold";

/** Attach a re-derive hook to an animation (non-enumerable, so hashing and
 *  serialization that walk own properties don't see it). */
export function setRetargetAfterHold(anim: any, fn: () => void): void {
  Object.defineProperty(anim, HOOK, { value: fn, configurable: true, writable: true, enumerable: false });
}

/**
 * Re-derive `anim`'s target (and every nested child's) from current mobject
 * state. `.animate` builders replay their recorded edits on a fresh copy;
 * animations with a hook run it; groups (`animations`) and wrappers
 * (`animation`, e.g. Repeat) are walked. Anything else is left as it is.
 */
export function retargetAfterHold(anim: any, seen: Set<any> = new Set()): void {
  if (anim == null || (typeof anim !== "object" && typeof anim !== "function") || seen.has(anim)) return;
  seen.add(anim);
  if (anim._isAnimateBuilder) {
    anim._retarget?.();
    return;
  }
  const hook = anim[HOOK];
  if (typeof hook === "function") hook.call(anim);
  if (Array.isArray(anim.animations)) for (const child of anim.animations) retargetAfterHold(child, seen);
  if (anim.animation && typeof anim.animation === "object") retargetAfterHold(anim.animation, seen);
}
