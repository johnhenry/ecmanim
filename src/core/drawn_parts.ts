// What a scene draws of its mobjects, and what it remembers of those that it
// does not. This is the rule; hand_over.ts carries it out.
//
// 1. A part can be OUT of a shape. The shape keeps it: the label of a box has
//    its place in `box.submobjects`, moves with the box and counts in its
//    bounding box. It is not drawn there (#534). A group that shows nothing
//    itself does not keep a part that is out: it is split, and the others stay
//    in the scene on their own (#527).
// 2. A part gets out when it is taken from the scene: `remove()`, an animation
//    that removes it, or something that takes its place.
// 3. It is back when IT comes in: `add()`, an animation that brings it in or
//    moves it. Then it is in its shape again, or in front or behind when that
//    was asked for. It is also back when it is put into its shape anew, with
//    `add()`, `addToBack()` or `insert()`. (Nobody sees it when `submobjects`
//    is changed by hand: then call `scene.add(part)`.)
// 4. It is back when its shape comes in, as what comes in is whole. A shape
//    that is drawn already does not come in, whatever is done with it: added
//    again, moved, put in a new group, brought to the front, replaced. It
//    keeps its parts out, and so does a copy of it that an animation shows.
//    But when an animation turns the shape into another mobject, it turns into
//    what that one draws. A part that is out and that the target draws fades
//    in as that one, and a part that is out of the target fades out and is out
//    then, with the look that it has in the target (#554). A part
//    stays out when it is out of the target too, or when the target was made from the
//    shape itself: by `.animate`, by `generateTarget()`, or by `copy()` while the
//    part is out. Such a target has no part of its own there, unless it is
//    in the scene and draws one. What is put in the place of the shape at the
//    end, as by ReplacementTransform, always has its own parts.
//    Whoever keeps an older copy of a shape:
//    - `saveState()` keeps what the shape shows then. `restore()` and `Restore`
//      go back to that, whatever came in or went since (#552).
//    - `copy()` is a shape of its own. A part that was there when it was made is
//      a part of it, also when the shape has lost its own since.
//    - `generateTarget()` and `.animate` say how the shape is to change, not
//      what it shows: a part that is out when the animation begins stays out.
//    - `become()` gives a shape new parts, and they are all drawn (#553).
//    The matching transforms bring in the parts of their target one by one, so
//    after them the target is whole. When a part fades out while its shape turns
//    into something else in the same `play()`, it is out at the end.
//    - `scene.saveState()` and `checkpoint()` keep the scene: 6.
// 5. A group comes in when one of its members does: adding a group is adding
//    each member. A part of it that is out is back, a shape in it is as in 4.
// 6. Going back in time restores all of this exactly.
// 7. What is drawn is drawn once (#540). A part that is drawn in a group and that
//    an animation brings in, as `FadeIn(part)` or `Create(part)`, stays in its
//    place. It goes on top, out of the group, with `scene.add(part)`, with
//    others in one `FadeIn(a, b)`, or as a member of something new that comes in.
//    What takes the place of something else leaves the place that it had.
//    Only what came back by 3 stays where it is when it is added again.
//
// Whoever draws or measures a list of mobjects does it inside drawing(), and
// goes down with partsDrawn() where it would take `submobjects`. Which scene a
// list belongs to is known by the list itself, as a mobject can be in two.

import { work } from "./work.ts";

type Facts = {
  /** By shape: the parts that are out of it. A set that is kept somewhere else is never changed, only replaced. */
  hidden: ReadonlySet<any>;
  /** The groups that were split. */
  split: true;
  /** The parts that came back into their shape: adding one of them again changes nothing. */
  back: true;
};
type Kind = keyof Facts;

/** What was remembered at some moment, of what has changed since. */
export type Note = { [K in Kind]: Map<object, Facts[K] | undefined> };
export interface Change<K extends Kind = Kind> { kind: K; key: object; before: Facts[K] | undefined; after: Facts[K] | undefined }

