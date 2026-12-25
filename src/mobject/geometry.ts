// Geometric VMobjects: Arc, Circle, Dot, Ellipse, Annulus, Line, Arrow,
// Polygon, Rectangle, Square, RegularPolygon, Triangle.

import { VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Mobject } from "./Mobject.ts";
import * as V from "../core/math/vector.ts";
import { arcBezierPoints } from "../core/math/bezier.ts";
import { RED, WHITE } from "../core/color.ts";
import { ArrowTriangleFilledTip } from "./tips.ts";
import type { ArrowTip } from "./tips.ts";

export interface ArcConfig extends VMobjectConfig {
  radius?: number;
  startAngle?: number;
  angle?: number;
  arcCenter?: number[];
  /** Alias for `arcCenter` (issue #37): every other point-like mobject
   *  (Dot, Text, ...) positions via a `point` config key, so Arc/Circle
   *  accepting-but-silently-discarding it was a recurring trap --
   *  MobjectConfig's index signature means TypeScript can't catch the
   *  mismatch either. `arcCenter` wins when both are given. */
  point?: number[];
}

export class Arc extends VMobject {
  radius: number;
  startAngle: number;
  angle: number;
  arcCenter: number[];

  constructor(config: ArcConfig = {}) {
    super(config);
    this.radius = config.radius ?? 1;
    this.startAngle = config.startAngle ?? 0;
    this.angle = config.angle ?? Math.PI / 2;
    this.arcCenter = config.arcCenter ?? config.point ?? V.ORIGIN;
    const pts = arcBezierPoints(this.radius, this.startAngle, this.angle, this.arcCenter);
    this.appendBezierPoints(pts);
  }

  /**
   * CE `get_arc_center()`: the centre of the circle this arc is on, read from
   * its points, so it is right after the arc was moved, turned or scaled. For
   * an arc without curvature it is the middle between the two ends (CE: the
   * origin, with a warning).
   */
  getArcCenter(): number[] {
    const [a, b, c, d] = this.points;
    const last = this.points[this.points.length - 1];
    if (!d) return a ? V.clone(a) : [0, 0, 0];
    // The first curve's ends and its middle are on the circle.
    const middle = V.scale(V.add(V.add(a, V.scale(V.add(b, c), 3)), d), 1 / 8);
    return circumcenter(a, middle, d) ?? V.midpoint(a, last);
  }

  /** GL `get_radius()`: the distance from the arc's centre to its start, as it is now (`radius` is the value it was built with). */
  getRadius(): number {
    return this.points.length ? V.distance(this.points[0], this.getArcCenter()) : 0;
  }

  /** GL `get_start_angle()`: where the arc starts, as an angle around its centre in [0, 2π). */
  getStartAngle(): number {
    return this._angleAt(this.points[0]);
  }

  /** CE `stop_angle()`, GL `get_stop_angle()`: where the arc ends, as an angle around its centre in [0, 2π). */
  getStopAngle(): number {
    return this._angleAt(this.points[this.points.length - 1]);
  }

  /** CE `move_arc_center_to(point)`. */
  moveArcCenterTo(point: number[]): this {
    return this.shift(V.sub(point, this.getArcCenter()));
  }

  private _angleAt(point: number[] | undefined): number {
    if (!point) return 0;
    const angle = V.angleOf(V.sub(point, this.getArcCenter()));
    // A hair below 0 is 0, not a hair below a full turn.
    return angle < 0 && angle > -1e-9 ? 0 : (angle + 2 * Math.PI) % (2 * Math.PI);
  }
}

/** The centre of the circle through three points, in the plane they lie in; undefined when they are on one line. */
function circumcenter(a: number[], b: number[], c: number[]): number[] | undefined {
  const u = V.sub(b, a), v = V.sub(c, a), n = V.cross(u, v);
  const uu = V.dot(u, u), vv = V.dot(v, v), nn = V.dot(n, n);
  if (nn <= 1e-14 * uu * vv || nn === 0) return undefined;
  return V.add(a, V.scale(V.cross(V.sub(V.scale(v, uu), V.scale(u, vv)), n), 1 / (2 * nn)));
}

