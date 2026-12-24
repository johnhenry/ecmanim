// Explainer icons made of parts that can be reached and animated one by one:
// DieFace, Clock, Speedometer, VideoIcon, Lightbulb, Laptop, Dartboard and
// Piano (#165). Names, parts and default sizes follow ManimGL's
// `svg/drawings.py`; the outlines are original, and no SVG file is read. Only
// Speedometer uses a font, for its numbers.

import { VGroup, VMobject } from "./VMobject.ts";
import type { VMobjectConfig } from "./VMobject.ts";
import { Arc, Circle, Dot, Line, Polygon, Rectangle } from "./geometry.ts";
import { AnnularSector } from "./arcs.ts";
import { RoundedRectangle } from "./polygram.ts";
import { Integer } from "./value_tracker.ts";
import { arcBezierPoints } from "../core/math/bezier.ts";
import * as V from "../core/math/vector.ts";
import { BLACK, BLUE_A, GREEN_E, GREY, RED_E, WHITE, YELLOW } from "../core/color.ts";
import { GREY_B, GREY_E } from "../core/colors_data.ts";
import type { ColorLike } from "../core/types.ts";

const whole = (v: number, least: number, what: string): number => {
  if (!Number.isInteger(v) || v < least) throw new RangeError(`${what} must be a whole number of at least ${least} (got ${v})`);
  return v;
};

// ---- DieFace ---------------------------------------------------------------

export interface DieFaceConfig {
  /** Side of the square (default 1). */
  sideLength?: number;
  /** Corner radius (default 0.15). */
  cornerRadius?: number;
  strokeColor?: ColorLike;
  /** Default 2. */
  strokeWidth?: number;
  /** Colour of the face (default `GREY_E`). */
  fillColor?: ColorLike;
  /** Radius of a pip (default 0.08). */
  dotRadius?: number;
  /** Colour of the pips (default `WHITE`). */
  dotColor?: ColorLike;
  /** How far the pips are from the middle, as a fraction of the way to the edge (default 0.5). */
  dotCoalesceFactor?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

const PIPS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0, 0]],
  [[-1, 1], [1, -1]],
  [[-1, 1], [0, 0], [1, -1]],
  [[-1, 1], [1, 1], [-1, -1], [1, -1]],
  [[-1, 1], [1, 1], [0, 0], [-1, -1], [1, -1]],
  [[-1, 1], [1, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]],
];

/** One side of a die, 1 to 6 (ManimGL `DieFace`): a rounded square and its pips. */
export class DieFace extends VGroup {
  /** The number shown. */
  readonly value: number;
  /** The rounded square. */
  face: RoundedRectangle;
  /** The pips, in reading order. */
  dots: VGroup;

  constructor(value: number, config: DieFaceConfig = {}) {
    super();
    if (!Number.isInteger(value) || value < 1 || value > 6) throw new RangeError(`DieFace: value must be a whole number from 1 to 6 (got ${value})`);
    this.value = value;
    const side = config.sideLength ?? 1;
    this.face = new RoundedRectangle({
      width: side, height: side, cornerRadius: [config.cornerRadius ?? 0.15],
      strokeColor: config.strokeColor ?? WHITE, strokeWidth: config.strokeWidth ?? 2,
      fillColor: config.fillColor ?? GREY_E, fillOpacity: 1,
    });
    const reach = (side / 2) * (config.dotCoalesceFactor ?? 0.5);
    this.dots = new VGroup(...PIPS[value - 1].map(([x, y]) =>
      new Dot({ radius: config.dotRadius ?? 0.08, color: config.dotColor ?? WHITE, point: [x * reach, y * reach, 0] })));
    this.add(this.face, this.dots);
    if (config.point) this.shift(config.point);
  }
}

// ---- Clock -----------------------------------------------------------------

export interface ClockConfig {
  /** Default `WHITE`. */
  strokeColor?: ColorLike;
  /** Default 3. */
  strokeWidth?: number;
  /** Length of the hour hand; the face has radius 1 (default 0.3). */
  hourHandHeight?: number;
  /** Length of the minute hand (default 0.6). */
  minuteHandHeight?: number;
  /** Length of a tick; the four at 12, 3, 6 and 9 are twice as long (default 0.1). */
  tickLength?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/** A clock face with twelve ticks and two hands, both at 12 (ManimGL `Clock`), radius 1. `ClockPassesTime` turns the hands. */
export class Clock extends VGroup {
  face: Circle;
  hourHand: Line;
  minuteHand: Line;
  /** Twelve lines, clockwise from 12. */
  ticks: VGroup;

