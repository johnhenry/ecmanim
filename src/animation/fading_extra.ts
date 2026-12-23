// ManimGL fading variants (animation/fading.py): fades from / to a point, and
// the V-fades that change opacity only, so the mobject's own updaters (or
// another animation) can keep moving it meanwhile.

import { Animation, FadeIn, FadeOut } from "./Animation.ts";
import type { AnimationConfig, FadeConfig } from "./Animation.ts";
import { thereAndBack } from "./rate_functions.ts";
import type { Mobject } from "../mobject/Mobject.ts";

/** GL `FadeInFromPoint(mobject, point)`: fade in while growing out of `point` into place. */
export class FadeInFromPoint extends FadeIn {
  constructor(mobject: Mobject, point: number[], config: FadeConfig = {}) {
    super(mobject, { ...config, targetPosition: point, scale: 0 });
  }
}

/** GL `FadeOutToPoint(mobject, point)`: fade out while shrinking into `point`. */
export class FadeOutToPoint extends FadeOut {
  constructor(mobject: Mobject, point: number[], config: FadeConfig = {}) {
    super(mobject, { ...config, targetPosition: point, scale: 0 });
  }
}

/**
 * GL `VFadeIn(vmobject)`: fade the fill and stroke opacity of the whole family
 * in from 0. Unlike {@link FadeIn} it never touches the points and leaves the
 * mobject's updaters running, so it can play while the mobject is moved by an
 * updater or by another animation in the same `play()`.
 */
export class VFadeIn extends Animation {
  /** Fill / stroke opacity of each family member when the animation began. */
  startOpacities: Array<{ fill: number; stroke: number }> = [];

  constructor(vmobject: Mobject, config: AnimationConfig = {}) {
    super(vmobject, { suspendMobjectUpdating: false, ...config, introducer: config.introducer ?? true });
  }

  begin(): this {
    this.started = true;
    this.startOpacities = this.mobject.getFamily().map((m: any) => ({
      fill: m.fillOpacity ?? m.opacity ?? 1,
      stroke: m.strokeOpacity ?? m.opacity ?? 1,
    }));
    this.interpolate(0);
    return this;
  }

  /** The opacity factor at eased progress `alpha` (VFadeOut flips it). */
  protected fadeFactor(alpha: number): number {
    return alpha;
  }

  interpolateMobject(alpha: number): void {
    const k = this.fadeFactor(alpha);
    const fam = this.mobject.getFamily();
    const n = Math.min(fam.length, this.startOpacities.length);
    for (let i = 0; i < n; i++) {
      fam[i].fillOpacity = this.startOpacities[i].fill * k;
      fam[i].strokeOpacity = this.startOpacities[i].stroke * k;
    }
  }

  /** Put the opacities back as they were (used by the removers once the mobject has left). */
  protected restoreOpacities(): void {
    const fam = this.mobject.getFamily();
    const n = Math.min(fam.length, this.startOpacities.length);
    for (let i = 0; i < n; i++) {
      fam[i].fillOpacity = this.startOpacities[i].fill;
      fam[i].strokeOpacity = this.startOpacities[i].stroke;
    }
  }
}

/**
 * GL `VFadeOut(vmobject)`: fade fill and stroke opacity out to 0, then remove
 * the mobject. As with {@link FadeOut}, the opacities are put back once it has
 * left the scene, so adding it again shows it.
 */
export class VFadeOut extends VFadeIn {
  constructor(vmobject: Mobject, config: AnimationConfig = {}) {
    super(vmobject, { ...config, introducer: config.introducer ?? false, remover: config.remover ?? true });
  }

  protected fadeFactor(alpha: number): number {
    return 1 - alpha;
  }

  finish(): this {
    super.finish();
    if (this.remover) this.restoreOpacities();
    return this;
  }
}

/** GL `VFadeInThenOut(vmobject)`: fade in and back out (`thereAndBack`), then remove the mobject. */
export class VFadeInThenOut extends VFadeIn {
  constructor(vmobject: Mobject, config: AnimationConfig = {}) {
    super(vmobject, { ...config, rateFunc: config.rateFunc ?? thereAndBack, remover: config.remover ?? true });
  }

  finish(): this {
    super.finish();
    if (this.remover) this.restoreOpacities();
    return this;
  }
}
