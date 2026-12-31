// Animations that put one mobject in the scene in the place of another when
// they end: the matching transforms, ReplacementTransform, Code.edit(),
// diffDiagrams, and Code.diffTo() when another one goes on from its result.
// In a group such an animation ends when its own time is over, and one that
// comes after it begins only then (see AnimationGroup).

import { belongsTo, familyDrawn, hide, partsDrawn } from "../core/drawn_parts.ts";
import type { Hidden } from "../core/drawn_parts.ts";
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

const familyOf = (m: any): Mobject[] => m.getFamily?.() ?? [m];

/** What a scene remembers of the mobjects that were taken out of it, or taken apart in it. */
interface Rest {
  /** By shape: the parts that were taken out. The shape keeps them, but they are not drawn in it. */
  hidden: Hidden;
  /** The groups that were split because a part of them left, while the others stay on their own. */
  split: ReadonlySet<Mobject>;
  /** The parts that came back into their shape: adding one of them again changes nothing. */
  back?: WeakSet<Mobject>;
}
const rests = new WeakMap<object, Rest>();

function restOf(scene: any): Rest {
  let rest = rests.get(scene);
  if (!rest) rests.set(scene, rest = { hidden: new Map(), split: new Set() });
  return rest;
}

/** @internal What the scene draws from now on. */
export function setList(scene: any, list: Mobject[]): void {
  scene.mobjects = list;
  belongsTo(list, restOf(scene));
}

/** @internal Before a frame of the scene is drawn or measured: its list can have been replaced from outside. */
export function noteList(scene: any): void { belongsTo(scene.mobjects, restOf(scene)); }

/** @internal For a snapshot of the scene. */
export const copyRest = (scene: any): Rest => { const { hidden, split } = restOf(scene); return { hidden: new Map(hidden), split }; };
export function setRest(scene: any, rest: Rest): void { Object.assign(restOf(scene), { hidden: new Map(rest.hidden), split: rest.split }); }

/** What of `m` the scene draws, when it draws `m`. */
export const shownFamily = (scene: any, m: Mobject): Mobject[] => familyDrawn(m, restOf(scene).hidden);

/** Everything the scene draws. */
export const shown = (scene: any): Set<Mobject> => new Set(scene.mobjects.flatMap((m: Mobject) => shownFamily(scene, m)));

/** The scene as text for the cache key: which parts are not drawn. Empty in most scenes. */
export function hiddenText(scene: any): string {
  const { hidden } = restOf(scene);
  if (!hidden.size) return "";
  const at: string[] = [];
  scene.mobjects.forEach((top: Mobject, i: number) => familyOf(top).forEach((m, j) =>
    m.submobjects?.forEach((part, k) => { if (hidden.get(m)?.has(part)) at.push(`${i}.${j}.${k}`); })));
  return at.join(",");
}

/** Draw the parts of these shapes again for which `which` is true. Returns whether there were any. */
function unhide(scene: any, shapes: Iterable<Mobject>, which: (part: Mobject) => boolean): boolean {
  const { hidden } = restOf(scene);
  let any = false;
  if (hidden.size) for (const shape of shapes) {
    const parts = [...hidden.get(shape) ?? []] as Mobject[], left = parts.filter((part) => !which(part));
    if (left.length === parts.length) continue;
    any = true;
    if (left.length) hidden.set(shape, new Set(left));
    else hidden.delete(shape);
  }
  return any;
}

/** Take mobjects out where they are in the scene themselves. Where they are part of a group they stay, unlike with `scene.remove()`. */
export function offTop(scene: any, mobjects: Mobject[]): void {
  if (mobjects.length) setList(scene, scene.mobjects.filter((m: Mobject) => !mobjects.includes(m)));
}

/**
 * Put back what the scene took apart: a part into the shape it was taken out of, a group that was split where
 * the first of its members is. What comes in is whole. Returns whether `m` is in the scene now.
 */