  constructor(config: ClockConfig = {}) {
    super();
    const style = { strokeColor: config.strokeColor ?? WHITE, strokeWidth: config.strokeWidth ?? 3 };
    const tick = config.tickLength ?? 0.1;
    this.face = new Circle({ ...style, radius: 1 });
    this.ticks = new VGroup(...Array.from({ length: 12 }, (_, i) => {
      const a = (i * V.TAU) / 12, x = Math.sin(a), y = Math.cos(a), k = 1 - tick * (i % 3 === 0 ? 2 : 1);
      return new Line({ start: [x, y, 0], end: [k * x, k * y, 0], ...style });
    }));
    this.hourHand = new Line({ start: V.ORIGIN, end: [0, config.hourHandHeight ?? 0.3, 0], ...style });
    this.minuteHand = new Line({ start: V.ORIGIN, end: [0, config.minuteHandHeight ?? 0.6, 0], ...style });
    this.add(this.face, this.hourHand, this.minuteHand, this.ticks);
    if (config.point) this.shift(config.point);
  }
}

// ---- Speedometer -----------------------------------------------------------

export interface SpeedometerConfig {
  /** Angle the dial covers, in radians (default 240 degrees), open at the bottom. */
  arcAngle?: number;
  /** Number of ticks, at least 2 (default 8). They are labelled 0, 10, 20 and so on. */
  numTicks?: number;
  /** Length of a tick, and height of a label; the dial has radius 1 (default 0.2). */
  tickLength?: number;
  /** Default 0.1. */
  needleWidth?: number;
  /** Length of the needle (default 0.8). */
  needleHeight?: number;
  /** Default `YELLOW`. */
  needleColor?: ColorLike;
  /** Colour of the dial and its numbers (default `WHITE`). */
  color?: ColorLike;
  /** Width of the dial's lines (default 4). */
  strokeWidth?: number;
  /** Where the middle of the dial goes, the point the needle turns about (default: the origin). */
  point?: number[];
}

/** A dial with numbered ticks and a needle, which starts at 0 (ManimGL `Speedometer`), radius 1. */
export class Speedometer extends VGroup {
  readonly arcAngle: number;
  readonly numTicks: number;
  arc: Arc;
  ticks: VGroup;
  labels: VGroup;
  needle: Polygon;

  constructor(config: SpeedometerConfig = {}) {
    super();
    const arcAngle = this.arcAngle = config.arcAngle ?? (4 * Math.PI) / 3;
    if (!(arcAngle > 0 && arcAngle <= V.TAU)) throw new RangeError(`Speedometer: arcAngle must be greater than 0 and at most a full turn (got ${arcAngle})`);
    const n = this.numTicks = whole(config.numTicks ?? 8, 2, "Speedometer: numTicks");
    const tick = config.tickLength ?? 0.2;
    const color = config.color ?? WHITE;
    const style = { color, strokeWidth: config.strokeWidth ?? 4 };
    const start = Math.PI / 2 + arcAngle / 2;
    this.arc = new Arc({ ...style, startAngle: start, angle: -arcAngle });
    const at = (i: number, r: number): number[] => {
      const a = start - (arcAngle * i) / (n - 1);
      return [r * Math.cos(a), r * Math.sin(a), 0];
    };
    this.ticks = new VGroup(...Array.from({ length: n }, (_, i) => new Line({ ...style, start: at(i, 1 - tick), end: at(i, 1) })));
    this.labels = new VGroup(...Array.from({ length: n }, (_, i) => {
      const label = new Integer(10 * i, { color });
      label.setHeight(tick);
      return label.moveTo(at(i, 1 + tick));
    }));
    const w = (config.needleWidth ?? 0.1) / 2;
    this.needle = new Polygon([[-w, 0, 0], [0, config.needleHeight ?? 0.8, 0], [w, 0, 0]], {
      color: config.needleColor ?? YELLOW, fillOpacity: 1, strokeWidth: 0,
    });
    this.needle.rotate(start - Math.PI / 2, { aboutPoint: V.ORIGIN });
    this.add(this.arc, this.ticks, this.labels, this.needle);
    if (config.point) this.shift(config.point);
  }

  /** The middle of the dial, which the needle turns about. `getCenter()` is the middle of the bounding box, a little higher. */
  getDialCenter(): number[] {
    // The middle of the needle's base, so it follows every shift, scale and rotation.
    return V.midpoint(this.needle.points[0], this.needle.points[6]);
  }

  getNeedleTip(): number[] {
    return V.clone(this.needle.points[3]);
  }

  /** Direction of the needle in radians, counter-clockwise from the right. */
  getNeedleAngle(): number {
    const d = V.sub(this.getNeedleTip(), this.getDialCenter());
    return Math.atan2(d[1], d[0]);
  }