/** Options of {@link Circle.surround}. */
export interface CircleSurroundOptions {
  /** With `stretch`, the axis the mobject's own size is matched on first. Default 0. */
  dimToMatch?: number;
  /** Take the mobject's proportions, which makes an ellipse. Default false. */
  stretch?: boolean;
  /** The circle's size as a multiple of the smallest one around the mobject's bounding box (CE `buffer_factor`). Default 1.2. */
  bufferFactor?: number;
  /** Add this to the smallest circle's width instead of multiplying by `bufferFactor`. */
  buff?: number;
}

export class Circle extends Arc {
  constructor(config: ArcConfig = {}) {
    // manim's Circle defaults to a RED stroke with no fill.
    super({ angle: 2 * Math.PI, fillOpacity: 0, ...config, color: config.color ?? RED });
    if (config.fillColor != null && config.fillOpacity == null) this.fillOpacity = 1;
  }

  /** CE `Circle.from_three_points(p1, p2, p3)`: the circle through three points. Throws a `RangeError` when they are on one line. */
  static fromThreePoints(p1: number[], p2: number[], p3: number[], config: ArcConfig = {}): Circle {
    const center = circumcenter(p1, p2, p3);
    if (!center) throw new RangeError("Circle.fromThreePoints: the three points are on one line, so no circle goes through them.");
    return new Circle({ ...config, radius: V.distance(p1, center) }).shift(center);
  }

  /**
   * CE `point_at_angle(angle)`: the point of the circle in the direction
   * `angle` (radians, counterclockwise from the right) as seen from its centre.
   * That stays true when the circle was turned or flipped (as in ManimGL; CE
   * counts from the point the circle starts at), and when it was stretched.
   */
  pointAtAngle(angle: number): number[] {
    const at = (alpha: number) => this.pointFromProportion(alpha);
    const start = at(0), center = V.midpoint(start, at(0.5));
    const u = V.sub(start, center), v = V.sub(at(0.25), center);
    // Every point is center + u cos(t) + v sin(t); find the t in that direction.
    const d = [Math.cos(angle), Math.sin(angle)];
    const du = d[0] * u[1] - d[1] * u[0], dv = d[0] * v[1] - d[1] * v[0];
    const t = Math.atan2(-du, dv);
    const p = V.add(V.scale(u, Math.cos(t)), V.scale(v, Math.sin(t)));
    return V.add(center, p[0] * d[0] + p[1] * d[1] < 0 ? V.scale(p, -1) : p);
  }

  /**
   * CE `Circle.surround(mobject, dim_to_match=0, stretch=False,
   * buffer_factor=1.2)`: move and resize the circle so it goes around the
   * mobject's bounding box, its width `bufferFactor` times the box's diagonal.
   */
  surround(mobject: Mobject, { dimToMatch = 0, stretch = false, bufferFactor = 1.2, buff }: CircleSurroundOptions = {}): this {
    const width = mobject.getWidth(), height = mobject.getHeight();
    if (stretch) this.replace(mobject, { dimToMatch, stretch });
    else this.moveTo(mobject.getCenter());
    const diagonal = Math.hypot(width, height);
    const current = this.getWidth();
    return current > 0 ? this.scale((buff == null ? diagonal * bufferFactor : diagonal + buff) / current) : this;
  }
}

export interface DotConfig extends ArcConfig {
  point?: number[];
}

export class Dot extends Circle {
  constructor(config: DotConfig = {}) {
    const point = config.point ?? V.ORIGIN;
    // manim's Dot defaults to a filled WHITE dot (radius 0.08, no stroke).
    super({ radius: config.radius ?? 0.08, fillOpacity: 1, strokeWidth: 0, ...config, color: config.color ?? WHITE });
    this.moveTo(point);
  }
}

/** A `Dot` of radius 0.04, half the usual size (ManimGL `SmallDot`). */
export class SmallDot extends Dot {
  constructor(config: DotConfig = {}) {
    super({ ...config, radius: config.radius ?? 0.04 });
  }
}

export interface EllipseConfig extends VMobjectConfig {
  width?: number;
  height?: number;
}