export function rejoin(scene: any, m: Mobject): boolean {
  const rest = restOf(scene), top = (x: Mobject): boolean => scene.mobjects.includes(x);
  if (rest.hidden.size) {
    // What was brought to the front stays there, and is not drawn in its shape too.
    unhide(scene, familyOf(m), (part) => !top(part));
    if (!top(m) && unhide(scene, [...shown(scene)], (part) => part === m)) {
      offTop(scene, shownFamily(scene, m).filter((part) => part !== m));
      (rest.back ??= new WeakSet()).add(m);
      return true;
    }
  }
  if (top(m) || (rest.back?.has(m) && isPart(scene, m))) return true;
  if (!rest.split.has(m)) return false;
  rest.split = new Set([...rest.split].filter((x) => x !== m));
  const parts = new Set(familyOf(m));
  const join = (list: Mobject[]): Mobject[] => {
    const at = list.findIndex((x) => parts.has(x));
    return at < 0 ? list : list.flatMap((x, i) => (i === at ? [m] : parts.has(x) ? [] : [x]));
  };
  setList(scene, join(scene.mobjects));
  if (scene._foreground) scene._foreground = join(scene._foreground);
  return top(m);
}

/** Whether the mobject shows something besides its members, or changes how they are drawn. Such a one is not split. */
const isMoreThanItsMembers = (m: any): boolean =>
  !!(m.points?.length || m.effects?.length || m._isCompositeGroup || m._fixedInFrame || m._fixedOrientation || m._isZoomedDisplay);

/**
 * Take mobjects out of the scene, wherever they are in it (#527). With a group its
 * members go too, also when they are in the scene on their own. When only a part
 * of a group goes, the others take the place of the group in the scene, and the
 * group itself keeps all its members: CE's `restructure_mobjects()`. A shape with
 * members of its own stays and keeps the part, which is not drawn any more (#534);
 * CE takes the shape out as well. What is in `keep` stays, unless it was asked for by name.
 */
export function withdraw(scene: any, mobjects: Mobject[], keep?: Set<Mobject>): void {
  const going = new Set<Mobject>(mobjects.filter(Boolean));
  for (const m of [...going]) for (const part of familyOf(m)) if (!keep?.has(part)) going.add(part);
  if (!going.size) return;
  const rest = restOf(scene), split = new Set(rest.split);
  const loses = (m: Mobject): boolean => familyOf(m).some((part) => going.has(part));
  const hideIn = (shape: Mobject): void => {
    for (const part of shape.submobjects) {
      if (going.has(part)) hide(rest, shape, part);
      else if (loses(part)) hideIn(part);
    }
  };
  const without = (m: Mobject): Mobject[] => {
    if (going.has(m)) return [];
    if (!m.submobjects?.length || !loses(m)) return [m];
    if (isMoreThanItsMembers(m)) { hideIn(m); return [m]; }
    const left = m.submobjects.flatMap(without);
    if (left.length === m.submobjects.length && left.every((x, i) => x === m.submobjects[i])) return [m]; // only a shape in it lost a part
    split.add(m);
    return left;
  };
  const list: Mobject[] = scene.mobjects, next: Mobject[] = [];
  let changed = false;
  for (const m of list) {
    const left = without(m);
    if (left.length === 1 && left[0] === m) { next.push(m); continue; }
    changed = true;
    const moved = left.filter((part) => !list.includes(part) && !next.includes(part));
    next.push(...moved);
    const front: Mobject[] = scene._foreground ?? [], place = front.indexOf(m);
    if (moved.length && place >= 0) scene._foreground = [...front.slice(0, place), ...moved, ...front.slice(place + 1)];
  }
  if (split.size !== rest.split.size) rest.split = split;
  if (changed) setList(scene, next);
  else noteList(scene);
}

/** Before mobjects of the scene are taken out and put in again. Returns what is called after it: a part that was out before is out again. */
export function keepOut(scene: any): () => void {
  const before = copyRest(scene).hidden, there = before.size ? shown(scene) : null;
  return () => {
    // One that was on the scene itself went back into its shape, if it is not there any more.
    for (const [shape, parts] of before) for (const part of parts) {
      if (!there!.has(part) || scene.mobjects.includes(part)) hide(restOf(scene), shape, part);
    }
  };
}

