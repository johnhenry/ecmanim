// What the partial-movie cache key reads from mobjects and animations.
//
// The text must be the same in every process that runs the same construct(): a
// parallel render finds its partials by key. So nothing here may read a mobject
// id, a clock, or the state of a class it does not know.

import { strokeFingerprint, colorText } from "./stroke_fingerprint.ts";

/** FNV-1a 32-bit hash, returned as an 8-char hex string. Deterministic + fast.
 *  Exported so callers outside Scene (e.g. node.ts's render-config cache-key
 *  fingerprint) can reuse the same algorithm instead of duplicating it. */
export function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const round = (v: any, fallback = 0): number => Math.round(Number(v ?? fallback) * 1e4) / 1e4 + 0;

/** Every coordinate of a point list, to 1e-4 units, without building its text. */
export function pointsFingerprint(points: ArrayLike<ArrayLike<number>>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    for (let j = 0; j < 3; j++) {
      const q = Math.round((p[j] ?? 0) * 1e4);
      h = Math.imul(h ^ (q | 0), 0x01000193);
      h ^= h >>> 15;
      // The bits above 32, for coordinates beyond 2^31 / 1e4 units.
      if (q > 0x7fffffff || q < -0x80000000) h = Math.imul(h ^ (Math.floor(q / 0x100000000) | 0), 0x01000193);
    }
  }
  return `${points.length}#${(h >>> 0).toString(16)}`;
}

function bytesFingerprint(bytes: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return `${bytes.length}#${(h >>> 0).toString(16)}`;
}

/** A function of [0, 1] as cache-key text: its values, as two closures of one
 *  factory (`(k) => (t) => t ** k`) have the same source. The second half of
 *  the samples is off the 1/32 grid, on which `steps(32)` and `steps(64)` agree. */
export function functionFingerprint(fn: (t: number) => number): string {
  const values: string[] = [];
  for (let i = 0; i <= 32; i++) values.push(Number(fn(i / 32)).toFixed(6));
  for (let i = 0; i < 32; i++) values.push(Number(fn((i + 0.618) / 32)).toFixed(6));
  return values.join(",");
}

const isMobject = (v: any): boolean => Array.isArray(v?.points) && Array.isArray(v?.submobjects);
const isAnimation = (v: any): boolean => typeof v?.interpolate === "function" && typeof v?.rateFunc === "function";

// The encoded file or URL a bitmap was loaded from; hashed once per bitmap.
const imageSources = new WeakMap<object, string>();
function imageFingerprint(image: any): string {
  if (!image || typeof image !== "object") return "";
  const size = `${image.width ?? ""}x${image.height ?? ""}`;
  if (ArrayBuffer.isView(image.data)) return `${size}:${bytesFingerprint(image.data as any)}`;
  // A canvas of @napi-rs/canvas, whose pixels can change between two holds.
  if (typeof image.data === "function") return `${size}:${bytesFingerprint(image.data())}`;
  let source = imageSources.get(image);
  if (source === undefined) {
    const src = image.src;
    source = typeof src === "string" ? fnv1a(src) : ArrayBuffer.isView(src) ? bytesFingerprint(src as any) : "";
    if (source) imageSources.set(image, source);
  }
  return `${size}:${source}`;
}

/** Paint that only some mobjects have, "" for one that has none of it. */
function extraPaint(m: any, print: Fingerprinter): string {
  const parts: string[] = [];
  if (m.zIndex) parts.push(`z${m.zIndex}`);
  if (m.fillRule) parts.push(`rule:${m.fillRule}`);
  if (m.gradientColors?.length) parts.push(`gradient:${m.gradientColors.map(colorText).join(",")}`);
  if (m.sheenFactor) parts.push(`sheen:${round(m.sheenFactor)}`);
  if ((m.sheenFactor || m.gradientColors?.length) && m.sheenDirection) parts.push(`dir:${print.value(m.sheenDirection)}`);
  if (m.effects?.length) parts.push(`effects:${print.value(m.effects)}`);
  if (m.compositeOperation) parts.push(`blend:${m.compositeOperation}`);
  if (m._fixedInFrame) parts.push("fixed");
  if (m._fixedOrientation) parts.push("upright");
  if (m._isText) parts.push(`text:${JSON.stringify([m.text, m.font, m.fontSize, m.weight, m.slant, m.align, m.revealFraction])}`);
  if (m._isImage) parts.push(`image:${imageFingerprint(m.image)}:${!!m.pixelated}`);
  // Where every particle is follows from these.
  if (m._isParticles) parts.push(`particles:${print.value([m._cfg, m._bursts, m.time, m.material])}`);
  return parts.join("|");
}

/** How `m` (and only `m`, not its children) is drawn. */
function ownFingerprint(m: any, print: Fingerprinter): string {
  const points = Array.isArray(m?.points) ? m.points : [];
  const fill = colorText(m?.fillColor);
  // Contours: the same points cut into other subpaths are another shape.
  const subpaths = m?.subpathStarts?.length > 1 ? m.subpathStarts.join(",") : "";
  const parts = [
    pointsFingerprint(points), subpaths, fill, round(m?.fillOpacity, -1), round(m?.opacity, 1), round(m?.strokeEnd, 1),
    points.length ? strokeFingerprint(m, fill) : "", extraPaint(m ?? {}, print),
  ];
  // State the fields above cannot show (a DotCloud's radii and per-dot
  // colours). Mobjects without the hook contribute nothing.
  if (typeof m?._fingerprintExtra === "function") parts.push(m._fingerprintExtra());
  return parts.join(";");
}

