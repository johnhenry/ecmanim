// Animations that put one mobject in the scene in the place of another when
// they end: the matching transforms, ReplacementTransform, Code.edit(),
// diffDiagrams, and Code.diffTo() when another one goes on from its result.
// In a group such an animation ends when its own time is over, and one that
// comes after it begins only then (see AnimationGroup).

import { preserveMobjectIds, transplantFamilyState } from "../mobject/Mobject.ts";
import type { Mobject } from "../mobject/Mobject.ts";

export interface Swap {
  source: Mobject;
  target: Mobject;
  /** The animation does it by itself in finish(), and undoes it in _rewind(). */
  own?: boolean;
  /** The source looks as it did before once the target has taken its place. */
  restore?: boolean;
  /** Only when another swap in the same play goes on with the target, or this one with the target of another. */
  onlyInChain?: boolean;
}

// Kept beside the animations, as their fields are part of the cache key.
const swaps = new WeakMap<object, Swap>();
const chained = new WeakSet<object>();

/** Say that `anim`, a group, replaces one mobject by another. */
export function setSwap(anim: object, swap: Swap): void { swaps.set(anim, swap); }

const inner = (anim: any): any => { while (anim?._inner) anim = anim._inner; return anim; };
const swapOf = (anim: any): Swap | undefined => { const a = inner(anim); return a && (swaps.get(a) ?? a._swap); };
const partsOf = (anim: any): any[] => inner(anim)?.animations ?? [];

/** The swap `anim` itself makes at its end, if any. */
export function activeSwap(anim: any): Swap | undefined {
  const swap = swapOf(anim);
  return swap && (!swap.onlyInChain || chained.has(inner(anim))) ? swap : undefined;
}

function swapsIn(anim: any): Array<{ anim: any; swap: Swap }> {
  const swap = swapOf(anim);
  return swap ? [{ anim: inner(anim), swap }] : partsOf(anim).flatMap(swapsIn);
}

/** Find the swaps in the animation about to be played that go on from one another. */
export function noteChains(anim: any): void {
  const all = swapsIn(anim);
  all.forEach((one, i) => {
    if (!one.swap.onlyInChain) return;
    const linked = all.some(({ swap }, j) => (j > i ? swap.source === one.swap.target : j < i && swap.target === one.swap.source));
    if (linked) chained.add(one.anim);
    else chained.delete(one.anim);
  });
}

/** What the animation, or one inside it, puts in the scene in the place of something else. */
export function targetsOf(anim: any): Mobject[] {
  const swap = activeSwap(anim);
  return swap ? [swap.target] : partsOf(anim).flatMap(targetsOf);
}

/** What the animation, or one inside it, takes the place of. Not for the matching transforms, which put their source back by themselves. */
export function sourcesOf(anim: any): Mobject[] {
  const swap = activeSwap(anim);
  return swap ? (swap.own ? [] : [swap.source]) : partsOf(anim).flatMap(sourcesOf);
}

/** Whether the animation moves one of these mobjects. */
export function touches(anim: any, mobjects: Set<Mobject>): boolean {
  if (!mobjects.size) return false;
  const a = inner(anim), swap = activeSwap(a);
  if (swap && mobjects.has(swap.source)) return true;
  return a?.animations ? a.animations.some((p: any) => touches(p, mobjects)) : !!a?.mobject?.getFamily?.().some((m: Mobject) => mobjects.has(m));
}

// --- how mobjects look -----------------------------------------------------

export interface Look { copy: Mobject; children: Map<Mobject, Mobject[]> }

export function lookOf(m: Mobject): Look {
  return {
    copy: preserveMobjectIds(() => m.copy()),
    children: new Map(m.getFamily().map((part) => [part, part.submobjects.slice()])),
  };
}

export function putBack(looks: Iterable<[Mobject, Look]>): void {
  for (const [m, look] of looks) transplantFamilyState(m, look.copy, look.children);
}

// --- the scene -------------------------------------------------------------

/** By scene: what these animations took out and none has put in since. */
const gone = new WeakMap<object, WeakSet<Mobject>>();

function goneFrom(scene: object): WeakSet<Mobject> {
  let out = gone.get(scene);
  if (!out) gone.set(scene, out = new WeakSet());
  return out;
}

export const isGone = (scene: object, m: Mobject): boolean => goneFrom(scene).has(m);

export function takeOut(scene: any, mobjects: Mobject[]): void {
  scene.remove(...mobjects);
  for (const m of mobjects) goneFrom(scene).add(m);
}

export function putIn(scene: any, mobjects: Mobject[]): void {
  scene.add(...mobjects);
  for (const m of mobjects) goneFrom(scene).delete(m);
}

/**
 * Put `next` wherever `old` is: in the scene, and in every group there. In the scene when `old` is nowhere.
 * When `old` is part of a group, `next` leaves the places that it had on screen, else it would be drawn twice (#497).
 * Returns what puts it there again, for after the exchange back.
 */
