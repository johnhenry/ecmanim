// What the partial-movie cache key reads from mobjects and animations.
//
// The text must be the same in every process that runs the same construct(): a
// parallel render finds its partials by key. So nothing here may read a mobject
// id, a clock, or the state of a class it does not know.
//
// What it cannot read (a function's variables, a class of the user's) it does
// not guess: it sets `Fingerprinter.opaque`, and the scene renders that segment
// every time instead of taking it from the cache.

import { strokeFingerprint, colorText } from "./stroke_fingerprint.ts";
import { closesCorners } from "../core/stroke_dash.ts";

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

const isPoints = (v: any[]): boolean => v.length > 0 &&
  v.every((p) => Array.isArray(p) && p.length === 3 && typeof p[0] === "number" && typeof p[1] === "number" && typeof p[2] === "number");

// The classes of the library, whose fields are known to show what they do.
const known = new WeakSet<object>();
let checkClasses = false;
/** @internal Name the library's own classes; from then on an animation, scene or mobject hook of another class makes a segment opaque. */
export function registerKnownClasses(exports: Record<string, unknown>): void {
  checkClasses = true;
  for (const v of Object.values(exports)) {
    if (typeof v !== "function" || known.has(v)) continue;
    known.add(v);
    const proto = v.prototype;
    if (proto) originals.set(proto, new Map(Object.getOwnPropertyNames(proto).map((name) => [name, ownMethod(proto, name)])));
  }
}
/** @internal Whether the library's classes were named. Until then an edit of a class of the user's is not seen. */
export const knowsClasses = (): boolean => checkClasses;
/** Whether `a` is of a class of the user's that does not say, with `_hashExtra()`, what it does. */
function foreignAnimation(a: any): boolean {
  if (!checkClasses || Object.hasOwn(a, "_hashExtra")) return false;
  let proto = Object.getPrototypeOf(a);
  if (proto === null || proto === Object.prototype) return false; // a plain object: read by its fields
  for (; proto && proto !== Object.prototype && !known.has(proto.constructor); proto = Object.getPrototypeOf(proto)) {
    if (Object.hasOwn(proto, "_hashExtra")) return false;
  }
  return !known.has(a.constructor);
}

// What the classes of the user's above the library's say about an object of theirs.
interface ForeignClass { source: string; override?: string; described: boolean }
const foreignClasses = new WeakMap<object, ForeignClass>();
const NONE: ForeignClass = { source: "", described: true };
// Not used while frames are drawn, or looked at by themselves.
const HARMLESS = new Set(["constructor", "copy", "update", "_hashExtra", "_fingerprintExtra"]);
function foreignClass(v: any): ForeignClass {
  if (!checkClasses) return NONE;
  const proto = Object.getPrototypeOf(v);
  if (!proto || proto === Object.prototype || known.has(proto.constructor)) return NONE;
  let found = foreignClasses.get(proto);
  if (found) return found;
  const own: any[] = [];
  let base = proto;
  for (; base && base !== Object.prototype && !known.has(base.constructor); base = Object.getPrototypeOf(base)) own.push(base);
  const names = own.flatMap((p) => Object.getOwnPropertyNames(p));
  const isLibrary = !!base && base !== Object.prototype;
  const override = isLibrary ? names.find((name) => name in base && !HARMLESS.has(name)) : names.find((name) => name !== "constructor");
  found = {
    source: fnv1a(own.map((p) => String(p.constructor)).join("\n")),
    override: override && `${proto.constructor?.name || "a class"}.${override}()`,
    described: names.includes("_fingerprintExtra"),
  };
  foreignClasses.set(proto, found);
  return found;
}

/** The source of the user's classes and functions that `v` is made of (a rate function is read by its values), "" when it is all the library's: an edit of a method is another key. */
export function foreignSource(v: any): string {
  const parts = [foreignClass(v).source];
  if (checkClasses) for (const k of Object.keys(v)) if (k !== "rateFunc" && typeof v[k] === "function" && !known.has(v[k])) parts.push(fnv1a(String(v[k])));
  return parts.filter(Boolean).join(",");
}

/**
 * Tells `print` about a method of the library that a class of the user's, or
 * `v` itself, replaces: what it does to the frames is unknown. Returns what
 * the replaced ones with `hashExtra` say.
 */