  /** Turn the needle by `angle` radians, counter-clockwise (so a negative angle is faster). */
  rotateNeedle(angle: number): this {
    this.needle.rotate(angle, { aboutPoint: this.getDialCenter() });
    return this;
  }

  /** Point the needle at `velocity` on the dial's numbers: 0 is the first tick, 10 the second. Past the last tick it turns on. */
  moveNeedleToVelocity(velocity: number): this {
    const center = this.getDialCenter();
    // Measured from the dial itself, so it is right after the speedometer was rotated or flipped.
    const from = V.sub(this.arc.points[0], center);
    const axis = V.normalize(V.cross(from, V.sub(this.arc.points[1], center)));
    const target = V.rotateVector(from, (this.arcAngle * velocity) / (10 * (this.numTicks - 1)), axis);
    const now = V.sub(this.getNeedleTip(), center);
    this.needle.rotate(Math.atan2(V.dot(V.cross(now, target), axis), V.dot(now, target)), { axis, aboutPoint: center });
    return this;
  }
}

// ---- VideoIcon -------------------------------------------------------------

export interface VideoIconConfig extends VMobjectConfig {
  /** Default 1.2; the height follows. */
  width?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/** A video: a rounded screen with a play triangle cut out of it (ManimGL `VideoIcon`). One path, `BLUE_A` by default. */
export class VideoIcon extends VMobject {
  constructor(config: VideoIconConfig = {}) {
    super({ color: BLUE_A, fillOpacity: 1, strokeWidth: 0, ...config });
    const screen = new RoundedRectangle({ width: 1.2, height: 0.8, cornerRadius: [0.12] });
    this.appendBezierPoints(screen.points);
    // Clockwise, against the screen's counter-clockwise outline, so it is a hole under either fill rule.
    this.startNewPath([-0.13, 0.2, 0]);
    this.addLineTo([0.22, 0, 0]);
    this.addLineTo([-0.13, -0.2, 0]);
    this.close();
    this.setWidth(config.width ?? 1.2);
    this.moveTo(config.point ?? V.ORIGIN);
  }
}

// ---- Lightbulb -------------------------------------------------------------

export interface LightbulbConfig extends VMobjectConfig {
  /** Default 1. */
  height?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/** A light bulb in outline (ManimGL `Lightbulb`), yellow. Glass, two rings of the screw and its tip: four closed subpaths of one mobject. */
export class Lightbulb extends VMobject {
  constructor(config: LightbulbConfig = {}) {
    super({ color: YELLOW, strokeWidth: 3, fillOpacity: 0, ...config });
    // The glass: most of a circle, narrowing into a neck on both sides.
    const r = 0.34, y = 0.16, open = 0.62; // `open`: half the angle left out at the bottom
    const glass = arcBezierPoints(r, -Math.PI / 2 + open, V.TAU - 2 * open, [0, y, 0]);
    const [right, left] = [glass[0], glass[glass.length - 1]];
    const neck = 0.14, neckY = -0.26;
    this.startNewPath([neck, neckY, 0]);
    this.addCubicBezier([neck, neckY + 0.08, 0], [right[0] - 0.06, right[1] - 0.05, 0], right);
    this.points.push(...glass.slice(1));
    this.addCubicBezier([left[0] + 0.06, left[1] - 0.05, 0], [-neck, neckY + 0.08, 0], [-neck, neckY, 0]);
    this.close();
    for (const top of [-0.29, -0.365]) {
      const ring = new RoundedRectangle({ width: 0.3, height: 0.055, cornerRadius: [0.027] }).shift([0, top - 0.0275, 0]);
      this.appendBezierPoints(ring.points);
    }
    this.startNewPath([0.09, -0.44, 0]);
    this.addCubicBezier([0.07, -0.52, 0], [-0.07, -0.52, 0], [-0.09, -0.44, 0]);
    this.close();
    this.setHeight(config.height ?? 1);
    this.moveTo(config.point ?? V.ORIGIN);
  }
}

// ---- Laptop ----------------------------------------------------------------

export interface LaptopConfig {
  /** Width of the base (default 3). */
  width?: number;
  /** Colour of the lid and of the deck around the keys (default `GREY_B`). */
  bodyColor?: ColorLike;
  /** Colour of the front edge and the trackpad (default `GREY`). */
  shadedBodyColor?: ColorLike;
  /** Colour of the keys (default `BLACK`). */
  keyColor?: ColorLike;
  /** Colour of the screen (default `BLACK`). */
  screenColor?: ColorLike;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/**
 * An open laptop seen from the front and a little above (ManimGL `Laptop`).
 * Drawn flat, where ManimGL builds it from 3D boxes. Put something on the
 * display by sizing it to `screen`.
 */
export class Laptop extends VGroup {
  /** The base: `deck`, front edge, `keyboard` and trackpad. */
  body: VGroup;
  deck: Polygon;
  /** Four rows of keys, 12 and 11 to a row. */
  keyboard: VGroup;
  /** The lid. */
  screenPlate: RoundedRectangle;
  /** The display, on the lid. */
  screen: Rectangle;
  /** The hinge. */
  axis: Line;