export function exchange(scene: any, old: Mobject, next: Mobject): () => void {
  let found = false;
  const took = new Set<Mobject>(); // the groups where `next` has the place of `old` now
  const places: Array<{ group: Mobject; at: number }> = [], topAt = scene.mobjects.indexOf(next);
  const own = new Set([...old.getFamily(), ...next.getFamily()]);
  for (const group of new Set<Mobject>(scene.mobjects.flatMap((m: Mobject) => m.getFamily()))) {
    if (own.has(group)) continue;
    const at = group.submobjects.indexOf(next), here = group.submobjects.includes(old);
    // Not when `next` holds `old` (then its place is the only one), and not for the same mobject.
    const leaves = at >= 0 && old !== next && !next.getFamily().includes(old);
    if (leaves) places.push({ group, at });
    if (!here) continue;
    // Both in one group: `next` moves to the place of `old`, or stays when it holds it.
    group.submobjects = at < 0 || old === next ? group.submobjects.map((m) => (m === old ? next : m))
      : leaves ? group.submobjects.filter((m) => m !== next).map((m) => (m === old ? next : m))
      : group.submobjects.filter((m) => m !== old);
    found = true;
    took.add(group);
  }
  goneFrom(scene).add(old);
  goneFrom(scene).delete(next);
  const top = scene.mobjects.includes(old);
  if (top) scene.remove(old);
  if (top || !found) scene.add(next);
  else if (topAt >= 0 && old !== next && !next.getFamily().includes(old)) scene.remove(next); // it is in the group now
  if (!found) places.length = 0;
  for (const { group } of places) if (!took.has(group)) group.submobjects = group.submobjects.filter((m) => m !== next);
  const again = (list: Mobject[], at: number) => (list.includes(next) ? list : [...list.slice(0, at), next, ...list.slice(at)]);
  return () => {
    for (const { group, at } of places) group.submobjects = again(group.submobjects, at);
    if (topAt >= 0) scene.mobjects = again(scene.mobjects, topAt);
  };
}

/** Whether `m` is in the scene only as part of a group. */
const isPart = (scene: any, m: Mobject): boolean =>
  !scene.mobjects.includes(m) && scene.mobjects.some((top: Mobject) => top.getFamily().includes(m));

/** What comes into the scene when `anim` begins. Not what it replaces when that is there as part of a group: it would be drawn twice (#369). */
function comingIn(scene: any, anim: any): Mobject[] {
  const coming: Mobject[] = anim.getMobjectsToIntroduce?.() ?? [];
  const sources = coming.length ? sourcesOf(anim) : [];
  return coming.filter((m) => !(sources.includes(m) && isPart(scene, m)));
}

/** The animations in a group that are looked at when it begins: in a `Succession` the first one, as each of the others has its turn. */
const firstParts = (a: any): any[] => (a._oneByOne ? a.timings.filter((t: any) => t.start <= 0).map((t: any) => t.anim) : a.animations ?? []);

/** The mobjects that the animation moves and does not bring in: those of its parts, without what a swap looks after by itself. */
function movedBy(anim: any): Mobject[] {
  const a = inner(anim), swap = swapOf(a);
  if (!a || swap) return !swap || swap.own ? [] : [swap.source];
  if (a.animations) return firstParts(a).flatMap(movedBy);
  return a.introducer || typeof a.mobject?.getFamily !== "function" ? [] : [a.mobject];
}

/** What the animation puts in the scene, at its start or at its end. */
function broughtBy(anim: any): Mobject[] {
  const a = inner(anim);
  if (!a) return [];
  const own = a.animations ? firstParts(a).flatMap(broughtBy) : a.getMobjectsToIntroduce?.() ?? [];
  return [...own, a.introduced, swapOf(a)?.target].filter(Boolean);
}

/**
 * What a scene does before the animations that it plays begin: as CE's
 * `add_mobjects_from_animations()`, it adds the mobjects that they move and that
 * are not there yet (#508). Of a group of which some members are there, only the
 * others come in, so nothing is drawn twice and nothing changes its place.
 * In a `Succession` it happens at the turn of each animation, so that it draws
 * what separate plays draw; CE adds everything when the `Succession` begins.
 */
export function addAnimated(scene: any, anims: any[]): void {
  const moved = [...new Set(anims.flatMap(movedBy))].filter((m) => !scene.mobjects.includes(m));
  if (!moved.length) return;
  const family = (m: any): Mobject[] => m.getFamily?.() ?? [m];
  const there = new Set<Mobject>([...scene.mobjects, ...anims.flatMap(broughtBy)].flatMap(family));
  const frame = scene.camera?.frame;
  const add = (m: Mobject): void => {
    if (there.has(m) || m === frame || (m as any)._holdsOnlyAValue) return;
    if (family(m).some((part) => there.has(part)) && !m.points.length) { m.submobjects.forEach(add); return; }
    // A shape with members of its own cannot come in without them: they leave their places in the scene, as in CE.
    scene.remove(...family(m).filter((part) => part !== m && scene.mobjects.includes(part)));
    putIn(scene, [m]);
    for (const part of family(m)) there.add(part);
  };
  moved.forEach(add);
}

