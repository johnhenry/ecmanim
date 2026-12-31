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
//    in as that one, and a part that is out of the target fades out. A part
//    stays out when it is out of the target too, or when the target was made from the
//    shape itself: by `.animate`, by `generateTarget()`, or by `copy()` while the
//    part is out. Such a target has no part of its own there, unless it is
//    in the scene and draws one. What is put in the place of the shape at the
//    end, as by ReplacementTransform, always has its own parts.
// 5. A group comes in when one of its members does: adding a group is adding
//    each member. A part of it that is out is back, a shape in it is as in 4.
// 6. Going back in time restores all of this exactly.
//
// Whoever draws or measures a list of mobjects does it inside drawing(), and
// goes down with partsDrawn() where it would take `submobjects`. Which scene a
// list belongs to is known by the list itself, as a mobject can be in two.

type Facts = {
  /** By shape: the parts that are out of it. The sets are never changed, only replaced. */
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
  private readonly facts: { [K in Kind]: WeakMap<object, Facts[K]> } = { hidden: new WeakMap(), split: new WeakMap(), back: new WeakMap() };
  private readonly parts = new WeakSet<object>();
  private notes: Array<WeakRef<Note>> = [];

  get<K extends Kind>(kind: K, key: object): Facts[K] | undefined { return this.facts[kind].get(key); }

  set<K extends Kind>(kind: K, key: object, value: Facts[K] | undefined): void {
    const before = this.get(kind, key);
    if (before === value) return;
    this.notes = this.notes.filter((ref) => {
      const note = ref.deref();
      if (note && !note[kind].has(key)) note[kind].set(key, before);
      return note;
    });
    if (value === undefined) this.facts[kind].delete(key);
    else this.facts[kind].set(key, value);
  }

  /** The parts that are out of `shape`. */
  out(shape: object): ReadonlySet<any> | undefined { return this.get("hidden", shape); }

  /** Whether `part` was ever out of a shape. */
  wasOut(part: object): boolean { return this.parts.has(part); }

  hide(shape: object, part: any): void {
    const out = this.out(shape);
    if (out?.has(part)) return;
    this.set("hidden", shape, new Set([...out ?? [], part]));
    this.any = true;
    this.parts.add(part);
    if (!hiders.has(shape)) hiders.set(shape, new Set());
    hiders.get(shape)!.add(this);
  }

  show(shape: object, part: any): void {
    const out = this.out(shape);
    if (!out?.has(part)) return;
    const left = [...out].filter((x) => x !== part);
    this.set("hidden", shape, left.length ? new Set(left) : undefined);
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
    return (Object.keys(note) as Kind[]).flatMap((kind) => [...note[kind]].map(([key, before]) => ({ kind, key, before, after: this.get(kind, key) })));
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
export function belongsTo(list: object, rest: Rest): void { listed.set(list, rest); }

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
  return copy;
}
export const madeFrom = (part: object): object | undefined => madeOf.get(part);

/** `copy` is a copy of `m`: it stands for the same as `m`, and its parts for those that are out of `m` now. */
export function copied(m: any, copy: any): void {
  const from = madeOf.get(m);
  if (from) madeOf.set(copy, from);
  for (const rest of hiders.get(m) ?? []) for (const part of rest.out(m) ?? []) {
    const like = copy.submobjects[m.submobjects.indexOf(part)];
    if (like && !madeOf.has(like)) madeOf.set(like, part);
  }
}

/** Run `fn`, which gives `m` other members of the same build, as `restore()` does: what was not drawn is not drawn after it. */
export function sameHidden(m: any, fn: () => void): void {
  const at: Array<{ rest: Rest; path: number[] }> = [];
  const find = (x: any, path: number[]): void => {
    const rests = hiders.get(x);
    x.submobjects.forEach((part: any, i: number) => {
      for (const rest of rests ?? []) if (rest.out(x)?.has(part)) at.push({ rest, path: [...path, i] });
      find(part, [...path, i]);
    });
  };
  find(m, []);
  fn();
  for (const { rest, path } of at) {
    let shape = m;
    for (const i of path.slice(0, -1)) shape = shape?.submobjects[i];
    const part = shape?.submobjects[path.at(-1)!];
    if (part) rest.hide(shape, part);
  }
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
