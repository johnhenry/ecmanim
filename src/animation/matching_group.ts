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
 * When `source` is part of a bigger mobject in the scene, `target` takes its
 * place in there, as with `scene.replace()`. (CE takes that mobject apart.)
 */
export class MatchingGroup extends AnimationGroup {
  protected _source: Mobject;
  protected _target: Mobject;
  /** What `_source` is a direct part of, when it is not in the scene itself. */
  private _parent: Mobject | null = null;
  private _before: { copy: Mobject; children: Map<Mobject, Mobject[]> } | null = null;

  constructor(source: Mobject, target: Mobject, animations: any[], config: AnimationConfig = {}) {
    super(animations, config);
    this._source = source;
    this._target = target;
  }

  /** @internal */
  _enterScene(scene: { mobjects: Mobject[] }): void {
    super._enterScene(scene);
    this._parent = null;
    if (scene.mobjects.includes(this._source)) return;
    for (const m of scene.mobjects) {
      this._parent = m.getFamily().find((part) => part.submobjects.includes(this._source)) ?? null;
      if (this._parent) return;
    }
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
    if (this._before && this._source !== this._target) {
      transplantFamilyState(this._source, this._before.copy, this._before.children);
      const parts = this._parent?.submobjects;
      if (parts?.includes(this._target)) parts.splice(parts.indexOf(this._source), 1);
      else if (parts) parts[parts.indexOf(this._source)] = this._target;
    }
    this._before = null;
    return this;
  }

  getMobjectsToIntroduce(): Mobject[] {
    return this.finished ? (this._parent ? [] : [this._target]) : super.getMobjectsToIntroduce();
  }

  getMobjectsToRemove(): Mobject[] {
    return [this._source, ...this.animations.flatMap((a) => [...a.getMobjectsToIntroduce(), ...a.getMobjectsToRemove()])]
      .filter((m) => m !== this._target);
  }
}