/** What one scene remembers. It does not keep a mobject alive. */
export class Rest {
  /** Whether a part was ever out. When not, there is nothing to look for. */
  any = false;
  /** Another number whenever something that is remembered changes. */
  version = 0;
  private readonly facts: { [K in Kind]: WeakMap<object, Facts[K]> } = { hidden: new WeakMap(), split: new WeakMap(), back: new WeakMap() };
  private readonly parts = new WeakSet<object>();
  /** The sets that only this holds. To copy a set for each of its many parts takes long. */
  private readonly ours = new WeakSet<ReadonlySet<any>>();
  private notes: Array<WeakRef<Note>> = [];
  // Weak: a shape that lost a part holds on to this, and would keep everything else that was in the scene (#554).
  private readonly scene: WeakRef<{ mobjects: readonly any[] }>;

  constructor(scene: { mobjects: readonly any[] }) { this.scene = new WeakRef(scene); }

  /** What the scene draws. Nothing once the scene is gone. */
  get list(): readonly any[] { return this.scene.deref()?.mobjects ?? []; }

  /** Whether the scene is gone. */
  get gone(): boolean { return !this.scene.deref(); }

  get<K extends Kind>(kind: K, key: object): Facts[K] | undefined { return this.facts[kind].get(key); }

  set<K extends Kind>(kind: K, key: object, value: Facts[K] | undefined): void {
    const before = this.get(kind, key);
    if (before === value) return;
    this.version++;
    this.noteBefore(kind, key, before);
    if (value === undefined) this.facts[kind].delete(key);
    else this.facts[kind].set(key, value);
  }

  private noteBefore<K extends Kind>(kind: K, key: object, before: Facts[K] | undefined): void {
    this.notes = this.notes.filter((ref) => {
      const note = ref.deref();
      if (note && !note[kind].has(key)) {
        note[kind].set(key, before);
        if (before instanceof Set) this.ours.delete(before);
      }
      return note;
    });
  }

  /** The parts that are out of `shape`, for now: a set that can change. */
  out(shape: object): ReadonlySet<any> | undefined { return this.get("hidden", shape); }

  /** Whether `part` was ever out of a shape. */
  wasOut(part: object): boolean { return this.parts.has(part); }

  hide(shape: object, part: any): void {
    savedWithout.delete(part);
    const out = this.out(shape);
    if (out?.has(part)) return;
    this.change(shape, out, (set) => set.add(part));
    this.any = true;
    this.parts.add(part);
    const all = hiders.get(shape);
    if (!all) hiders.set(shape, new Set([this]));
    else if (!all.has(this)) {
      for (const rest of all) if (rest.gone) all.delete(rest);
      all.add(this);
    }
  }

  show(shape: object, part: any): void {
    savedWithout.delete(part);
    const out = this.out(shape);
    if (!out?.has(part)) return;
    this.change(shape, out, (set) => set.delete(part));
  }

  private change(shape: object, out: ReadonlySet<any> | undefined, fn: (set: Set<any>) => void): void {
    if (out) this.noteBefore("hidden", shape, out);
    const own = !!out && this.ours.has(out), set = own ? out as Set<any> : new Set(out);
    this.ours.add(set);
    this.version++;
    fn(set);
    if (!own || !set.size) this.set("hidden", shape, set.size ? set : undefined);
  }

  /** From now on note what changes, as long as the note is kept. */
  note(): Note {
    const note: Note = { hidden: new Map(), split: new Map(), back: new Map() };
    this.notes.push(new WeakRef(note));
    return note;
  }

  /** End a note. Returns what has changed. */
  close(note: Note): Change[] {
    this.notes = this.notes.filter((ref) => ref.deref() !== note);
    return (Object.keys(note) as Kind[]).flatMap((kind) => [...note[kind]].map(([key, before]) => {
      const after = this.get(kind, key);
      if (after instanceof Set) this.ours.delete(after);
      return { kind, key, before, after };
    }));
  }

  /** Everything as it was when the note began. The note goes on. */
  recall(note: Note): void {
    for (const kind of Object.keys(note) as Kind[]) for (const [key, before] of [...note[kind]]) this.set(kind, key, before as any);
  }
}

const listed = new WeakMap<object, Rest>();
/** By shape: the scenes that took a part out of it at some time. */
const hiders = new WeakMap<object, Set<Rest>>();
let current: Rest | null = null;

