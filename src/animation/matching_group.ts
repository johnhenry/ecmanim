// What the matching transforms have in common once they are over.

import { AnimationGroup } from "./composition.ts";
import type { AnimationConfig } from "./Animation.ts";
import { preserveMobjectIds, transplantFamilyState } from "../mobject/Mobject.ts";
import type { Mobject } from "../mobject/Mobject.ts";

/**
 * A group of animations that turns the parts of `source` into those of
 * `target`. When it is over, `target` is in the scene in place of `source` and
 * of the parts that came in on their own, and `source` looks as it did before,
 * so that it can be used again (Manim CE's TransformMatchingAbstractBase).
 *
 * A `source` that is part of a bigger mobject in the scene cannot be taken out
 * of it, so that one stays, looking like the target.
 */
export class MatchingGroup extends AnimationGroup {
  private _source: Mobject;
  private _target: Mobject;
  private _isPart = false;
  private _before: { copy: Mobject; children: Map<Mobject, Mobject[]> } | null = null;

  constructor(source: Mobject, target: Mobject, animations: any[], config: AnimationConfig = {}) {
    super(animations, config);
    this._source = source;
    this._target = target;
  }

  /** @internal */
  _enterScene(scene: { mobjects: Mobject[] }): void {
    super._enterScene(scene);
    this._isPart = !scene.mobjects.includes(this._source) && scene.mobjects.some((m) => m.getFamily().includes(this._source));
  }

  begin(): this {
    this.finished = false;
    const family = this._source.getFamily();
    this._before = {
      copy: preserveMobjectIds(() => this._source.copy()),
      children: new Map(family.map((m) => [m, m.submobjects.slice()])),
    };
    return super.begin();
  }

  finish(): this {
    super.finish();
    if (this._before && !this._isPart && this._source !== this._target) {
      transplantFamilyState(this._source, this._before.copy, this._before.children);
    }
    this._before = null;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.finished && !this._isPart ? [this._target] : super.getMobjectsToIntroduce();
  }

  getMobjectsToRemove(): Mobject[] {
    if (this._isPart) return super.getMobjectsToRemove();
    return [this._source, ...this.animations.flatMap((a) => [...a.getMobjectsToIntroduce(), ...a.getMobjectsToRemove()])]
      .filter((m) => m !== this._target);
  }
}
