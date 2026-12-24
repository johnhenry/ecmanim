// Brace mobjects: a curly-brace VMobject spanning a mobject's extent in a given
// direction, with helpers for attaching a text/tex label at the brace tip.
// Ported (shape-approximated) from ManimCommunity's manim/mobject/svg/brace.py.
// Two shapes (`glyph`): "stroke", a stroked centerline built from bezier points
// (two half-spans meeting at a central tip), and "filled", CE's own outline.

import { VMobject, VGroup } from "./VMobject.ts";
import { Mobject, Group } from "./Mobject.ts";
import { Text } from "./text/Text.ts";
import { MathTex } from "./mathtex.ts";
import type { Arc, Line } from "./geometry.ts";
import { parsePathToSubpaths } from "./svg_path.ts";
import { AnimationGroup } from "../animation/composition.ts";
import { FadeIn } from "../animation/Animation.ts";
import { GrowFromCenter } from "../animation/extra.ts";
import * as V from "../core/math/vector.ts";

/** Configuration for a Brace. */
export interface BraceConfig {
  direction?: number[];
  buff?: number;
  /**
   * `"stroke"`: a curly line of constant width. `"filled"`: Manim CE's brace, a
   * filled outline with thick shoulders and thin ends (`strokeWidth` 0 and
   * `fillOpacity` 1 unless given). Default `"stroke"`; `ArcBrace` and
   * `LineBrace` default to `"filled"`.
   */
  glyph?: "stroke" | "filled";
  /** How tight the curls are, for the `"filled"` glyph (default 2, as in CE): lower is rounder. The `"stroke"` glyph ignores it. */
  sharpness?: number;
  strokeColor?: any;
  fillColor?: any;
  color?: any;
  [key: string]: any;
}

const DEFAULT_BUFF = 0.2;
// Depth of the brace measured perpendicular to its span.
const BRACE_HEIGHT = 0.32;
// Index of the tip in the points braceCenterline() makes.
const STROKE_TIP_INDEX = 9;
// Cubic approximation constant for a quarter arc.
const K = 0.5523;

// Build a curly-brace CENTERLINE spanning `width` centered at the origin,
// opening downward (tip at -height): each half is [end-curl quarter arc] +
// [straight run] + [quarter arc into the tip]. Stroked, not filled — crisp
// at any span (the old hand-sketched filled band rendered as a wobble).
function braceCenterline(vm: VMobject, width: number, height: number): void {
  const w = Math.max(width, 0.01);
  const half = w / 2;
  const q = height / 2;
  const run = Math.max(half - 2 * q, 0); // straight-run half-length
  vm.points = [];
  vm.subpathStarts = [];

  const halfPath = (sign: 1 | -1): number[][] => {
    // From the outer end (sign*half, 0) curling to depth -q, running inward,
    // then curving down into the tip (0, -2q).
    const x0 = sign * half;
    const x1 = sign * (half - q);
    const x2 = sign * q;
    return [
      [x0, 0, 0],
      // quarter arc: tangent (0,-1) -> (-sign, 0)
      [x0, -q * K, 0], [x1 + sign * q * K, -q, 0], [x1, -q, 0],
      // straight run (as a degenerate cubic so the path stays uniform)
      [x1 - sign * run * 0.33, -q, 0], [x2 + sign * run * 0.33, -q, 0], [x2, -q, 0],
      // quarter arc into the tip: tangent (-sign, 0) -> (0, -1)
      [x2 - sign * q * K, -q, 0], [0, -2 * q + q * K, 0], [0, -2 * q, 0],
    ];
  };
  vm.appendBezierPoints(halfPath(-1), true);
  vm.appendBezierPoints(halfPath(1), true);
}

// CE's brace outline (manim/mobject/svg/brace.py, MIT), y down, for a straight
// run of length `run` in each of its four long edges.
const filledBracePath = (run: number): string =>
  `m0.01216 0c-0.01152 0-0.01216 6.103e-4 -0.01216 0.01311v0.007762c0.06776 \
0.122 0.1799 0.1455 0.2307 0.1455h${run}c0.03046 3.899e-4 0.07964 0.00449 \
0.1246 0.02636 0.0537 0.02695 0.07418 0.05816 0.08648 0.07769 0.001562 \
0.002538 0.004539 0.002563 0.01098 0.002563 0.006444-2e-8 0.009421-2.47e-5 \
0.01098-0.002563 0.0123-0.01953 0.03278-0.05074 0.08648-0.07769 0.04491\
-0.02187 0.09409-0.02597 0.1246-0.02636h${run}c0.05077 0 0.1629-0.02346 \
0.2307-0.1455v-0.007762c-1.78e-6 -0.0125-6.365e-4 -0.01311-0.01216-0.01311\
-0.006444-3.919e-8 -0.009348 2.448e-5 -0.01091 0.002563-0.0123 0.01953\
-0.03278 0.05074-0.08648 0.07769-0.04491 0.02187-0.09416 0.02597-0.1246 \
0.02636h${-run}c-0.04786 0-0.1502 0.02094-0.2185 0.1256-0.06833-0.1046-0.1706\
-0.1256-0.2185-0.1256h${-run}c-0.03046-3.899e-4 -0.07972-0.004491-0.1246\
-0.02636-0.0537-0.02695-0.07418-0.05816-0.08648-0.07769-0.001562-0.002538\
-0.004467-0.002563-0.01091-0.002563z`;
// Width of that outline with no straight run.
const FILLED_MIN_WIDTH = 0.90552;

