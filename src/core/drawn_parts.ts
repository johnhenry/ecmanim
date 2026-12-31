// A part that was taken out of the scene stays a part of its shape (#534): the
// label of a box keeps its place in `box.submobjects`, moves with the box and
// counts in its bounding box. The scene remembers that it is not drawn there.
//
// Whoever draws or measures a list of mobjects does it inside drawing(), and
// goes down with partsDrawn() where it would take `submobjects`. Which scene a
// list belongs to is known by the list itself, as a mobject can be in two.

/** By shape: the parts of it that are not drawn. The sets are never changed, only replaced. */
export type Hidden = Map<object, ReadonlySet<any>>;

/** What a scene hides. */
export interface Hiding { hidden: Hidden }

const listed = new WeakMap<object, Hiding>();
/** By shape: the scenes that took a part out of it at some time. */
const hiders = new WeakMap<object, Set<Hiding>>();
let current: Hidden | null = null;

/** Say that `list` is what a scene draws, with what it hides. */
export function belongsTo(list: object, scene: Hiding): void { listed.set(list, scene); }

export function hide(scene: Hiding, shape: object, part: any): void {
  scene.hidden.set(shape, new Set([...scene.hidden.get(shape) ?? [], part]));
  if (!hiders.has(shape)) hiders.set(shape, new Set());
  hiders.get(shape)!.add(scene);
}

/** Run `fn`, which gives `m` other members of the same build, as `restore()` does: what was not drawn is not drawn after it. */
export function sameHidden(m: any, fn: () => void): void {
  const at: Array<{ scene: Hiding; path: number[] }> = [];
  const find = (x: any, path: number[]): void => {
    const scenes = hiders.get(x);
    x.submobjects.forEach((part: any, i: number) => {
      for (const scene of scenes ?? []) if (scene.hidden.get(x)?.has(part)) at.push({ scene, path: [...path, i] });
      find(part, [...path, i]);
    });
  };
  find(m, []);
  fn();
  for (const { scene, path } of at) {
    let shape = m;
    for (const i of path.slice(0, -1)) shape = shape?.submobjects[i];
    const part = shape?.submobjects[path.at(-1)!];
    if (part) hide(scene, shape, part);
  }
}

/** Run `fn`, which draws or measures `list` and returns when it is done. A list no scene knows is taken as it is, or as the one around it. */
export function drawing<T>(list: object, fn: () => T): T {
  const before = current;
  current = listed.get(list)?.hidden ?? current;
  try { return fn(); } finally { current = before; }
}

/** The members of `m` that are drawn. */
export function partsDrawn(m: any, hidden: Hidden | null | undefined = current): any[] {
  const out = hidden?.get(m);
  return out ? m.submobjects.filter((part: any) => !out.has(part)) : m.submobjects ?? [];
}

/** `m` and everything in it that is drawn. */
export function familyDrawn(m: any, hidden: Hidden | null | undefined = current): any[] {
  if (!hidden?.size) return m.getFamily?.() ?? [m];
  const out: any[] = [];
  const walk = (x: any): void => { out.push(x); for (const part of partsDrawn(x, hidden)) walk(part); };
  walk(m);
  return out;
}

/** Take what is not drawn of the mobjects in `list` out of their copies: nobody would hide it there. Returns the copies. */
export function dropHidden<T>(list: readonly T[], copies: T[]): T[] {
  drawing(list, () => {
    if (!current?.size) return;
    const clean = (m: any, copy: any): void => {
      const out = current!.get(m), parts: any[] = m.submobjects;
      if (copy.submobjects.length !== parts.length) return; // a class that builds its members anew
      parts.forEach((part, i) => { if (!out?.has(part)) clean(part, copy.submobjects[i]); });
      if (out) copy.submobjects = copy.submobjects.filter((_: any, i: number) => !out.has(parts[i]));
    };
    list.forEach((m, i) => clean(m, copies[i]));
  });
  return copies;
}