function overridden(v: any, print: Fingerprinter): string {
  if (!checkClasses) return "";
  const unknown = (method: string) => print.cannotRead(`${method}, a method of the library that was replaced`);
  const c = foreignClass(v);
  if (c.override && !c.described) return unknown(c.override);
  let said = "";
  const proto = Object.getPrototypeOf(v);
  // for-in is much faster than Object.keys() here, and a prototype's methods are not enumerable.
  for (const k in v) {
    const field = v[k];
    if (typeof field !== "function" || HARMLESS.has(k) || !proto || !(k in proto)) continue;
    if (typeof field.hashExtra !== "function") return unknown(`${v.constructor?.name ?? "object"}.${k}()`);
    said += `;${k}=${print.value(field)}`;
  }
  return said;
}

function ownMethod(proto: object, name: string): unknown {
  const d = Object.getOwnPropertyDescriptor(proto, name);
  return d && (d.value ?? d.get);
}
// What the prototypes of the library's classes had when it was loaded.
const originals = new Map<object, Map<string, unknown>>();
/** The same for a method that was replaced on a prototype of the library since then. */
function patched(print: Fingerprinter): string {
  let said = "";
  for (const [proto, methods] of originals) {
    const names = Object.getOwnPropertyNames(proto);
    const replaced = [...methods.keys()].filter((name) => ownMethod(proto, name) !== methods.get(name));
    // One that the class only inherited is a new name here. A helper that no class of the library has is not used by it.
    if (names.length !== methods.size) replaced.push(...names.filter((name) => !methods.has(name) && name in Object.getPrototypeOf(proto)));
    for (const name of replaced) {
      const value: any = ownMethod(proto, name), where = `${(proto as any).constructor?.name}.prototype.${name}`;
      if (typeof value?.hashExtra !== "function") return print.cannotRead(`${where}, which was replaced`);
      said += `;${where}=${print.value(value)}`;
    }
  }
  return said;
}

/** The class of the user's that defines `method` for `v`, or undefined when the library does. */
export function foreignOwner(v: any, method: string): string | undefined {
  if (!checkClasses) return undefined;
  if (Object.hasOwn(v, method)) return v.constructor?.name || "object";
  for (let proto = Object.getPrototypeOf(v); proto; proto = Object.getPrototypeOf(proto)) {
    if (Object.hasOwn(proto, method)) return known.has(proto.constructor) ? undefined : proto.constructor?.name || "a class";
  }
  return undefined;
}

const isMobject = (v: any): boolean => Array.isArray(v?.points) && Array.isArray(v?.submobjects);
const isAnimation = (v: any): boolean => typeof v?.interpolate === "function" && typeof v?.rateFunc === "function";

// Set by the Node backends (known_classes.ts): what a loaded bitmap shows, and
// which registered font files a family name stands for.
let readPixels: ((image: any) => string) | undefined;
let readFont: ((family: string) => string) | undefined;
/** @internal */
export function registerReaders(readers: { pixels: (image: any) => string; font: (family: string) => string }): void {
  readPixels = readers.pixels;
  readFont = readers.font;
}

// What a bitmap was loaded from; read once per bitmap and source.
const imageSources = new WeakMap<object, { src: unknown; text: string }>();
function imageFingerprint(image: any, print: Fingerprinter): string {
  if (!image || typeof image !== "object") return "";
  const size = `${image.width ?? ""}x${image.height ?? ""}`;
  if (ArrayBuffer.isView(image.data)) return `${size}:${bytesFingerprint(image.data as any)}`;
  // A canvas of @napi-rs/canvas, whose pixels can change between two holds.
  if (typeof image.data === "function") return `${size}:${bytesFingerprint(image.data())}`;
  const src = image.src;
  let hit = imageSources.get(image);
  if (!hit || hit.src !== src) {
    let text = "";
    if (ArrayBuffer.isView(src)) text = bytesFingerprint(src as any);
    else if (!readPixels || /^data:/.test(String(src))) text = typeof src === "string" ? fnv1a(src) : "";
    // A path or URL does not say what is in the file: the pixels do.
    else try { text = readPixels(image); } catch { /* not a bitmap of the canvas module */ }
    hit = { src, text };
    imageSources.set(image, hit);
  }
  return `${size}:${hit.text || print.cannotRead("an image whose pixels cannot be read")}`;
}