// CE's outline spanning `width` centered at the origin, top edge at y = 0,
// pointing down. Returns the indices of the tip and of the two ends.
function braceOutline(vm: VMobject, width: number, sharpness: number): [number, [number, number]] {
  // toFixed: the path parser reads plain decimals.
  const run = Number(Math.max(0, (width * sharpness - FILLED_MIN_WIDTH) / 2).toFixed(12));
  const pts = parsePathToSubpaths(filledBracePath(run))[0];
  let minX = Infinity, maxX = -Infinity, minY = Infinity;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
  }
  const sx = width / (maxX - minX), midX = (minX + maxX) / 2;
  vm.points = [];
  vm.subpathStarts = [];
  vm.appendBezierPoints(pts.map((p) => [(p[0] - midX) * sx, minY - p[1], 0]), true);
  let tip = 0;
  for (let i = 1; i < vm.points.length; i++) {
    const [x, y] = vm.points[i], [bx, by] = vm.points[tip];
    if (y < by - 1e-9 || (y < by + 1e-9 && Math.abs(x) < Math.abs(bx))) tip = i;
  }
  // The upper corner at each end.
  const end = (side: number): number => {
    let best = 0;
    for (let i = 3; i < vm.points.length; i += 3) {
      const dx = side * (vm.points[i][0] - vm.points[best][0]);
      if (dx > 1e-9 || (dx > -1e-9 && vm.points[i][1] > vm.points[best][1])) best = i;
    }
    return best;
  };
  return [tip, [end(-1), end(1)]];
}

export class Brace extends VMobject {
  direction: number[];
  buff: number;
  glyph: "stroke" | "filled";
  // Where the tip is in `points`; null: use `_tip`, computed at construction.
  protected _tipIndex: number | null = null;
  private _endIndices: [number, number] | null = null;
  private _tip: number[];
  private _span: number;

  constructor(mobject: Mobject | number[][], config: BraceConfig = {}) {
    const glyph = config.glyph ?? "stroke";
    if (glyph !== "stroke" && glyph !== "filled") {
      throw new Error(`Brace: glyph must be "stroke" or "filled" (got ${JSON.stringify(glyph)})`);
    }
    const filled = glyph === "filled";
    super({
      fillOpacity: filled ? 1 : 0,
      strokeWidth: filled ? 0 : 4,
      color: (config as any).color ?? "#FFFFFF",
      ...(config as any),
    });
    this.glyph = glyph;
    this.direction = config.direction ?? V.DOWN;
    this.buff = config.buff ?? DEFAULT_BUFF;
    const dir = V.normalize(this.direction);

    // manim's algorithm: rotate the target into the frame where `direction`
    // is DOWN, take the bounding box THERE (so a diagonal line braced along
    // its normal hugs the line, not its world-axis bbox), then rotate the
    // placed brace back. Uses the actual family points, not bbox corners.
    const targetAngle = V.angleOf(dir);
    const baseAngle = V.angleOf(V.DOWN); // -pi/2
    const rot = baseAngle - targetAngle; // world -> brace frame
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const toFrame = (p: number[]): number[] => [p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos, 0];

    const pts: number[][] = [];
    if (mobject instanceof Mobject) {
      for (const m of mobject.getFamily()) for (const p of (m as any).points ?? []) pts.push(p);
      if (!pts.length) pts.push(mobject.getCenter());
    } else {
      for (const p of mobject as number[][]) pts.push(p);
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const p of pts) {
      const [x, y] = toFrame(p);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
    }
    const span = Math.max(maxX - minX, 0.01);
    this._span = span;

    // Build the glyph in the brace frame: spanning [minX, maxX], top
    // edge `buff` below the target's lower boundary, tip pointing DOWN.
    if (filled) [this._tipIndex, this._endIndices] = braceOutline(this, span, config.sharpness ?? 2);
    else braceCenterline(this, span, BRACE_HEIGHT);
    const frameCenterX = (minX + maxX) / 2;
    const frameTopY = minY - this.buff;
    this.shift([frameCenterX, frameTopY, 0]);
    const frameTip = [frameCenterX, frameTopY - BRACE_HEIGHT, 0];

    // Rotate everything back into world space.
    this.rotate(-rot, { aboutPoint: [0, 0, 0] });
    const fromFrame = (p: number[]): number[] => [p[0] * cos + p[1] * sin, -p[0] * sin + p[1] * cos, 0];
    this._tip = fromFrame(frameTip);

    if (config.color) this.setColor(config.color);
  }