// --- time that goes back ---------------------------------------------------

/** The scene at one moment, as far as animations change what is in it. */
interface Picture { list: Mobject[]; front?: Mobject[]; hidden: Hidden; split: ReadonlySet<Mobject> }
const pictureOf = (scene: any): Picture => ({ list: [...scene.mobjects], ...(scene._foreground ? { front: [...scene._foreground] } : {}), ...copyRest(scene) });

/** The members of the groups that changed, while a change is noted. */
type Members = Map<Mobject, { before: Mobject[]; after: Mobject[] }>;
const noting: Members[] = [];

function setMembers(group: Mobject, list: Mobject[]): void {
  for (const members of noting) if (!members.has(group)) members.set(group, { before: group.submobjects, after: list });
  group.submobjects = list;
}

const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** `now` without the change from `before` to `after`. */
function without(now: Mobject[], before: Mobject[], after: Mobject[]): Mobject[] {
  if (sameList(now, after)) return [...before];
  if (sameList(before, after)) return now;
  // Something else changed it as well: only what this change put in goes, and what it took out comes back behind what it was behind.
  const out = now.filter((m) => before.includes(m) || !after.includes(m));
  before.forEach((m, i) => {
    if (after.includes(m) || out.includes(m)) return;
    let at = 0;
    for (let k = i - 1; k >= 0 && !at; k--) at = out.indexOf(before[k]) + 1;
    out.splice(at, 0, m);
  });
  return out;
}

/** Do something to what is in the scene. Returns what takes exactly that back, also when the scene has changed since; a second time it does nothing. */
export function noted(scene: any, fn: () => void): () => void {
  const before = pictureOf(scene), members: Members = new Map();
  noting.push(members);
  try { fn(); } finally { noting.splice(noting.indexOf(members), 1); }
  for (const [group, change] of members) change.after = group.submobjects;
  const after = pictureOf(scene);
  return () => {
    for (const [group, change] of members) setMembers(group, without(group.submobjects, change.before, change.after));
    setList(scene, without(scene.mobjects, before.list, after.list));
    if (before.front) scene._foreground = without(scene._foreground, before.front, after.front!);
    const rest = restOf(scene);
    for (const shape of new Set([...before.hidden.keys(), ...after.hidden.keys()]) as Set<Mobject>) {
      const was = before.hidden.get(shape), is = after.hidden.get(shape);
      if (was === is) continue;
      unhide(scene, [shape], (part) => !!is?.has(part) && !was?.has(part));
      for (const part of (was ?? []) as Set<Mobject>) if (!is?.has(part)) hide(rest, shape, part);
    }
    if (before.split !== after.split) {
      rest.split = new Set([...[...rest.split].filter((m) => before.split.has(m) || !after.split.has(m)), ...[...before.split].filter((m) => !after.split.has(m))]);
    }
  };
}

/**
 * What an animation with a swap takes out besides its source: tokens and glyphs that are parts of the source,
 * which stays whole. And the parts that a DiagramReveal brings in one by one, of a diagram that is there at its end.
 */
function looseIn(anim: any): Mobject[] {
  const a = inner(anim), swap = swapOf(a);
  if (!swap && !a?.introduced) return partsOf(a).flatMap(looseIn);
  return (a.getMobjectsToRemove?.() ?? []).filter((m: Mobject) => m !== swap?.source);
}

/** What an animation leaves in the scene that does not belong there when it has been played back to its start: the pieces of a matching transform. */
export function looseAtStart(anim: any): Mobject[] {
  const a = inner(anim), swap = swapOf(a);
  if (swap) return swap.own ? a.getMobjectsToRemove() : [];
  return a?.animations ? firstParts(a).flatMap(looseAtStart) : [];
}