export class Ellipse extends VMobject {
  constructor(config: EllipseConfig = {}) {
    super({ ...config, color: config.color ?? RED }); // manim: Ellipse(Circle) -> RED
    const w = config.width ?? 2;
    const h = config.height ?? 1;
    const pts = arcBezierPoints(1, 0, 2 * Math.PI);
    this.appendBezierPoints(pts);
    this.stretch(w / 2, 0);
    this.stretch(h / 2, 1);
    this.fillOpacity = config.fillOpacity ?? 0;
  }
}

export interface AnnulusConfig extends VMobjectConfig {
  outerRadius?: number;
  innerRadius?: number;
  arcCenter?: number[];
}

export class Annulus extends VMobject {
  constructor(config: AnnulusConfig = {}) {
    super({ fillOpacity: 1, strokeWidth: 0, ...config });
    // manim defaults: inner_radius=1, outer_radius=2.
    const outer = config.outerRadius ?? 2;
    const inner = config.innerRadius ?? 1;
    const center = config.arcCenter ?? V.ORIGIN;
    // Outer ring CCW, inner ring CW — even-odd fill leaves the hole.
    this.appendBezierPoints(arcBezierPoints(outer, 0, 2 * Math.PI, center), true);
    this.appendBezierPoints(arcBezierPoints(inner, 0, -2 * Math.PI, center), true);
  }
}

export interface LineConfig extends VMobjectConfig {
  start?: number[];
  end?: number[];
  /** Distance to trim from both ends (CE `Line(buff=0)`); ignored when the
   *  line is shorter than `2 * buff`. */
  buff?: number;
  /** If nonzero, bend the line into an arc spanning this angle in radians
   *  (CE `Line(path_arc=0)`, built as an `ArcBetweenPoints`). */
  pathArc?: number;
}

export class Line extends VMobject {
  start: number[];
  end: number[];
  pathArc: number;

  constructor(start: number[] | LineConfig = V.LEFT, end: number[] = V.RIGHT, config: LineConfig = {}) {
    // Allow Line({start, end, ...}) style too.
    if (start && typeof start === "object" && !Array.isArray(start) && (start as LineConfig).start) {
      config = start as LineConfig;
      start = config.start as number[];
      end = config.end as number[];
    }
    super(config);
    this.start = (start as number[]) ?? V.LEFT;
    this.end = end ?? V.RIGHT;
    this.fillOpacity = 0;
    this.pathArc = config.pathArc ?? 0;
    if (this.pathArc) this._bend(this.start, this.end, this.pathArc);
    else this.setPointsAsCorners([this.start, this.end]);
    this._accountForBuff(config.buff ?? 0);
  }

  /** manim: `ArcBetweenPoints(start, end, angle=path_arc)`. */
  private _bend(start: number[], end: number[], angle: number): void {
    this.points = [];
    this.subpathStarts = [];
    this.appendBezierPoints(arcBezierPoints(1, 0, angle));
    // Bend the shaft only: a line that is bent later can have tips or labels.
    const { submobjects } = this;
    this.submobjects = [];
    const c0 = this.points[0];
    const cv = V.sub(this.points[this.points.length - 1], c0);
    const tv = V.sub(end, start);
    if (V.length(cv) > 1e-9 && V.length(tv) > 1e-9) {
      this.scale(V.length(tv) / V.length(cv), { aboutPoint: c0 });
      this.rotate(V.angleOf(tv) - V.angleOf(cv), { aboutPoint: c0 });
    }
    this.shift(V.sub(start, this.points[0]));
    this.submobjects = submobjects;
  }

  /** manim `Line._account_for_buff`. */
  private _accountForBuff(buff: number): void {
    if (!(buff > 0)) return;
    const length = this.pathArc ? this.getArcLength() : V.distance(this.points[0], this.points[this.points.length - 1]);
    if (length >= 2 * buff) this.pointwiseBecomePartial(this, buff / length, 1 - buff / length);
  }

  getStart() { return this.points[0]; }
  getEnd() { return this.points[this.points.length - 1]; }
  getLength() { return V.distance(this.getStart(), this.getEnd()); }
  getAngle() { return V.angleOf(V.sub(this.getEnd(), this.getStart())); }
  /** manim parity (get_unit_vector): normalized direction start -> end. */
  getUnitVector(): number[] {
    return V.normalize(V.sub(this.getEnd(), this.getStart()));
  }