/** Say that `list` is what a scene draws, with what it hides. */
export function belongsTo(list: readonly any[], rest: Rest): void { listed.set(list, rest); }

/** Called when `part` was added to `shape` and was not in it: it is not out of it any more. */
export function joined(shape: object, part: object): void {
  for (const rest of hiders.get(shape) ?? []) rest.show(shape, part);
}

/** By member of a target that was made from a mobject: the member that it was made from. */
const madeOf = new WeakMap<object, object>();

/** A copy of `m` to change and to turn `m` into. A part that is out of `m` is no part of its own there. */
export function targetFrom<T extends { copy(): any; getFamily(): any[] }>(m: T): T {
  const copy = m.copy(), from = m.getFamily(), to: any[] = copy.getFamily();
  if (from.length === to.length) to.forEach((x, i) => madeOf.set(x, from[i]));
  for (const x of to) savedWithout.delete(x);
  return copy;
}
/** `m` has new parts that are its own, whatever they are copies of. Not when `m` is itself something to turn into. */
export function ownParts(m: any): void {
  if (!madeOf.has(m)) for (const x of m.getFamily()) madeOf.delete(x);
}
export const madeFrom = (part: object): object | undefined => madeOf.get(part);

/** `copy` is a copy of `m`: it stands for the same as `m`, and its parts for those that are out of `m` now. */
export function copied(m: any, copy: any): void {
  const from = madeOf.get(m);
  if (from) madeOf.set(copy, from);
  const without = savedWithout.get(m);
  if (without) savedWithout.set(copy, without);
  for (const rest of hiders.get(m) ?? []) for (const part of rest.out(m) ?? []) {
    const like = copy.submobjects[m.submobjects.indexOf(part)];
    if (like && !madeOf.has(like)) madeOf.set(like, part);
  }
}

/**
 * By part of a saved state, and of a copy of it: the scenes that did not show it when it was saved. Not there for a part
 * of anything else, nor once a scene has taken the part out or brought it in: then what the scene remembers counts.
 */
const savedWithout = new WeakMap<object, ReadonlySet<Rest>>();
/** Whether `part` belongs to a saved state, and if so, whether the scene showed it then. */
export function savedAs(part: object, rest: Rest): "shown" | "out" | undefined {
  const without = savedWithout.get(part);
  return without && (without.has(rest) ? "out" : "shown");
}

/** `m` comes into a scene, where it is whole: 4 of the rule. */
export function forgetSaved(m: any): void { for (const x of m.getFamily?.() ?? []) savedWithout.delete(x); }

/** The first of what a scene draws, in the order in which it is drawn, that `test` is true for. Much faster than to make a list of it all. */
export function findDrawn(rest: Rest, test: (m: any) => boolean): any {
  const walk = (list: readonly any[], out: ReadonlySet<any> | undefined): any => {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (out?.has(m)) continue;
      if (work) work.mobjectsSearched++;
      if (test(m)) return m;
      if (!m.submobjects?.length) continue;
      const found = walk(m.submobjects, rest.any ? rest.out(m) : undefined);
      if (found) return found;
    }
  };
  return walk(rest.list, undefined);
}

/** Everything that a scene draws now. */
const drawnIn = (rest: Rest): Set<any> => new Set(rest.list.flatMap((top) => familyDrawn(top, rest)));

/** Whether `m` shows nothing but its members. */
const onlyMembers = (m: any): boolean => m.submobjects.length > 0 && !m.points.length && !m.effects?.length && !m._isCompositeGroup;

/**
 * Every part of `m` that is out of its shape in a scene that draws the shape, with its place. Of a group that is out,
 * its members. `own`: the scene draws the part itself, somewhere else. That is also told of what is in a part that is out.
 */