  // The point at the tip of the brace (where a label attaches).
  getTip(): number[] {
    return this._tipIndex == null ? this._tip : V.clone(this.points[this._tipIndex]);
  }

  /**
   * Unit vector the brace points in (CE's `Brace.get_direction()`; here
   * `getDirection()` is VMobject's winding, "CW" or "CCW"). For the
   * `"filled"` glyph it is read from the outline, so it follows a brace that
   * was turned. CE measures from the center of the bounding box to the tip,
   * which is a few degrees off for a brace that is not level or upright.
   */
  getBraceDirection(): number[] {
    if (this._tipIndex != null && this._endIndices) {
      const [a, b] = this._endIndices;
      return V.normalize(V.sub(this.points[this._tipIndex], V.midpoint(this.points[a], this.points[b])));
    }
    return V.normalize(this.direction);
  }

  // Move a mobject so it sits just beyond the brace tip.
  putAtTip(mob: Mobject, buff = 0.25): this {
    const tip = this.getTip();
    const dir = this.getBraceDirection();
    mob.moveTo(V.add(tip, V.scale(dir, buff + mob.getHeight() / 2)));
    return this;
  }

  // Build a MathTex label placed at the brace tip.
  getTex(...tex: string[]): MathTex {
    const label = new MathTex(tex.join(""));
    this.putAtTip(label);
    return label;
  }

  // Build a Text label placed at the brace tip.
  getText(...text: string[]): Text {
    const label = new Text(text.join(" "));
    this.putAtTip(label);
    return label;
  }
}

// A Brace together with a label mobject, grouped for convenience.
export interface BraceLabelConfig {
  braceDirection?: number[];
  buff?: number;
  labelBuff?: number;
  labelConstructor?: (text: string) => Mobject;
  /** Options for the {@link Brace} itself, e.g. `{ glyph: "filled" }` (CE's `brace_config`). */
  braceConfig?: BraceConfig;
  [key: string]: any;
}

export class BraceLabel extends Group {
  brace: Brace;
  label: Mobject;
  private _braceConfig: BraceConfig;
  private _labelBuff: number;
  private _labelConstructor: (text: string) => Mobject;

  constructor(mobject: Mobject, text: string, config: BraceLabelConfig = {}) {
    super();
    const braceDirection = config.braceDirection ?? V.DOWN;
    const labelConstructor = config.labelConstructor
      ?? ((t: string) => new MathTex(t));
    this._braceConfig = { direction: braceDirection, buff: config.buff, ...config.braceConfig };
    this._labelBuff = config.labelBuff ?? 0.25;
    this._labelConstructor = labelConstructor;
    this.brace = new Brace(mobject, this._braceConfig);
    this.label = labelConstructor(text);
    this.brace.putAtTip(this.label, this._labelBuff);
    this.add(this.brace, this.label);
  }

  /**
   * Replace the brace with one around `mobject` (a mobject, or several) and
   * move the label to its tip. The new brace takes the options this one was
   * built with; `config` overrides them.
   */
  shiftBrace(mobject: Mobject | Mobject[], config: BraceConfig = {}): this {
    const target = Array.isArray(mobject) ? new Group(...mobject) : mobject;
    const old = this.brace;
    this._braceConfig = { ...this._braceConfig, ...config };
    this.brace = new Brace(target, this._braceConfig);
    this._swap(old, this.brace);
    this.brace.putAtTip(this.label, this._labelBuff);
    return this;
  }

  /** Replace the label with a new one made from `text`, at the brace's tip. */
  changeLabel(text: string): this {
    const old = this.label;
    this.label = this._labelConstructor(text);
    this.brace.putAtTip(this.label, this._labelBuff);
    this._swap(old, this.label);
    return this;
  }

  /** {@link BraceLabel.shiftBrace} and {@link BraceLabel.changeLabel} in one call. */
  changeBraceLabel(mobject: Mobject | Mobject[], text: string): this {
    return this.shiftBrace(mobject).changeLabel(text);
  }