  /** CE `get_vector()`: from the start to the end. */
  getVector(): number[] {
    return V.sub(this.getEnd(), this.getStart());
  }

  /** CE `get_slope()`: rise over run in the plane of the screen. Very large for a vertical line, not infinite. */
  getSlope(): number {
    return Math.tan(this.getAngle());
  }

  /** CE `get_projection(point)`: the point nearest to `point` on the endless line through the two ends. */
  getProjection(point: number[]): number[] {
    const start = this.getStart(), unit = this.getUnitVector();
    return V.add(start, V.scale(unit, V.dot(V.sub(point, start), unit)));
  }

  /** CE `set_angle(angle, about_point=None)`: turn the line to `angle` radians, around its start unless `aboutPoint` is given. */
  setAngle(angle: number, { aboutPoint }: { aboutPoint?: number[] } = {}): this {
    return this.rotate(angle - this.getAngle(), { aboutPoint: aboutPoint ?? V.clone(this.getStart()) });
  }

  /**
   * CE `set_length(length)`: make the distance between the two ends `length`,
   * keeping the middle in place. The tips of a straight arrow keep their size.
   */
  setLength(length: number): this {
    const start = this.getStart(), end = this.getEnd();
    const current = V.distance(start, end);
    if (!(current > 1e-9)) throw new Error(`${this.constructor.name}.setLength(): the line has no length, so no direction to grow in.`);
    if (this.pathArc) return this.scale(length / current);
    const middle = V.midpoint(start, end), half = V.scale(V.sub(end, start), length / current / 2);
    return this.putStartAndEndOn(V.sub(middle, half), V.add(middle, half));
  }

  /**
   * CE `set_points_by_ends(start, end, buff=0, path_arc=0)`: lay the line again
   * between two points or mobjects. A mobject counts from the point of its
   * outline that is furthest towards the other end, or from the middle of a
   * side that faces it squarely. `buff` is cut off at both ends, and `pathArc`
   * bends the line as in the constructor.
   */
  setPointsByEnds(start: number[] | Mobject, end: number[] | Mobject, { buff = 0, pathArc = 0 }: { buff?: number; pathArc?: number } = {}): this {
    const at = (x: number[] | Mobject, direction?: number[]): number[] =>
      Array.isArray(x) ? V.clone(x) : direction ? outermostPoint(x, direction) : x.getCenter();
    const direction = V.normalize(V.sub(at(end), at(start)));
    this.start = at(start, direction);
    this.end = at(end, V.scale(direction, -1));
    this.pathArc = pathArc;
    let ends = [this.start, this.end];
    if (pathArc) {
      this._bend(this.start, this.end, pathArc);
      this._accountForBuff(buff);
      ends = [V.clone(this.points[0]), V.clone(this.points[this.points.length - 1])];
    } else if (buff > 0 && V.distance(this.start, this.end) >= 2 * buff) {
      const cut = V.scale(direction, buff);
      ends = [V.add(this.start, cut), V.sub(this.end, cut)];
    }
    const { points, subpathStarts, _straightPath } = this;
    this.putStartAndEndOn(ends[0], ends[1]); // moves the tips of an arrow too
    if (pathArc) Object.assign(this, { points, subpathStarts, _straightPath });
    return this;
  }

  putStartAndEndOn(start: number[], end: number[]): this {
    this.setPointsAsCorners([start, end]);
    return this;
  }
}

/**
 * The point of `mobject` that is furthest in `direction`: on the curves
 * themselves, so it is on the outline of a circle too. CE takes the furthest
 * anchor, which its circles have eight of and the ones here four. When several
 * are equally far (the side of a square), the middle of them.
 */
