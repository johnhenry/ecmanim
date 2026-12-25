// What the matching transforms have in common once they are over.

import { AnimationGroup, sceneOf } from "./composition.ts";
import type { AnimationConfig } from "./Animation.ts";
import { preserveMobjectIds, transplantFamilyState } from "../mobject/Mobject.ts";
import type { Mobject } from "../mobject/Mobject.ts";

interface Look { copy: Mobject; children: Map<Mobject, Mobject[]> }

// Kept beside the animations, as their fields are part of the cache key.
const looks = new WeakMap<object, Array<[Mobject, Look]>>();
/** By scene: what a matching transform took out and none has put in since. */
const gone = new WeakMap<object, WeakSet<Mobject>>();

function lookOf(m: Mobject): Look {
  return {
    copy: preserveMobjectIds(() => m.copy()),
    children: new Map(m.getFamily().map((part) => [part, part.submobjects.slice()])),
  };
}

/** Put `next` wherever `old` is: in the scene, and in every group there. In the scene when `old` is nowhere. */
function exchange(scene: any, old: Mobject, next: Mobject): void {
  let found = false;
  const own = new Set([...old.getFamily(), ...next.getFamily()]);
  for (const group of new Set<Mobject>(scene.mobjects.flatMap((m: Mobject) => m.getFamily()))) {
    if (own.has(group) || !group.submobjects.includes(old)) continue;
    const parts = group.submobjects.filter((m) => m !== old || !group.submobjects.includes(next));
    group.submobjects = parts.map((m) => (m === old ? next : m));
    found = true;
  }
  if (scene.mobjects.includes(old)) scene.remove(old);
  else if (found) return;
  scene.add(next);
}

/**
 * A group of animations that turns the parts of `source` into those of
 * `target`. When it is over, `target` is in the scene in place of `source` and
 * of the parts that came in on their own, and `source` looks as it did before,
 * so that it can be used again (Manim CE's TransformMatchingAbstractBase).
 *
 * When `source` is part of bigger mobjects in the scene, `target` takes its
 * place in there, as with `scene.replace()`. (CE takes those mobjects apart.)
 * Their fields that name `source`, such as `group.title`, are not changed.
 */
export class MatchingGroup extends AnimationGroup {
  protected _source: Mobject;
  protected _target: Mobject;

  constructor(source: Mobject, target: Mobject, animations: any[], config: AnimationConfig = {}) {
    super(animations, config);
    this._source = source;
    this._target = target;
  }

  /** @internal */
  get _handsOver(): boolean {
    return true;
  }

  /** @internal */
  _enterScene(scene: any): void {
    super._enterScene(scene);
    // Now, as another animation that begins at the same time may hide parts.
    this._noteLooks();
  }

  begin(): this {
    if (!looks.has(this)) this._noteLooks();
    return super.begin();
  }

  finish(): this {
    super.finish();
    this._restoreLooks();
    const scene = sceneOf(this);
    if (scene && this._source !== this._target) {
      const loose = this._loose();
      scene.remove(...loose.filter((m) => m !== this._source));
      exchange(scene, this._source, this._target);
      const out = gone.get(scene) ?? new WeakSet<Mobject>();
      gone.set(scene, out);
      for (const m of [this._source, ...loose]) out.add(m);
      out.delete(this._target);
    }
    return this;
  }

  /** The source, and the parts of the target that come in on their own. */
  private _noteLooks(): void {
    looks.set(this, [this._source, ...super.getMobjectsToIntroduce()].map((m) => [m, lookOf(m)]));
  }

  private _restoreLooks(): void {
    if (this._source !== this._target) {
      for (const [m, look] of looks.get(this) ?? []) transplantFamilyState(m, look.copy, look.children);
    }
    looks.delete(this);
  }

  /** @internal */
  _rewind(): void {
    const scene = sceneOf(this), wasOver = this.finished;
    if (!wasOver) {
      super.finish(); // parts of the target that faded in are whole again
      this._restoreLooks();
      scene?.remove(...this._loose().filter((m) => m !== this._source));
    } else if (scene && this._source !== this._target) {
      exchange(scene, this._target, this._source);
      gone.get(scene)?.delete(this._source);
    }
    this.finished = false;
  }

  /** What the animations of the parts put in the scene or take out. */
  private _loose(): Mobject[] {
    return this.animations.flatMap((a) => [...a.getMobjectsToIntroduce(), ...a.getMobjectsToRemove()]);
  }

  getMobjectsToIntroduce(): Mobject[] {
    if (!this.finished) return super.getMobjectsToIntroduce();
    return sceneOf(this) ? [] : [this._target];
  }

  getMobjectsToRemove(): Mobject[] {
    // Not finished: played backwards at the end (Repeat with yoyo).
    if (!this.finished) return this._loose().filter((m) => m !== this._source);
    const scene = sceneOf(this), out = scene && gone.get(scene);
    return [this._source, ...this._loose()].filter((m) => (out ? out.has(m) : m !== this._target));
  }
}