  /** An animation that brings in the brace and the label together: `scene.play(label.creationAnim())`. */
  creationAnim(
    labelAnim: new (mobject: any) => any = FadeIn,
    braceAnim: new (mobject: any) => any = GrowFromCenter,
  ): AnimationGroup {
    return new AnimationGroup([new braceAnim(this.brace), new labelAnim(this.label)]);
  }

  // Put `next` where `old` was among the submobjects.
  private _swap(old: Mobject, next: Mobject): void {
    const i = this.submobjects.indexOf(old);
    if (i < 0) this.add(next);
    else this.submobjects[i] = next;
  }

  // Shift the whole group so the brace still hugs a (new) mobject.
  getBrace(): Brace {
    return this.brace;
  }

  getLabel(): Mobject {
    return this.label;
  }
}

// Alias matching manim's BraceText (label built from a tex string).
export class BraceText extends BraceLabel {
  constructor(mobject: Mobject, text: string, config: BraceLabelConfig = {}) {
    super(mobject, text, {
      labelConstructor: (t: string) => new MathTex(t),
      ...config,
    });
  }
}

// A brace spanning the segment between two points.
export interface BraceBetweenPointsConfig extends BraceConfig {
  direction?: number[];
}

export class BraceBetweenPoints extends Brace {
  constructor(p1: number[], p2: number[], config: BraceBetweenPointsConfig = {}) {
    // Default direction is perpendicular to the p1->p2 segment.
    let direction = config.direction;
    if (!direction) {
      const along = V.normalize(V.sub(p2, p1));
      direction = [along[1], -along[0], 0];
    }
    super([p1, p2], { ...config, direction });
  }
}

// Where the normals at the two ends of the arc's first curve meet.
function arcCenterOf(arc: Arc): number[] {
  const [a, h1, h2, b] = arc.points;
  const t1 = V.sub(h1, a), t2 = V.sub(h2, b);
  const det = t1[0] * t2[1] - t1[1] * t2[0];
  if (Math.abs(det) < 1e-12) return arc.arcCenter;
  const k1 = V.dot(a, t1), k2 = V.dot(b, t2);
  return [(k1 * t2[1] - k2 * t1[1]) / det, (t1[0] * k2 - t2[0] * k1) / det, a[2]];
}

/**
 * A brace bent around an `Arc` (CE's `ArcBrace`): built straight, as long as the
 * arc, then wrapped with the complex exponential. `direction` is `RIGHT` for the
 * outside of the arc (the default) and `LEFT` for the inside. As in CE it gets
 * smaller with the arc's radius.
 */
export class ArcBrace extends Brace {
  constructor(arc?: Arc | null, config: BraceConfig = {}) {
    // From the points, so a moved, turned or scaled arc is braced where it is.
    const center = arc ? arcCenterOf(arc) : V.ORIGIN;
    const from = arc ? V.sub(arc.points[0], center) : null;
    const radius = from ? V.length(from) : 1;
    const startAngle = from ? V.angleOf(from) : -1;
    const angle = arc ? arc.angle : 2;
    const s = Math.max(1, radius);
    super([[0, startAngle * s, 0], [0, (startAngle + angle) * s, 0]], {
      ...config, direction: config.direction ?? V.RIGHT, glyph: config.glyph ?? "filled",
    });
    this._tipIndex ??= STROKE_TIP_INDEX;
    const dx = Math.log(Math.max(radius, 0.3));
    const wrap = ([x, y]: number[]): number[] => {
      const r = Math.exp(x / s + dx), a = y / s;
      return [center[0] + r * Math.cos(a), center[1] + r * Math.sin(a), center[2] ?? 0];
    };
    // As in CE, a handle is wrapped from a spot right by its anchor, so the
    // curves keep their tangents.
    this.points = this.points.map((p, i, all) => {
      if (i % 3 === 0) return wrap(p);
      const anchor = all[i % 3 === 1 ? i - 1 : i + 1], at = wrap(anchor);
      return V.add(at, V.scale(V.sub(wrap(V.lerp(anchor, p, 0.01)), at), 100));
    });
  }
}

/**
 * A brace along a `Line`, on the side `direction` points to as seen with the
 * line laid flat (ManimGL's `LineBrace`): `UP`, the default, is the left side
 * going from start to end.
 */
export class LineBrace extends Brace {
  constructor(line: Line, config: BraceConfig = {}) {
    const angle = line.getAngle(), center = line.getCenter();
    const flat = line.points.map((p) => V.add(center, V.rotateVector(V.sub(p, center), -angle)));
    super(flat, { ...config, direction: config.direction ?? V.UP, glyph: config.glyph ?? "filled" });
    this._tipIndex ??= STROKE_TIP_INDEX;
    this.rotate(angle, { aboutPoint: center });
  }
}

void VGroup;