function outermostPoint(mobject: Mobject, direction: number[]): number[] {
  if (V.length(direction) < 1e-12) return mobject.getCenter();
  const found: Array<[number, number[]]> = [];
  let best = -Infinity;
  const add = (p: number[]): void => {
    const far = V.dot(p, direction);
    if (far > best) best = far;
    found.push([far, p]);
  };
  for (const m of mobject.getFamily()) {
    if (m.getBoundingBox !== Mobject.prototype.getBoundingBox) {
      // Larger than its points, such as the dots of a DotCloud.
      const { min, max } = m.getBoundingBox();
      for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) add([x, y, z]);
    } else if (!(m instanceof VMobject)) {
      m.points.forEach(add);
    } else {
      for (const path of m.getSubpaths()) {
        if (path.length) add(path[0]);
        for (let i = 0; i + 3 < path.length; i += 3) {
          const [p0, p1, p2, p3] = path.slice(i, i + 4);
          add(p3);
          // A curve reaches beyond its two ends only when a handle does.
          const [a, b, c, d] = [p0, p1, p2, p3].map((p) => V.dot(p, direction));
          if (Math.max(b, c) <= Math.max(a, d)) continue;
          const from = b - a, slope = 2 * (c - 2 * b + a), bend = d - 3 * c + 3 * b - a;
          // Where bend t^2 + slope t + from is 0; also exact when bend is almost 0.
          const q = -(slope + (slope < 0 ? -1 : 1) * Math.sqrt(Math.max(0, slope * slope - 4 * bend * from))) / 2;
          for (const t of [q / bend, from / q]) {
            if (t > 0 && t < 1) add(V.lerp(V.lerp(V.lerp(p0, p1, t), V.lerp(p1, p2, t), t), V.lerp(V.lerp(p1, p2, t), V.lerp(p2, p3, t), t), t));
          }
        }
      }
    }
  }
  if (!found.length) return mobject.getCenter();
  const near = best - 1e-9 * (1 + Math.abs(best));
  const tied = found.filter(([far]) => far >= near).map(([, p]) => p);
  return [0, 1, 2].map((i) => {
    const values = tied.map((p) => p[i] ?? 0);
    return (values.reduce((x, y) => Math.min(x, y)) + values.reduce((x, y) => Math.max(x, y))) / 2;
  });
}

const MAX_LINE_DASHES = 100_000;

export interface DashedLineConfig extends LineConfig {
  /** How many dashes, at most 100,000. Default 15. */
  numDashes?: number;
  dashedRatio?: number;
  dashRatio?: number;
}

export class DashedLine extends Line {
  numDashes: number;
  dashedRatio: number;
  _dashed: boolean;

  constructor(start: number[] | LineConfig, end: number[], config: DashedLineConfig = {}) {
    super(start, end, config);
    this.numDashes = config.numDashes ?? 15;
    this.dashedRatio = config.dashedRatio ?? config.dashRatio ?? 0.5;
    this._dashed = true;
    this._dashify(this.numDashes, this.dashedRatio);
  }

  // Rebuild the path as `n` short straight dash subpaths so it actually renders
  // dashed. Each dash covers `ratio/n` of the line; the gaps make up the rest.
  _dashify(n: number, ratio: number): this {
    if (n > MAX_LINE_DASHES) throw new RangeError(`DashedLine: numDashes can be at most ${MAX_LINE_DASHES}, not ${n}.`);
    const start = this.start, end = this.end;
    this.points = [];
    this.subpathStarts = [];
    if (n <= 0) return this.setPointsAsCorners([start, end]);
    const period = 1 / n;
    const dash = ratio * period;
    for (let i = 0; i < n; i++) {
      const a0 = i * period;
      const a1 = Math.min(1, a0 + dash);
      const p0 = V.lerp(start, end, a0);
      const p1 = V.lerp(start, end, a1);
      this.subpathStarts.push(this.points.length);
      this.points.push([...p0], V.lerp(p0, p1, 1 / 3), V.lerp(p0, p1, 2 / 3), [...p1]);
    }
    return this;
  }

  // The last point of a dashed path is the end of the last dash, not the
  // line's end, so the ends cannot simply be read off the points as Line
  // does. `start`/`end` hold the ends `_dashify` last laid the dashes
  // between; transforms move the points but not those fields (#238). While
  // the points are still the ones `_dashify` produced, return the fields
  // unchanged. Once they have moved, work the ends out from the first and
  // last dash, which is exact for any affine transform (shift, rotate,
  // scale, stretch) and for interpolating between two dashed lines with the
  // same layout.
  getStart(): number[] {
    return this._dashEnds()?.[0] ?? this.start;
  }

  getEnd(): number[] {
    return this._dashEnds()?.[1] ?? this.end;
  }