// Animation fields that are in the key another way, or say nothing about the frames.
const SKIPPED = new Set(["mobject", "runTime", "rateFunc", "timeSpan", "started", "finished"]);
// Fields holding a function of [0, 1], which can be told apart by its values.
const EASINGS = new Set(["rateFunc", "ease", "easing"]);

/**
 * Turns mobjects, animations and option values into cache-key text. One
 * instance serves one key: an object met twice (a target that is also on
 * screen) is read once.
 */
export class Fingerprinter {
  private seen = new Map<object, string>();
  /** Characters and coordinates read from mobjects, for the work counters. */
  read = 0;

  private once(v: object, make: () => string): string {
    const hit = this.seen.get(v);
    if (hit !== undefined) return hit;
    this.seen.set(v, "cycle");
    const h = fnv1a(make());
    this.seen.set(v, h);
    return h;
  }

  /** A mobject with its whole family. */
  mobject(m: any): string {
    return this.once(m, () => {
      const fam: any[] = typeof m?.getFamily === "function" ? m.getFamily() : [m];
      const own = fam.map((f) => {
        const text = ownFingerprint(f, this);
        this.read += text.length + (f?.points?.length ?? 0) * 3;
        return text;
      });
      // An updater's captured state (see Mobject.addUpdater()'s `hashExtra`).
      const updaters = fam.flatMap((f) => (f?.updaters ?? [])
        .filter((u: any) => typeof u?.hashExtra === "function").map((u: any) => u.hashExtra()));
      return `${m?.constructor?.name ?? "m"}:${own.join("\n")}${updaters.length ? `:${updaters.join(";")}` : ""}`;
    });
  }

  /**
   * An animation: class, timing, rate function, its mobject, and what its own
   * fields hold: targets, angles, points, child animations. The state it saved
   * in begin() is one of them, so what a fade fades to is here although the
   * mobject itself is transparent by now.
   */
  animation(a: any): string {
    return this.once(a, () => {
      const parts = [a?.constructor?.name ?? "anon", `${a?.runTime ?? ""}`];
      if (Array.isArray(a?.timeSpan)) parts.push(`span${a.timeSpan[0]}-${a.timeSpan[1]}`);
      if (typeof a?.rateFunc === "function") parts.push(functionFingerprint(a.rateFunc));
      if (a?.mobject) parts.push(isMobject(a.mobject) ? this.mobject(a.mobject) : this.value(a.mobject));
      if (isAnimation(a)) {
        for (const key of Object.keys(a)) if (!SKIPPED.has(key)) parts.push(`${key}=${this.value(a[key], key)}`);
      }
      // What a class adds because its fields do not show it (a closure's values).
      if (typeof a?._hashExtra === "function") parts.push(a._hashExtra());
      return parts.join("|");
    });
  }

  /** An option or a field of an animation. */
  value(v: any, key = "", depth = 0): string {
    if (typeof v === "number") return Number.isFinite(v) ? `${Math.round(v * 1e6) / 1e6 + 0}` : `${v}`;
    if (typeof v === "string") return JSON.stringify(v);
    if (typeof v === "function") return this.func(v, key);
    if (v === null || typeof v !== "object") return `${v}`;
    if (typeof v.toHex === "function") return colorText(v);
    if (isMobject(v)) return this.mobject(v);
    if (isAnimation(v)) return this.animation(v);
    if (ArrayBuffer.isView(v)) return `${v.constructor.name}${bytesFingerprint(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))}`;
    if (depth > 6) return "deep";
    if (Array.isArray(v)) {
      if (Array.isArray(v[0]) && typeof v[0][0] === "number" && v[0].length === 3) return pointsFingerprint(v);
      return this.once(v, () => v.map((x) => this.value(x, key, depth + 1)).join(","));
    }
    if (v instanceof Map) return this.once(v, () => [...v].map(([k, x]) => `${this.value(k, "", depth + 1)}:${this.value(x, "", depth + 1)}`).join(","));
    if (v instanceof Set) return this.once(v, () => [...v].map((x) => this.value(x, "", depth + 1)).join(","));
    const proto = Object.getPrototypeOf(v);
    // A scene, a camera, a canvas: not ours to read, and not sure to be stable.
    if (proto !== Object.prototype && proto !== null) return v.constructor?.name ?? "object";
    return this.once(v, () => Object.keys(v).map((k) => `${k}:${this.value(v[k], k, depth + 1)}`).join(","));
  }

  private func(fn: any, key: string): string {
    if (EASINGS.has(key)) return functionFingerprint(fn);
    // A path function by where it takes a point, as arcs of two angles have one source.
    if (key === "pathFunc") {
      try {
        return [0.25, 0.5, 0.75].map((t) => pointsFingerprint(fn([[0, 0, 0], [1, 2, 0]], [[1, 0, 0], [0, 3, 1]], t))).join(",");
      } catch { /* made for its own points only: its source has to do */ }
    }
    return fnv1a(String(fn));
  }
}