/** Paint that only some mobjects have, "" for one that has none of it. */
function extraPaint(m: any, print: Fingerprinter): string {
  const parts: string[] = [];
  if (m.zIndex) parts.push(`z${m.zIndex}`);
  if (m.fillRule) parts.push(`rule:${m.fillRule}`);
  if (m._closed && closesCorners(m, 1, 0)) parts.push(`closed:${m._closed.map(Number).join("")}`);
  if (m.gradientColors?.length) parts.push(`gradient:${m.gradientColors.map(colorText).join(",")}`);
  if (m.gradientShape && m.gradientColors?.length) parts.push(`radial:${print.value(m.gradientShape)}:${m.gradientColors.map((c: any) => round(c?.a, 1)).join(",")}`);
  if (m.sheenFactor) parts.push(`sheen:${round(m.sheenFactor)}`);
  if ((m.sheenFactor || m.gradientColors?.length) && m.sheenDirection) parts.push(`dir:${print.value(m.sheenDirection)}`);
  if (m.effects?.length) parts.push(`effects:${print.value(m.effects)}`);
  if (m.compositeOperation) parts.push(`blend:${m.compositeOperation}`);
  if (m._fixedInFrame) parts.push("fixed");
  if (m._fixedOrientation) parts.push("upright");
  if (m._shading || m._material || m._clipPlanes || m._depthTest === false) parts.push(`look:${print.value([m._shading, m._material, m._clipPlanes, m._depthTest])}`);
  if (m._isText) parts.push(`text:${JSON.stringify([m.text, m.font, m.fontSize, m.weight, m.slant, m.align, m.revealFraction])}${readFont?.(String(m.font ?? "")) ?? ""}`);
  if (m._isImage) parts.push(`image:${imageFingerprint(m.image, print)}:${!!m.pixelated}`);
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
  if (typeof m?._fingerprintExtra === "function") parts.push(m._fingerprintExtra() + foreignClass(m).source);
  return parts.join(";");
}

// Animation fields that are in the key another way, or say nothing about the frames.
const SKIPPED = new Set(["mobject", "runTime", "rateFunc", "timeSpan", "started", "finished", "_hashExtra"]);
// Fields holding a function of [0, 1], which can be told apart by its values.
const EASINGS = new Set(["rateFunc", "ease", "easing"]);

// Camera fields the renderer writes while it draws (a skipped frame leaves them
// alone), or that the effects' own fingerprint covers.
const DRAWN = new Set(["effects", "effectTime", "effectOffset", "effectLogZoom", "effectRoll"]);
const FROM_FRAME = new Set(["frameCenter", "frameWidth", "frameHeight", "rotation"]);

/**
 * Turns mobjects, animations and option values into cache-key text. One
 * instance serves one key: an object met twice (a target that is also on
 * screen) is read once.
 */
export class Fingerprinter {
  private seen = new Map<object, string>();
  /** Characters and coordinates read from mobjects, for the work counters. */
  read = 0;
  /** Why the segment cannot have a key that is sure to be right; undefined when it has one. */
  opaque: string | undefined;
  private frozen: boolean;

  /** `frozen`: a hold in which only the `after-placement` updaters run. */
  constructor({ frozen = false }: { frozen?: boolean } = {}) { this.frozen = frozen; }

  /** "" when the library is as it was loaded; a patched method can change any frame. */
  library(): string { return patched(this); }

  // Reading a copy that an animation made of its mobject or target. Methods
  // replaced on it are those of the original, which the same animation holds,
  // and the fields of a copy are slow to go through.
  private ofCopy = false;