function partsOut(m: any, visit: (rest: Rest, path: number[], own: boolean) => void): void {
  const by = new Map<Rest, Set<any>>();
  for (const x of m.getFamily()) for (const rest of hiders.get(x) ?? []) if (!by.has(rest)) by.set(rest, drawnIn(rest));
  for (const [rest, drawn] of by) {
    /** `out`: `x` is a group that is out. `inOut`: it is in a part that is out. */
    const walk = (x: any, path: number[], out: boolean, inOut: boolean): void => x.submobjects.forEach((part: any, i: number) => {
      const at = [...path, i], isOut = out || (drawn.has(x) && !!rest.out(x)?.has(part));
      if ((isOut || inOut) && drawn.has(part)) { visit(rest, at, true); walk(part, at, false, false); return; }
      const group = isOut && onlyMembers(part);
      if (isOut && !group) visit(rest, at, false);
      walk(part, at, group, inOut || (isOut && !group));
    });
    walk(m, [], false, false);
  }
}

/** The shape at `path` in `m` and the part that ends the path, if there are such. */
function partAt(m: any, path: number[]): [any, any] | undefined {
  let shape = m;
  for (const i of path.slice(0, -1)) shape = shape?.submobjects[i];
  const part = shape?.submobjects[path.at(-1)!];
  return part && [shape, part];
}

/** A copy of `m` that knows what is shown of `m` now: see 4 of the rule. A part that is drawn somewhere else is seen, so it is not out. */
export function savedFrom<T extends { copy(): any; getFamily(): any[] }>(m: T): T {
  const copy = m.copy(), out = new Map<object, Set<Rest>>();
  partsOut(m, (rest, path, own) => {
    const part = partAt(copy, path)?.[1];
    if (part && !own) out.set(part, (out.get(part) ?? new Set()).add(rest));
  });
  // It does not depend on what becomes of the parts of `m`.
  for (const part of copy.getFamily()) { madeOf.delete(part); savedWithout.set(part, out.get(part) ?? new Set()); }
  return copy;
}

/** Run `fn`, which gives `m` the parts of a saved state. A scene that draws `m` shows of them what it showed when they were saved. */
export function showAsSaved(m: any, fn: () => void): void {
  // What is drawn somewhere else stays there, and is not drawn a second time in its shape.
  const own: Array<[Rest, number[]]> = [];
  partsOut(m, (rest, path, drawn) => { if (drawn) own.push([rest, path]); });
  fn();
  for (const [rest, path] of own) { const at = partAt(m, path); if (at) rest.hide(...at); }
  const there = new Map<Rest, boolean>();
  const walk = (x: any): void => x.submobjects.forEach((part: any) => {
    for (const rest of savedWithout.get(part) ?? []) {
      if (!there.has(rest)) there.set(rest, drawnIn(rest).has(m));
      if (there.get(rest)) rest.hide(x, part);
    }
    walk(part);
  });
  walk(m);
}

/** Run `fn`, which draws or measures `list` and returns when it is done. A list no scene knows is taken as it is, or as the one around it. */
export function drawing<T>(list: object, fn: () => T): T {
  const before = current;
  current = listed.get(list) ?? current;
  try { return fn(); } finally { current = before; }
}

/** The members of `m` that are drawn. */
export function partsDrawn(m: any, rest: Rest | null = current): any[] {
  const out = rest?.out(m);
  return out ? m.submobjects.filter((part: any) => !out.has(part)) : m.submobjects ?? [];
}

/** `m` and everything in it that is drawn. */
export function familyDrawn(m: any, rest: Rest | null = current): any[] {
  if (!rest?.any) return m.getFamily?.() ?? [m];
  const out: any[] = [];
  const walk = (x: any): void => { out.push(x); for (const part of partsDrawn(x, rest)) walk(part); };
  walk(m);
  return out;
}

/** Take what is not drawn of the mobjects in `list` out of their copies: nobody would hide it there. Returns the copies. */
export function dropHidden<T>(list: readonly T[], copies: T[]): T[] {
  drawing(list, () => {
    if (!current?.any) return;
    const clean = (m: any, copy: any): void => {
      const out = current!.out(m), parts: any[] = m.submobjects;
      if (copy.submobjects.length !== parts.length) return; // a class that builds its members anew
      parts.forEach((part, i) => { if (!out?.has(part)) clean(part, copy.submobjects[i]); });
      if (out) copy.submobjects = copy.submobjects.filter((_: any, i: number) => !out.has(parts[i]));
    };
    list.forEach((m, i) => clean(m, copies[i]));
  });
  return copies;
}