  constructor(config: LaptopConfig = {}) {
    super();
    const flat = (color: ColorLike): VMobjectConfig => ({ color, fillOpacity: 1, strokeWidth: 0 });
    const plate = flat(config.bodyColor ?? GREY_B), shade = flat(config.shadedBodyColor ?? GREY);
    // Drawn 3 wide. The deck is a trapezoid; (u, v) runs across it and from the hinge to the front edge.
    const back = 1.2, front = 1.5, depth = 0.6;
    const on = (u: number, v: number): number[] => [(2 * u - 1) * (back + (front - back) * v), -depth * v, 0];
    const quad = (u0: number, u1: number, v0: number, v1: number, style: VMobjectConfig) =>
      new Polygon([on(u1, v0), on(u0, v0), on(u0, v1), on(u1, v1)], style);
    this.deck = quad(0, 1, 0, 1, plate);
    const edge = new RoundedRectangle({ ...shade, width: 2 * front, height: 0.09, cornerRadius: [0, 0.045, 0.045, 0] })
      .shift([0, -depth - 0.045, 0]);
    const keys = flat(config.keyColor ?? BLACK);
    this.keyboard = new VGroup(...Array.from({ length: 4 }, (_, row) => {
      const n = 12 - (row % 2), v = 0.1 + row * 0.14;
      return new VGroup(...Array.from({ length: n }, (_, k) => {
        const u = 0.07 + (0.86 * k) / n;
        return quad(u, u + 0.86 / n - 0.012, v, v + 0.11, keys);
      }));
    }));
    const trackpad = quad(0.37, 0.63, 0.7, 0.93, shade);
    this.body = new VGroup(this.deck, edge, this.keyboard, trackpad);

    const lidWidth = 2 * back, lidHeight = 1.55, bezel = 0.09;
    this.screenPlate = new RoundedRectangle({ ...plate, width: lidWidth, height: lidHeight, cornerRadius: [0.08, 0, 0, 0.08] })
      .shift([0, lidHeight / 2, 0]);
    this.screen = new Rectangle({
      ...flat(config.screenColor ?? BLACK), width: lidWidth - 2 * bezel, height: lidHeight - 2.4 * bezel,
    }).shift([0, lidHeight / 2 + 0.2 * bezel, 0]);
    this.axis = new Line({ start: [-back, 0, 0], end: [back, 0, 0], color: BLACK, strokeWidth: 2 });
    this.add(this.body, this.screenPlate, this.screen, this.axis);
    this.setWidth(config.width ?? 3);
    this.moveTo(config.point ?? V.ORIGIN);
  }
}

// ---- Dartboard -------------------------------------------------------------

export interface DartboardConfig {
  /** Default 3. */
  radius?: number;
  /** Number of sectors, an even number so the colours alternate all the way round (default 20). */
  nSectors?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/** A dartboard without numbers (ManimGL `Dartboard`). */
export class Dartboard extends VGroup {
  readonly radius: number;
  readonly nSectors: number;
  /** Three rings of sectors, each counter-clockwise from the right: the whole board, the triple ring and the double ring. */
  segments: VGroup;
  /** The outer bull, green. */
  outerBullseye: Circle;
  /** The bullseye, red. */
  bullseye: Circle;