/** Take out what an animation removes at its end, but not what it brings in. */
function removeAfter(scene: any, anim: any, going: Mobject[], coming: Mobject[]): void {
  if (!going.length) return;
  const loose = new Set(looseIn(anim));
  offTop(scene, going.filter((m) => loose.has(m)));
  withdraw(scene, going.filter((m) => !loose.has(m)), new Set(coming.flatMap(familyOf)));
}

/**
 * Put `next` wherever `old` is: in the scene, and in every group there. In the scene when `old` is nowhere.
 * When `old` is part of a group, `next` leaves the places that it had on screen, else it would be drawn twice (#497).
 * Returns what takes it back.
 */
export function exchange(scene: any, old: Mobject, next: Mobject): () => void {
  return noted(scene, () => {
    let found = false;
    const took = new Set<Mobject>(); // the groups where `next` has the place of `old` now
    const places: Mobject[] = [], wasTop = scene.mobjects.includes(next);
    const own = new Set([...old.getFamily(), ...next.getFamily()]), holdsOld = next.getFamily().includes(old);
    for (const group of shown(scene)) {
      if (own.has(group)) continue;
      const parts = shownParts(scene, group), here = parts.includes(old);
      // Not when `next` holds `old` (then its place is the only one), and not for the same mobject.
      const leaves = parts.includes(next) && old !== next && !holdsOld;
      if (leaves) places.push(group);
      if (!here) continue;
      // Both in one group: `next` moves to the place of `old`, or stays when it holds it.
      const at = group.submobjects.includes(next), rest = group.submobjects.filter((m) => m !== next);
      setMembers(group, !at || old === next ? group.submobjects.map((m) => (m === old ? next : m))
        : leaves || !parts.includes(next) ? rest.map((m) => (m === old ? next : m))
        : group.submobjects.filter((m) => m !== old));
      found = true;
      took.add(group);
    }
    const top = scene.mobjects.includes(old);
    // A group that is not in the scene itself, while members of it are: they go with it.
    if (top) offTop(scene, [old]);
    else if (!found) withdraw(scene, [old], new Set(next.getFamily()));
    if (top || !found) scene.add(next);
    else if (wasTop && old !== next && !holdsOld) offTop(scene, [next]); // it is in the group now
    if (found) for (const group of places) if (!took.has(group)) setMembers(group, group.submobjects.filter((m) => m !== next));
    unhide(scene, took, (part) => part === next);
  });
}

const shownParts = (scene: any, m: Mobject): Mobject[] => partsDrawn(m, restOf(scene).hidden);

/** Whether `m` is in the scene only as part of a group. */
const isPart = (scene: any, m: Mobject): boolean =>
  !scene.mobjects.includes(m) && scene.mobjects.some((top: Mobject) => shownFamily(scene, top).includes(m));

/** What comes into the scene when `anim` begins. Not what it replaces when that is there as part of a group: it would be drawn twice (#369). */
function comingIn(scene: any, anim: any): Mobject[] {
  const coming: Mobject[] = anim.getMobjectsToIntroduce?.() ?? [];
  if (!coming.length) return [];
  const sources = replacedLater.get(inner(anim)) ?? sourcesOf(anim);
  noteFirst(anim, sources);
  return coming.filter((m) => !(sources.includes(m) && isPart(scene, m)));
}