  // CE's DashedLine keeps its dashes under put_start_and_end_on; relaying
  // them between the new ends does the same here. (Line's version would
  // replace the dashes with one solid segment.)
  putStartAndEndOn(start: number[], end: number[]): this {
    this.start = [...start];
    this.end = [...end];
    return this._dashify(this.numDashes, this.dashedRatio);
  }

  /** As on `Line`, with the dashes laid again. `pathArc` does not bend them, as in the constructor. */
  setPointsByEnds(start: number[] | Mobject, end: number[] | Mobject, { buff = 0 }: { buff?: number; pathArc?: number } = {}): this {
    return super.setPointsByEnds(start, end, { buff });
  }

  /** Current [start, end] derived from the points, or undefined when the
   *  points are exactly where `_dashify` put them (the fields are right). */
  private _dashEnds(): [number[], number[]] | undefined {
    const pts = this.points;
    if (pts.length === 0) return undefined;
    const first = pts[0], last = pts[pts.length - 1];
    const n = this.numDashes;
    // No dashes (n <= 0), or a point list that is no longer `n` dashes: the
    // path is its own ends, as for Line.
    if (!(n > 0) || pts.length !== 4 * n) return [first, last];
    // Where `_dashify` put the first and last points for the stored ends.
    const aLast = Math.min(1, (n - 1) / n + this.dashedRatio / n);
    const first0 = this.start, last0 = V.lerp(this.start, this.end, aLast);
    if (samePoint(first, first0) && samePoint(last, last0)) return undefined;
    // The last dash ends a fraction `aLast` of the way along the line.
    if (aLast > 1e-12) return [first, V.add(first, V.scale(V.sub(last, first), 1 / aLast))];
    // One zero-length dash at the start: only the start is recoverable from
    // the points, so carry the stored direction along (exact for a shift).
    return [first, V.add(first, V.sub(this.end, this.start))];
  }
}

function samePoint(a: number[], b: number[]): boolean {
  return a[0] === b[0] && a[1] === b[1] && (a[2] ?? 0) === (b[2] ?? 0);
}

/**
 * Turn `tip` (whose sharp point is `tipPoint` and whose back is centred on
 * `base`) to point along `direction` and put its point on `at`, keeping its
 * size. With a zero `direction` it is only moved. Returns false, and does
 * nothing, for a tip without a length: it has no direction to turn and would
 * stay invisible, so the caller builds a new one.
 */
export function placeTip(tip: VMobject, tipPoint: number[], base: number[], at: number[], direction: number[]): boolean {
  const from = V.sub(tipPoint, base);
  if (V.length(from) < 1e-9) return false;
  if (V.length(direction) > 1e-9) {
    const a = V.normalize(from), b = V.normalize(direction);
    const cross = V.cross(a, b);
    const sin = V.length(cross), cos = V.dot(a, b);
    if (sin > 1e-12) {
      tip.rotate(Math.atan2(sin, cos), { axis: V.scale(cross, 1 / sin), aboutPoint: tipPoint });
    } else if (cos < 0) {
      // Reversed: turn in the plane of the screen, or about any perpendicular
      // axis for an arrow along z.
      const axis = Math.abs(a[2]) < 1 - 1e-9 ? V.OUT : V.UP;
      const across = V.sub(axis, V.scale(a, V.dot(axis, a)));
      tip.rotate(Math.PI, { axis: V.normalize(across), aboutPoint: tipPoint });
    }
  }
  tip.shift(V.sub(at, tipPoint));
  return true;
}

export interface ArrowConfig extends LineConfig {
  tipLength?: number;
  buff?: number;
  tipShape?: any;
  maxTipLengthToLengthRatio?: number;
  maxStrokeWidthToLengthRatio?: number;
}

export class Arrow extends Line {
  tipLength: number;
  buff: number;
  tipShape: any;
  maxTipLengthToLengthRatio: number;
  maxStrokeWidthToLengthRatio: number;
  _hasTip: boolean;
  tip!: VMobject; // built in _addTip() during construction
  _origStart: number[];
  _origEnd: number[];

