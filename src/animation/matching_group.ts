// What the matching transforms have in common once they are over.

import { AnimationGroup, sceneOf } from "./composition.ts";
import type { AnimationConfig } from "./Animation.ts";
import { exchange, lookOf, noted, offTop, putBack, shown } from "./hand_over.ts";
import type { Look, Swap } from "./hand_over.ts";
import type { Mobject } from "../mobject/Mobject.ts";

// Kept beside the animations, as their fields are part of the cache key.
const looks = new WeakMap<object, Array<[Mobject, Look]>>();
/** Takes back what its end did to the scene. */
const ends = new WeakMap<object, () => void>();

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
  get _swap(): Swap {
    return { source: this._source, target: this._target, own: true };
  }

  /** @internal */
  _enterScene(scene: any, again = false): void {
    super._enterScene(scene, again);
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
      ends.set(this, noted(scene, () => {
        offTop(scene, this._loose().filter((m) => m !== this._source));
        exchange(scene, this._source, this._target);
      }));
    }
    return this;
  }

  /** The source, and the parts of the target that come in on their own. */
  private _noteLooks(): void {
    looks.set(this, [this._source, ...super.getMobjectsToIntroduce()].map((m) => [m, lookOf(m)]));
  }

  private _restoreLooks(): void {
    if (this._source !== this._target) {
      putBack(looks.get(this) ?? []);
    }
    looks.delete(this);
  }

  /** @internal */
  _rewind(): void {
    const scene = sceneOf(this), wasOver = this.finished;
    if (!wasOver) {
      super.finish(); // parts of the target that faded in are whole again
      this._restoreLooks();
      if (scene) offTop(scene, this._loose().filter((m) => m !== this._source));
    } else {
      ends.get(this)?.();
      ends.delete(this);
      if (scene) offTop(scene, this._loose().filter((m) => m !== this._source));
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
    const scene = sceneOf(this), there = scene ? shown(scene) : new Set([this._target]);
    return [this._source, ...this._loose()].filter((m) => !there.has(m));
  }
}