/** By animation that begins with the group it is in: what is replaced anywhere in that group. When time goes back and it begins again, it brings in the same. */
const replacedLater = new WeakMap<object, Mobject[]>();
function noteFirst(anim: any, sources: Mobject[]): void {
  const a = inner(anim);
  if (a?.animations) for (const part of firstParts(a)) { replacedLater.set(inner(part), sources); noteFirst(part, sources); }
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
  const there = new Set<Mobject>([...shown(scene), ...anims.flatMap(broughtBy).flatMap(familyOf)]);
  const frame = scene.camera?.frame;
  const add = (m: Mobject): void => {
    if (there.has(m) || m === frame || (m as any)._holdsOnlyAValue) return;
    if (rejoin(scene, m)) { for (const part of familyOf(m)) there.add(part); return; }
    if (familyOf(m).some((part) => there.has(part)) && !m.points.length) { m.submobjects.forEach(add); return; }
    // A shape with members of its own cannot come in without them: they leave their places in the scene, as in CE.
    offTop(scene, familyOf(m).filter((part) => part !== m));
    scene.add(m);
    for (const part of familyOf(m)) there.add(part);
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
    offTop(scene, [...coming, ...going].filter((m) => m !== swap.source && m !== swap.target));
    exchange(scene, swap.source, swap.target);
    return;
  }
  for (const m of coming) scene.add(m);
  removeAfter(scene, anim, going, [...coming.filter((m) => !going.includes(m)), anim.introduced, ...targetsOf(anim)].filter(Boolean));
  // ReplacementTransform introduces its target explicitly.
  if (anim.introduced && !swap?.own) scene.add(anim.introduced);
}

/** An animation in a group that ends when its time is over, and what it did to the scene. */
export class Turn {
  readonly anim: any;
  private readonly scene: any;
  private looks: Map<Mobject, Look>;
  private out: Mobject[] = [];
  /** Take back what its beginning and its end did to the scene. */
  private unbegin: (() => void) | null = null;
  private unend: (() => void) | null = null;

  constructor(anim: any, scene: any) {
    this.anim = anim;
    this.scene = scene;
    const a = inner(anim), swap = activeSwap(anim);
    // The matching transforms and the animations in a group look after themselves.
    const own = swap ? !!swap.own : !!a.animations;
    this.looks = new Map(own ? [] : [...new Set([swap?.source ?? a.mobject, ...anim.getMobjectsToIntroduce()].filter(Boolean))].map((m) => [m, lookOf(m)]));
  }

  /** Begin it. Before, what it moves comes in, as in a play() of its own; after, what it brings in at the start. */
  begin(): void {
    const { anim, scene } = this;
    this.unbegin = noted(scene, () => {
      addAnimated(scene, [anim]);
      anim.begin();
      enterScene(scene, anim);
    });
  }

  /** What Scene.play() does after an animation. */
  end(): void { this.unend = noted(this.scene, () => this.leave()); }

  private leave(): void {
    const { anim, scene } = this, swap = activeSwap(anim);
    anim.finish();
    if (swap?.own) return;
    const coming: Mobject[] = anim.getMobjectsToIntroduce(), going: Mobject[] = anim.getMobjectsToRemove();
    if (swap && swap.source !== swap.target) {
      const loose = [...coming, ...going].filter((m) => m !== swap.source && m !== swap.target);
      this.take(loose, coming);
      // It came in by itself; in a group it is there already, and the target takes that place alone.
      if (coming.includes(swap.source)) offTop(scene, [swap.source]);
      exchange(scene, swap.source, swap.target);
      if (swap.restore) putBack(this.looks);
      this.out = [swap.source, ...loose];
      return;
    }
    for (const m of coming) scene.add(m);
    this.out = going;
    this.take(going, []);
    if (anim.introduced) scene.add(anim.introduced);
  }

  private take(going: Mobject[], coming: Mobject[]): void {
    offTop(this.scene, going.filter((m) => coming.includes(m)));
    removeAfter(this.scene, this.anim, going.filter((m) => !coming.includes(m)), coming.filter((m) => !going.includes(m)));
  }

  /** Everything as before it began. */
  undo(): void {
    const { anim } = this;
    this.unend?.();
    if (anim._rewind) anim._rewind();
    else { anim.interpolate(0); anim.finished = false; }
    this.unbegin?.();
    putBack(this.looks);
  }

  /** What it took out, as far as nothing has put it in again. */
  removed(): Mobject[] {
    if (activeSwap(this.anim)?.own) return this.anim.getMobjectsToRemove();
    const there = shown(this.scene);
    return this.out.filter((m) => !there.has(m));
  }
}