  constructor(start: number[] | LineConfig = V.LEFT, end: number[] = V.RIGHT, config: ArrowConfig = {}) {
    // Arrow applies its own buff (default MED_SMALL_BUFF) below; keep Line from trimming too.
    super(
      start && typeof start === "object" && !Array.isArray(start) ? { ...start, buff: 0 } : start,
      end,
      { ...config, buff: 0 },
    );
    // manim DEFAULT_ARROW_TIP_LENGTH (constants.py); the drawn tip is clamped by
    // max_tip_length_to_length_ratio in buildTip (get_default_tip_length).
    this.tipLength = config.tipLength ?? 0.35;
    // manim MED_SMALL_BUFF default; shortens the visible shaft at both ends.
    this.buff = config.buff ?? 0.25;
    this.tipShape = config.tipShape ?? ArrowTriangleFilledTip;
    this.maxTipLengthToLengthRatio = config.maxTipLengthToLengthRatio ?? 0.25;
    this.maxStrokeWidthToLengthRatio = config.maxStrokeWidthToLengthRatio ?? 5;
    this._hasTip = true;
    this._origStart = V.clone(this.getStart());
    this._origEnd = V.clone(this.getEnd());
    this._applyBuff();
    this._scaleForShortArrows();
    this.buildTip();
  }

  // Trim the shaft by `buff` at each end so the tip does not overshoot.
  private _applyBuff(): void {
    if (this.buff <= 0) return;
    const s = this._origStart;
    const e = this._origEnd;
    const total = V.distance(s, e);
    if (total <= 2 * this.buff) return;
    const dir = V.normalize(V.sub(e, s));
    const ns = V.add(s, V.scale(dir, this.buff));
    const ne = V.sub(e, V.scale(dir, this.buff));
    this.setPointsAsCorners([ns, ne]);
  }

  // Shrink tip length / stroke width for very short arrows (manim behavior).
  private _scaleForShortArrows(): void {
    // manim: get_length() of the (buff-trimmed) shaft, before the tip is added.
    const length = V.distance(this.getStart(), this.getEnd());
    if (length <= 0) return;
    const maxStroke = length * this.maxStrokeWidthToLengthRatio;
    if (this.strokeWidth > maxStroke) this.strokeWidth = maxStroke;
  }

  /**
   * CE `put_start_and_end_on` on an arrow: the shaft runs exactly from `start`
   * to `end`, and the tip moves with it, its point on `end`. The tip keeps its
   * size and `buff` is not applied again (it only shapes a new arrow).
   */
  putStartAndEndOn(start: number[], end: number[]): this {
    super.putStartAndEndOn(start, end);
    const tip = this.tip as unknown as ArrowTip | undefined;
    // A tip the caller removed stays removed.
    if (!tip || !this.submobjects.includes(this.tip)) return this;
    if (!placeTip(this.tip, tip.getTipPoint(), tip.getBase(), end, V.sub(end, start))) this.buildTip();
    return this;
  }

  /** Build the tip for the current shaft. Replaces the tip the arrow has, if any. */
  buildTip(): this {
    if (this.tip) this.remove(this.tip);
    const TipClass = this.tipShape ?? ArrowTriangleFilledTip;
    // manim get_default_tip_length: min(tip_length, max_ratio * length).
    const tipLength = Math.min(this.tipLength, this.maxTipLengthToLengthRatio * V.distance(this.getStart(), this.getEnd()));
    const tip: ArrowTip = new TipClass({ tipLength }) as ArrowTip;
    tip.setColor(this.strokeColor);
    tip.fillOpacity = 1;
    const s = this.getStart();
    const e = this.getEnd();
    const dir = V.normalize(V.sub(e, s));
    const angle = V.angleOf(dir);
    tip.rotate(angle - tip.getTipAngle(), { aboutPoint: tip.getTipPoint() });
    tip.shift(V.sub(e, tip.getTipPoint()));
    this.tip = tip as unknown as VMobject;
    this.add(this.tip);
    return this;
  }
}

export class Polygon extends VMobject {
  vertices: number[][];

  constructor(vertices: number[][] = [], config: VMobjectConfig = {}) {
    super(config);
    this.vertices = vertices;
    this.fillOpacity = config.fillOpacity ?? 0;
    const closed = [...vertices, vertices[0]];
    this.setPointsAsCorners(closed);
  }

  getVertices() { return this.vertices; }
}

/**
 * An open path of straight segments through `vertices` (ManimGL `Polyline`).
 * Like `Polygon` it is not filled unless `fillOpacity` is given.
 */