/** What a scene does after `begin()` of an animation that it plays. */
export function enterScene(scene: any, anim: any): void {
  for (const m of comingIn(scene, anim)) scene.add(m);
}

/** What a scene does after `finish()` of an animation that it plays. The target takes the place of the source, also in a group. */
export function leaveScene(scene: any, anim: any): void {
  const swap = activeSwap(anim);
  const coming: Mobject[] = anim.getMobjectsToIntroduce?.() ?? [], going: Mobject[] = anim.getMobjectsToRemove?.() ?? [];
  if (swap && !swap.own && swap.source !== swap.target && isPart(scene, swap.source)) {
    takeOut(scene, [...coming, ...going].filter((m) => m !== swap.source && m !== swap.target));
    exchange(scene, swap.source, swap.target);
    return;
  }
  for (const m of coming) scene.add(m);
  for (const m of going) scene.remove(m);
  // ReplacementTransform introduces its target explicitly.
  if (anim.introduced && !swap?.own) scene.add(anim.introduced);
}

/** An animation in a group that ends when its time is over, and what it did to the scene. */
export class Turn {
  readonly anim: any;
  private readonly scene: any;
  private looks: Map<Mobject, Look>;
  private added: Mobject[] = [];
  /** What was in the scene itself, and is part of something that came in with this. */
  private left: Mobject[] = [];
  private out: Mobject[] = [];
  /** Of those, the ones that were in the scene itself and not put there by this. */
  private taken: Mobject[] = [];
  /** After a swap: puts the target where it was on screen before. */
  private swapped: (() => void) | null = null;

  constructor(anim: any, scene: any) {
    this.anim = anim;
    this.scene = scene;
    const a = inner(anim), swap = activeSwap(anim);
    // The matching transforms and the animations in a group look after themselves.
    const own = swap ? !!swap.own : !!a.animations;
    this.looks = new Map(own ? [] : [...new Set([swap?.source ?? a.mobject, ...anim.getMobjectsToIntroduce()].filter(Boolean))].map((m) => [m, lookOf(m)]));
  }

  /** Before it begins: put in what it moves, as a play() of its own would. */
  bring(): void {
    const { scene } = this, before: Mobject[] = [...scene.mobjects];
    addAnimated(scene, [this.anim]);
    this.added = scene.mobjects.filter((m: Mobject) => !before.includes(m));
    this.left = before.filter((m) => !scene.mobjects.includes(m));
  }

  /** Put in what comes in at the start. */
  enter(): void {
    const coming = comingIn(this.scene, this.anim);
    this.added.push(...coming.filter((m: Mobject) => !this.scene.mobjects.includes(m)));
    putIn(this.scene, coming);
  }

  /** What Scene.play() does after an animation. */
  end(): void {
    const { anim, scene } = this, swap = activeSwap(anim);
    anim.finish();
    if (swap?.own) return;
    const coming: Mobject[] = anim.getMobjectsToIntroduce(), going: Mobject[] = anim.getMobjectsToRemove();
    if (swap && swap.source !== swap.target) {
      const loose = [...coming, ...going].filter((m) => m !== swap.source && m !== swap.target);
      this.take(loose, coming);
      // It came in by itself; in a group it is there already, and the target takes that place alone.
      if (coming.includes(swap.source)) scene.remove(swap.source);
      this.swapped = exchange(scene, swap.source, swap.target);
      if (swap.restore) putBack(this.looks);
      this.out = [swap.source, ...loose];
      return;
    }
    putIn(scene, coming);
    this.out = going;
    this.take(going, []);
  }

  private take(going: Mobject[], coming: Mobject[]): void {
    this.taken = going.filter((m) => this.scene.mobjects.includes(m) && !coming.includes(m));
    takeOut(this.scene, going);
  }

  /** Everything as before it began. */
  undo(over: boolean): void {
    const { anim, scene } = this, swap = activeSwap(anim);
    if (over && this.swapped) { exchange(scene, swap!.target, swap!.source); this.swapped(); }
    if (over) putIn(scene, this.taken);
    if (anim._rewind) anim._rewind();
    else { anim.interpolate(0); anim.finished = false; }
    takeOut(scene, this.added);
    putIn(scene, this.left);
    putBack(this.looks);
  }

  /** What it took out, as far as nothing has put it in again. */
  removed(): Mobject[] {
    return activeSwap(this.anim)?.own ? this.anim.getMobjectsToRemove() : this.out.filter((m) => isGone(this.scene, m));
  }
}