  /** Note that `what` cannot be read. */
  cannotRead(what: string): string {
    this.opaque ??= what;
    return "?";
  }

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
        const text = ownFingerprint(f, this) + (f && !this.ofCopy ? overridden(f, this) : "");
        this.read += text.length + (f?.points?.length ?? 0) * 3;
        return text;
      });
      const updaters = this.updaters(m);
      return `${m?.constructor?.name ?? "m"}:${own.join("\n")}${updaters.length ? `:${updaters.join(";")}` : ""}`;
    });
  }

  /** Functions that run in every frame: what their `hashExtra` says. */
  functions(list: any[], what: string): string {
    return list.map((f) => (typeof f?.hashExtra === "function" ? this.described(f) : this.cannotRead(`${what} without hashExtra`))).join(";");
  }

  // What the updaters that run on `m` do: `hashExtra` says it (see
  // Mobject.addUpdater()), and without that nothing outside the updater can.
  private updaters(m: any): string[] {
    if (!m || m.updatingSuspended) return [];
    const texts = (m.updaters ?? []).filter((u: any) => !this.frozen || u?.stage === "after-placement").map((u: any) => typeof u?.hashExtra === "function"
      ? this.described(u) : this.cannotRead(`an updater of ${m.constructor?.name ?? "a mobject"} without hashExtra`));
    const owner = this.frozen || m._isMediaLayer || !m.update ? undefined : foreignOwner(m, "update");
    if (owner) texts.push(this.cannotRead(`${owner}.update()`));
    for (const child of m.submobjects ?? []) texts.push(...this.updaters(child));
    return texts;
  }

  /** A camera: every field that places the view, and its frame mobject. Its effects are not here (`effectsFingerprint()`). */
  camera(c: any, fitted = !!c?.frame): string {
    return this.once(c, () => {
      return overridden(c, this) + Object.keys(c).filter((k) => !DRAWN.has(k) && !(fitted && FROM_FRAME.has(k))).map((k) => `${k}:${
        // A MultiCamera fits its cameras to their images while it draws.
        k === "imageMobjects" ? c[k].map((e: any) => `${this.value(e.imageMobject)}@${this.camera(e.camera, true)}`) : this.value(c[k], k)}`).join(",");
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
      const described = typeof a?._hashExtra === "function";
      if (foreignAnimation(a)) this.cannotRead(`the class ${a.constructor.name} without _hashExtra()`);
      if (Array.isArray(a?.timeSpan)) parts.push(`span${a.timeSpan[0]}-${a.timeSpan[1]}`);
      if (typeof a?.rateFunc === "function") parts.push(this.easing(a.rateFunc));
      if (a?.mobject) parts.push(isMobject(a.mobject) ? this.mobject(a.mobject) : this.value(a.mobject));
      if (a && typeof a === "object") {
        // ApplyMethod: what a function did to the copy is in targetCopy.
        const skip = (key: string) => SKIPPED.has(key) || (key === "method" && a.targetCopy);
        const isCopy = (key: string) => key === "startState" || key === "startCopy" || (key === "targetCopy" && isMobject(a.target));
        for (const key of Object.keys(a)) {
          if (skip(key)) continue;
          const outer = this.ofCopy;
          this.ofCopy ||= isCopy(key);
          parts.push(`${key}=${this.value(a[key], key)}`);
          this.ofCopy = outer;
        }
      }
      // What a class adds because its fields do not show it (a closure's values).
      if (described) parts.push(a._hashExtra(this));
      const source = a && typeof a === "object" ? foreignSource(a) : "";
      if (source) parts.push(source);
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
    if (depth > 6) return this.cannotRead("an option nested deeper than 6 levels");
    if (Array.isArray(v)) {
      if (isPoints(v)) return pointsFingerprint(v);
      return this.once(v, () => v.map((x) => this.value(x, key, depth + 1)).join(","));
    }
    if (v instanceof Map) return this.once(v, () => [...v].map(([k, x]) => `${this.value(k, "", depth + 1)}:${this.value(x, "", depth + 1)}`).join(","));
    if (v instanceof Set) return this.once(v, () => [...v].map((x) => this.value(x, "", depth + 1)).join(","));
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return this.instance(v, key);
    return this.once(v, () => Object.keys(v).map((k) => `${k}:${this.value(v[k], k, depth + 1)}`).join(","));
  }

  // An object of a class: a scene, a canvas, something of the user's.
  private instance(v: any, key: string): string {
    const name = v.constructor?.name ?? "object";
    if (v instanceof Date) return `Date${v.getTime()}`;
    if (v instanceof RegExp || v instanceof URL) return `${v}`;
    if (typeof v.fingerprint === "function") return `${name}:${v.fingerprint()}:${foreignSource(v)}`;
    return this.cannotRead(`${key ? `the ${name} in "${key}"` : `a ${name}`}`);
  }

  // A rate function by its values. One that gives others the second time (it
  // counts its calls, or is random) says nothing about the frames.
  private easing(fn: (t: number) => number): string {
    return this.once(fn, () => {
      const values = functionFingerprint(fn);
      if (!known.has(fn) && functionFingerprint(fn) !== values) this.cannotRead("a rate function that gives another value for the same time");
      return values;
    });
  }

  // What a function says it depends on, and its source: an edit of it is another key.
  private described(fn: any): string {
    return `${fn.hashExtra(this)}@${this.once(fn, () => String(fn))}`;
  }

  private func(fn: any, key: string): string {
    if (typeof fn.hashExtra === "function") return this.described(fn);
    if (known.has(fn)) return fn.name || "function"; // a class or a function of the library
    if (EASINGS.has(key)) return this.easing(fn);
    return this.cannotRead(`a function${key ? ` in "${key}"` : ""} without hashExtra`);
  }
}