export class Polyline extends VMobject {
  constructor(vertices: number[][] = [], config: VMobjectConfig = {}) {
    super(config);
    this.setPointsAsCorners(vertices);
  }
}

export interface RegularPolygonConfig extends VMobjectConfig {
  radius?: number;
  startAngle?: number;
}

export class RegularPolygon extends Polygon {
  constructor(n = 6, config: RegularPolygonConfig = {}) {
    const radius = config.radius ?? 1;
    const start = config.startAngle ?? (n % 2 === 0 ? Math.PI / n : Math.PI / 2);
    const verts: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = start + (2 * Math.PI * i) / n;
      verts.push([radius * Math.cos(a), radius * Math.sin(a), 0]);
    }
    super(verts, config);
  }
}

export class Triangle extends RegularPolygon {
  constructor(config: RegularPolygonConfig = {}) {
    super(3, config);
  }
}

export interface RectangleConfig extends VMobjectConfig {
  width?: number;
  height?: number;
}

export class Rectangle extends Polygon {
  width: number;
  height: number;

  constructor(config: RectangleConfig = {}) {
    const w = config.width ?? 4;
    const h = config.height ?? 2;
    const verts = [
      [w / 2, h / 2, 0],
      [-w / 2, h / 2, 0],
      [-w / 2, -h / 2, 0],
      [w / 2, -h / 2, 0],
    ];
    super(verts, config);
    this.width = w;
    this.height = h;
    // Parity with Circle/Text: `point` places the shape's center.
    if (config.point) this.moveTo(config.point);
  }
}

export interface SquareConfig extends RectangleConfig {
  sideLength?: number;
  side?: number;
}

export class Square extends Rectangle {
  sideLength: number;

  constructor(config: SquareConfig = {}) {
    const side = config.sideLength ?? config.side ?? 2;
    super({ ...config, width: side, height: side });
    this.sideLength = side;
  }
}

/** Configuration for {@link VectorizedPoint}. */
export interface VectorizedPointConfig extends VMobjectConfig {
  /** Where the point is. Default the origin. */
  location?: number[];
  /** What `getWidth()` reports (CE `artificial_width`). Default 0.01. */
  artificialWidth?: number;
  /** What `getHeight()` reports (CE `artificial_height`). Default 0.01. */
  artificialHeight?: number;
}

/**
 * Manim CE's `VectorizedPoint`: a VMobject that is one location and draws
 * nothing (no fill, no stroke). Use it as an anchor to place, group or track
 * things by, or as the start or end of a `Transform`.
 *
 * ```ts
 * const p = new VectorizedPoint([1, 2, 0]);   // or { location: [1, 2, 0] }
 * p.getLocation();                            // [1, 2, 0]
 * p.setLocation([0, 0, 0]);
 * ```
 *
 * It holds a single point, as in CE, so `getCenter()` is the location and the
 * bounding box has no size; `getWidth()` and `getHeight()` report the
 * artificial sizes instead.
 */
export class VectorizedPoint extends VMobject {
  artificialWidth: number;
  artificialHeight: number;

  constructor(location?: number[] | VectorizedPointConfig, config: VectorizedPointConfig = {}) {
    const cfg: VectorizedPointConfig = Array.isArray(location) ? { ...config, location } : { ...(location ?? {}), ...config };
    super({ fillOpacity: 0, strokeWidth: 0, ...cfg, color: cfg.color ?? "#000000" });
    this.artificialWidth = cfg.artificialWidth ?? 0.01;
    this.artificialHeight = cfg.artificialHeight ?? 0.01;
    this.setLocation(cfg.location ?? V.ORIGIN);
  }

  getWidth(): number {
    return this.artificialWidth;
  }

  getHeight(): number {
    return this.artificialHeight;
  }

  /** The point's position (CE `get_location`). */
  getLocation(): number[] {
    const p = this.points[0];
    return [p[0], p[1], p[2] ?? 0];
  }

  /** Move the point to `location` (CE `set_location`). */
  setLocation(location: number[]): this {
    this.points = [[location[0] ?? 0, location[1] ?? 0, location[2] ?? 0]];
    this.subpathStarts = [0];
    return this;
  }
}