  constructor(config: DartboardConfig = {}) {
    super();
    const radius = this.radius = config.radius ?? 3;
    if (!(radius > 0 && Number.isFinite(radius))) throw new RangeError(`Dartboard: radius must be greater than 0 (got ${radius})`);
    const n = this.nSectors = whole(config.nSectors ?? 20, 2, "Dartboard: nSectors");
    if (n % 2) throw new RangeError(`Dartboard: nSectors must be even (got ${n})`);
    const angle = V.TAU / n;
    const rings: Array<[string, string, number, number]> = [[GREY_B, GREY_E, 0, 1], [GREEN_E, RED_E, 0.5, 0.55], [GREEN_E, RED_E, 0.95, 1]];
    this.segments = new VGroup(...rings.map(([even, odd, inner, outer]) =>
      new VGroup(...Array.from({ length: n }, (_, i) => new AnnularSector({
        innerRadius: inner * radius, outerRadius: outer * radius, startAngle: (i - 0.5) * angle, angle, color: i % 2 ? odd : even,
      })))));
    const bull = (r: number, color: string) => new Circle({ radius: r * radius, color, fillOpacity: 1, strokeWidth: 0 });
    this.outerBullseye = bull(0.07, GREEN_E);
    this.bullseye = bull(0.035, RED_E);
    this.add(this.segments, this.outerBullseye, this.bullseye);
    if (config.point) this.shift(config.point);
  }
}

// ---- Piano -----------------------------------------------------------------

export interface PianoConfig {
  /** Number of white keys (default 52, a full piano: 88 keys from A to C). */
  nWhiteKeys?: number;
  /**
   * Which white keys have a black key to their right, counting from 0 at the first key and starting again every
   * `whiteKeysPerOctave` (default `[0, 2, 3, 5, 6]`, a keyboard whose first key is A; `[0, 1, 3, 4, 5]` starts at C).
   */
  blackPattern?: ReadonlyArray<number>;
  /** Default 7. */
  whiteKeysPerOctave?: number;
  /** Width and height of a white key before the piano is sized to `totalWidth` (default `[0.15, 1]`). */
  whiteKeyDims?: [number, number];
  /** Width and height of a black key (default `[0.1, 0.66]`). */
  blackKeyDims?: [number, number];
  /** Space between keys (default 0.02). */
  keyBuff?: number;
  /** Default `WHITE`. */
  whiteKeyColor?: ColorLike;
  /** Default `GREY_E`. */
  blackKeyColor?: ColorLike;
  /** Width of the whole keyboard (default 13); the height follows. */
  totalWidth?: number;
  /** Where the center goes (default: the origin). */
  point?: number[];
}

/**
 * A piano keyboard (ManimGL `Piano`). Its submobjects are the keys from left
 * to right, black and white together, so `piano.submobjects[39]` is middle C
 * on the default 88 keys. The white keys are cut out around the black ones.
 */
export class Piano extends VGroup {
  /** The white keys, left to right. */
  whiteKeys: Polygon[] = [];
  /** The black keys, left to right. */
  blackKeys: Rectangle[] = [];

  constructor(config: PianoConfig = {}) {
    super();
    const n = whole(config.nWhiteKeys ?? 52, 1, "Piano: nWhiteKeys");
    const octave = whole(config.whiteKeysPerOctave ?? 7, 1, "Piano: whiteKeysPerOctave");
    const pattern = config.blackPattern ?? [0, 2, 3, 5, 6];
    const [ww, wh] = config.whiteKeyDims ?? [0.15, 1];
    const [bw, bh] = config.blackKeyDims ?? [0.1, 0.66];
    const buff = config.keyBuff ?? 0.02;
    // How far a black key and the space around it reach into the white key on either side, and down from the top.
    const notch = bw / 2, cut = bh + buff;
    if (!(ww > 0 && wh > 0 && bw > 0 && bh > 0 && buff >= 0) || 2 * notch >= ww || cut >= wh) {
      throw new RangeError("Piano: keys need sizes greater than 0, and a black key must be narrower and shorter than a white one");
    }
    const hasBlack = (i: number): boolean => i >= 0 && i < n - 1 && pattern.includes(i % octave);
    for (let i = 0; i < n; i++) {
      const x0 = i * (ww + buff), x1 = x0 + ww;
      const l = hasBlack(i - 1) ? x0 + notch : x0, r = hasBlack(i) ? x1 - notch : x1;
      const corners = [[r, wh], [l, wh]];
      if (l !== x0) corners.push([l, wh - cut], [x0, wh - cut]);
      corners.push([x0, 0], [x1, 0]);
      if (r !== x1) corners.push([x1, wh - cut], [r, wh - cut]);
      const white = new Polygon(corners.map(([x, y]) => [x, y, 0]), { color: config.whiteKeyColor ?? WHITE, fillOpacity: 1, strokeWidth: 0 });
      this.whiteKeys.push(white);
      this.add(white);
      if (!hasBlack(i)) continue;
      const black = new Rectangle({ width: bw, height: bh, color: config.blackKeyColor ?? GREY_E, fillOpacity: 1, strokeWidth: 0 })
        .shift([x1 + buff / 2, wh - bh / 2, 0]);
      this.blackKeys.push(black);
      this.add(black);
    }
    this.setWidth(config.totalWidth ?? 13);
    this.moveTo(config.point ?? V.ORIGIN);
  }
}
