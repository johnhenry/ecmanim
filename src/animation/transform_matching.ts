// TransformMatchingShapes / TransformMatchingTex, ported from ManimCommunity's
// manim/animation/transform_matching_parts.py.
//
// These match submobjects between a source and a target by a "key", then:
//   - Transform each matched (source, target) pair,
//   - FadeOut source pieces with no match,
//   - FadeIn  target pieces with no match.
// The whole thing is assembled as an AnimationGroup so Scene.play drives it as
// one unit. Additive: imports from Animation.ts / composition.ts only.

import { Transform, FadeIn, FadeOut } from "./Animation.ts";
import type { AnimationConfig } from "./Animation.ts";
import { AnimationGroup } from "./composition.ts";
import { linear } from "./rate_functions.ts";
import { FadeInFromPoint, FadeOutToPoint } from "./fading_extra.ts";
import type { Mobject } from "../mobject/Mobject.ts";
import { VGroup } from "../mobject/VMobject.ts";

interface MatchingConfig extends AnimationConfig {
  // When a source piece has no exact key match, Transform it into the leftover
  // target group instead of fading (manim's transform_mismatches).
  transformMismatches?: boolean;
  // Cross-fade mismatched pieces via FadeTransform-style fades (approximated
  // here as FadeOut/FadeIn of the leftover groups). Default true.
  fadeTransformMismatches?: boolean;
  // Explicit key overrides: map from a source key to a target key. For MathTex
  // the keys are tex strings (e.g. { "a^2": "c^2" }); for shape matching they
  // are shape keys. Lets authors force a mapping between differently-written
  // parts the automatic key match would otherwise fade.
  keyMap?: Record<string, string>;
}

// Round a number for stable hashing (manim hashes rounded point data).
function r(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// Is this mobject a MathTex-like object exposing addressable tex parts?
// (MathTex/Tex tag each part VGroup's tex via the parallel `_partTex` array.)
function isTexMobject(m: any): boolean {
  return !!(m && Array.isArray(m.parts) && Array.isArray(m._partTex) && m.parts.length === m._partTex.length);
}

// The "pieces" of a mobject to match on. For MathTex-like objects the pieces
// are the addressable part VGroups; otherwise its submobjects (or itself).
export function piecesOf(mobject: any): any[] {
  if (isTexMobject(mobject)) return mobject.parts.slice();
  return mobject.submobjects && mobject.submobjects.length ? mobject.submobjects : [mobject];
}

// Ordered [key, part] pairs for a mobject: tex keys for MathTex, shape keys
// otherwise. This is the single source of truth both TransformMatchingTex and
// TransformMatchingShapes build on, so the two share matching logic.
function keyedPieces(mobject: any): Array<[string, any]> {
  if (isTexMobject(mobject)) {
    return mobject.parts.map((p: any, i: number) => [String(mobject._partTex[i]), p] as [string, any]);
  }
  return piecesOf(mobject).map((p) => [shapeKey(p), p] as [string, any]);
}

// Public helper: for a MathTex return a Map from tex string -> part VGroup(s).
// When a tex key repeats, the value is the ordered list of parts sharing it;
// unique keys map to a single VGroup. Useful for authors and tests. For a
// non-tex mobject the keys are shape keys.
export function matchingParts(mobject: any): Map<string, any> {
  const map = new Map<string, any>();
  for (const [key, part] of keyedPieces(mobject)) {
    if (map.has(key)) {
      const cur = map.get(key);
      if (Array.isArray(cur)) cur.push(part);
      else map.set(key, [cur, part]);
    } else {
      map.set(key, part);
    }
  }
  return map;
}

// Shape key: number of points plus rounded bounding-box size. Two pieces with
// the same key are treated as "the same shape" and get Transform-paired.
function shapeKey(piece: any): string {
  const fam = piece.getFamily ? piece.getFamily() : [piece];
  let nPoints = 0;
  for (const m of fam) nPoints += m.points ? m.points.length : 0;
  let w = 0;
  let h = 0;
  if (piece.getWidth) {
    try {
      w = r(piece.getWidth());
      h = r(piece.getHeight());
    } catch {
      /* empty piece */
    }
  }
  return `${nPoints}|${w}|${h}`;
}

// Build the AnimationGroup of Transform / FadeIn / FadeOut pieces given the
// ordered [key, piece] lists of source and target. Parts sharing a key are
// paired in order; keyMap forces a source-key -> target-key mapping; leftovers
// fade (or, with transformMismatches, transform by position order).
//
// This is the shared core: TransformMatchingTex feeds it tex-keyed pieces,
// TransformMatchingShapes feeds it shape-keyed pieces.
export function buildMatchingFromKeyed(
  sourceKeyed: Array<[string, any]>,
  targetKeyed: Array<[string, any]>,
  config: MatchingConfig,
): any[] {
  const fadeMismatches = config.fadeTransformMismatches ?? true;
  const transformMismatches = config.transformMismatches ?? false;
  const keyMap = config.keyMap ?? {};

  const targetPieces = targetKeyed.map(([, p]) => p);

  // Index target pieces by key (in order; a repeated key keeps a FIFO bucket
  // so repeats pair source-order to target-order).
  const targetByKey = new Map<string, any[]>();
  for (const [k, tp] of targetKeyed) {
    if (!targetByKey.has(k)) targetByKey.set(k, []);
    targetByKey.get(k)!.push(tp);
  }

  const anims: any[] = [];
  const matchedTargets = new Set<any>();
  const unmatchedSources: any[] = [];

  for (const [rawKey, sp] of sourceKeyed) {
    const key = keyMap[rawKey] ?? rawKey;
    const bucket = targetByKey.get(key);
    if (bucket && bucket.length) {
      const tp = bucket.shift();
      matchedTargets.add(tp);
      anims.push(new Transform(sp, tp, config));
    } else {
      unmatchedSources.push(sp);
    }
  }

  const unmatchedTargets = targetPieces.filter((tp) => !matchedTargets.has(tp));

  if (transformMismatches && unmatchedSources.length && unmatchedTargets.length) {
    // Transform the leftover source group into the leftover target group.
    const n = Math.min(unmatchedSources.length, unmatchedTargets.length);
    for (let i = 0; i < n; i++) {
      anims.push(new Transform(unmatchedSources[i], unmatchedTargets[i], config));
    }
    // Any surplus still fades.
    if (fadeMismatches) {
      for (let i = n; i < unmatchedSources.length; i++) anims.push(new FadeOut(unmatchedSources[i], config));
      for (let i = n; i < unmatchedTargets.length; i++) anims.push(new FadeIn(unmatchedTargets[i], config));
    }
  } else if (fadeMismatches) {
    for (const sp of unmatchedSources) anims.push(new FadeOut(sp, config));
    for (const tp of unmatchedTargets) anims.push(new FadeIn(tp, config));
  }

  return anims;
}

// Back-compat wrapper: match by an explicit key function over piecesOf().
function buildMatching(
  mobject: Mobject,
  target: Mobject,
  keyFn: (piece: any) => string,
  config: MatchingConfig,
): any[] {
  const src: Array<[string, any]> = piecesOf(mobject).map((p) => [keyFn(p), p]);
  const tgt: Array<[string, any]> = piecesOf(target).map((p) => [keyFn(p), p]);
  return buildMatchingFromKeyed(src, tgt, config);
}

// Match by shape (point count + bounding-box size).
export class TransformMatchingShapes extends AnimationGroup {
  constructor(mobject: Mobject, target: Mobject, config: MatchingConfig = {}) {
    const anims = buildMatchingFromKeyed(
      piecesOf(mobject).map((p) => [shapeKey(p), p] as [string, any]),
      piecesOf(target).map((p) => [shapeKey(p), p] as [string, any]),
      config,
    );
    super(anims, config);
    this.introducer = true;
    this.remover = true;
    this.rateFunc = linear; // the parts have the caller's
  }
}

// Match by tex-part string when both are MathTex-like (expose `.parts` +
// `._partTex`), else fall back to shape matching. When the mobjects expose
// part-level tex, whole parts are keyed and paired by their tex string:
//   - same tex key in both        -> Transform (in order if a key repeats)
//   - keyMap { source: target }   -> Transform the forced pair
//   - source-only leftovers       -> FadeOut (or transform, see config)
//   - target-only leftovers       -> FadeIn
// Assembled as an AnimationGroup that is both introducer and remover.
export class TransformMatchingTex extends AnimationGroup {
  constructor(mobject: Mobject, target: Mobject, config: MatchingConfig = {}) {
    let anims: any[];
    if (isTexMobject(mobject) && isTexMobject(target)) {
      anims = buildMatchingFromKeyed(keyedPieces(mobject), keyedPieces(target), config);
    } else {
      // Not MathTex-like: degrade gracefully to shape matching.
      anims = buildMatching(mobject, target, shapeKey, config);
    }
    super(anims, config);
    this.introducer = true;
    this.remover = true;
    this.rateFunc = linear; // the parts have the caller's
  }
}

// --- TransformMatchingStrings (ManimGL) ---------------------------------------

/** Options of {@link TransformMatchingStrings}. */
export interface TransformMatchingStringsConfig extends AnimationConfig {
  /**
   * Substrings to pair before anything else, in the order given. In a `Text`
   * any substring; in a `MathTex` the TeX of a part, so isolate it first. The
   * first occurrence goes to the first, the second to the second. A key that
   * is missing on either side is ignored.
   */
  matchedKeys?: string[];
  /** Like `matchedKeys`, for a substring of the source that becomes another one: `{ "a": "b" }`. */
  keyMap?: Record<string, string>;
  /** Pairs of parts to turn into each other, before `keyMap` and `matchedKeys`: `[[source.parts[0], target.parts[2]]]`. */
  matchedPairs?: Array<[Mobject, Mobject]>;
}

// One drawn symbol: a character of a Text, a glyph of a formula, any other shape.
interface StringSymbol { mob: any; char: string | null }

function symbolsOf(mobject: any): StringSymbol[] {
  const chars: any[] | undefined = mobject?.chars?.submobjects;
  const source: number[] | undefined = mobject?._charSource;
  if (chars?.length && Array.isArray(source) && source.length === chars.length) {
    const text: string = mobject._plainText;
    return chars
      .map((mob, i) => ({ mob, char: text.slice(source[i], source[i + 1] ?? text.length) }))
      .filter((s) => s.mob.points?.length > 0);
  }
  return mobject.getFamily().filter((m: any) => m._isText || m.points?.length > 0).map((mob: any) => ({ mob, char: mob._isText && !mob.points?.length ? String(mob.text ?? "") : null }));
}

// A number per symbol, the same for symbols that look the same: by character
// when both sides are text, else by outline, whatever its size and place.
function symbolClasses(symbols: StringSymbol[]): number[] {
  const byText = symbols.every((s) => s.char !== null);
  const chars = new Map<string, number>();
  const outlines = new Map<number, Array<{ id: number; shape: number[] }>>(); // by number of points
  let next = 0;
  return symbols.map(({ mob, char }) => {
    if (byText || char !== null && !mob.points?.length) {
      if (!chars.has(char!)) chars.set(char!, next++);
      return chars.get(char!)!;
    }
    const points: number[][] = mob.points ?? [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of points) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const size = Math.max(x1 - x0, y1 - y0) || 1;
    const shape = points.flatMap(([x, y]) => [(x - x0) / size, (y - y0) / size]);
    const known = outlines.get(points.length) ?? [];
    outlines.set(points.length, known);
    const same = known.find((k) => k.shape.every((v, i) => Math.abs(v - shape[i]) < 1e-3));
    if (same) return same.id;
    known.push({ id: next, shape });
    return next++;
  });
}

// The symbols of each occurrence of `key`: of a substring of a Text, or of the
// MathTex parts whose TeX it is.
function occurrences(mobject: any, symbols: StringSymbol[], key: string): number[][] {
  if (!key) return [];
  let groups: any[][] = [];
  if (isTexMobject(mobject)) {
    groups = mobject.parts
      .filter((_: any, i: number) => String(mobject._partTex[i]).trim() === key.trim())
      .map((p: any) => p.getFamily());
  } else if (Array.isArray(mobject?._charSource) && typeof mobject._plainText === "string") {
    const chars: any[] = mobject.chars.submobjects;
    for (let at = mobject._plainText.indexOf(key); at >= 0; at = mobject._plainText.indexOf(key, at + key.length)) {
      groups.push(chars.filter((_, i) => mobject._charSource[i] >= at && mobject._charSource[i] < at + key.length));
    }
  }
  return groups.map((mobs) => indicesIn(symbols, new Set(mobs))).filter((g) => g.length > 0);
}

function indicesIn(symbols: StringSymbol[], mobs: Set<any>): number[] {
  return symbols.flatMap((s, i) => (mobs.has(s.mob) ? [i] : []));
}

/** Pairs of runs of symbols, as indices: the given ones, then the longest common run again and again. */
function matchRuns(a: number[], b: number[], given: Array<[number[], number[]]>): Array<[number[], number[]]> {
  const runs: Array<[number[], number[]]> = [];
  const freeA = a.map(() => true), freeB = b.map(() => true);
  const take = (from: number[], to: number[]): void => {
    if (!from.length || !to.length || !from.every((i) => freeA[i]) || !to.every((j) => freeB[j])) return;
    runs.push([from, to]);
    for (const i of from) freeA[i] = false;
    for (const j of to) freeB[j] = false;
  };
  for (const [from, to] of given) take(from, to);
  const range = (start: number, n: number): number[] => Array.from({ length: n }, (_, k) => start + k);
  for (let longest = Infinity; longest > 1;) {
    // length[j]: how long the common run ending at a[i], b[j] is.
    let length = new Uint32Array(b.length + 1);
    let best = 0, endA = 0, endB = 0;
    for (let i = 0; i < a.length; i++) {
      const row = new Uint32Array(b.length + 1);
      if (freeA[i]) {
        for (let j = 0; j < b.length; j++) {
          if (!freeB[j] || a[i] !== b[j]) continue;
          row[j + 1] = length[j] + 1;
          if (row[j + 1] > best) { best = row[j + 1]; endA = i + 1; endB = j + 1; }
        }
      }
      length = row;
    }
    longest = best;
    if (best > 1) take(range(endA - best, best), range(endB - best, best));
  }
  // Only single symbols are left to pair, first come, first served.
  for (let i = 0; i < a.length; i++) {
    const j = freeA[i] ? b.findIndex((id, k) => freeB[k] && id === a[i]) : -1;
    if (j >= 0) take([i], [j]);
  }
  return runs;
}

/**
 * ManimGL's `TransformMatchingStrings`: turn one text or formula into another
 * by moving the runs of symbols they have in common. The longest common run is
 * paired first, then the longest of what is left, and so on. Symbols only in
 * the source shrink into the target's centre; symbols only in the target grow
 * out of the source's centre. Afterwards the target is in the scene in the
 * place of the source.
 *
 * For a `Text`, symbols are its characters. For a `MathTex` they are glyphs
 * compared by outline at any size, so parts need no isolating, unlike in
 * {@link TransformMatchingTex}.
 *
 * ```ts
 * await scene.play(new TransformMatchingStrings(new Text("the morse code"), new Text("here come dots")));
 * await scene.play(new TransformMatchingStrings(eq1, eq2, { keyMap: { a: "c" }, pathArc: Math.PI / 2 }));
 * ```
 */
export class TransformMatchingStrings extends AnimationGroup {
  private _source: Mobject;
  private _target: Mobject;
  private _pairing: string;

  constructor(source: Mobject, target: Mobject, config: TransformMatchingStringsConfig = {}) {
    const { matchedKeys = [], keyMap = {}, matchedPairs = [], lagRatio, timeSpan, runTime, ...each } = config;
    const from = symbolsOf(source), to = symbolsOf(target);
    const classes = symbolClasses([...from, ...to]);
    const given = matchedPairs.map(([a, b]): [number[], number[]] =>
      [indicesIn(from, new Set(a.getFamily())), indicesIn(to, new Set(b.getFamily()))]);
    for (const [key1, key2] of [...Object.entries(keyMap), ...matchedKeys.map((k) => [k, k])]) {
      const starts = occurrences(source, from, key1), ends = occurrences(target, to, key2);
      for (let i = 0; i < Math.min(starts.length, ends.length); i++) given.push([starts[i], ends[i]]);
    }
    const runs = matchRuns(classes.slice(0, from.length), classes.slice(from.length), given);
    const child: AnimationConfig = { ...each, runTime };
    const anims: any[] = [];
    for (const [a, b] of runs) {
      if (a.length === b.length) {
        const start = new VGroup(), end = new VGroup();
        for (const i of a) start.submobjects.push(from[i].mob);
        for (const j of b) end.submobjects.push(to[j].mob);
        anims.push(new Transform(start, end, child));
      } else {
        // Another number of symbols: each goes to the one at the same place in the other run.
        const n = Math.max(a.length, b.length);
        for (let k = 0; k < Math.min(a.length, b.length); k++) anims.push(new Transform(from[a[k]].mob, to[b[k]].mob, child));
        for (let k = b.length; k < n; k++) {
          if (k < a.length) anims.push(new FadeOutToPoint(from[a[k]].mob, to[b[b.length - 1]].mob.getCenter(), child));
        }
        for (let k = a.length; k < n; k++) {
          if (k < b.length) anims.push(new FadeInFromPoint(to[b[k]].mob, from[a[a.length - 1]].mob.getCenter(), child));
        }
      }
    }
    const usedFrom = new Set(runs.flatMap(([a]) => a)), usedTo = new Set(runs.flatMap(([, b]) => b));
    from.forEach((s, i) => { if (!usedFrom.has(i)) anims.push(new FadeOutToPoint(s.mob, target.getCenter(), child)); });
    to.forEach((s, j) => { if (!usedTo.has(j)) anims.push(new FadeInFromPoint(s.mob, source.getCenter(), child)); });
    super(anims, { lagRatio, timeSpan, runTime });
    this._source = source;
    this._target = target;
    this._pairing = JSON.stringify([runs, each.pathArc]);
  }

  // While playing, the target's new symbols are in the scene on their own; at
  // the end the target itself takes their place and the source's.
  getMobjectsToIntroduce(): Mobject[] {
    return this.finished ? [this._target] : super.getMobjectsToIntroduce();
  }

  getMobjectsToRemove(): Mobject[] {
    return [this._source, ...this.animations.flatMap((a) => [...a.getMobjectsToIntroduce(), ...a.getMobjectsToRemove()])]
      .filter((m) => m !== this._target);
  }

  // The scene's cache key does not see where the symbols go.
  _hashExtra(): string {
    const drawn = this._target.getFamily().map((m: any) => [m.fillColor?.toHex?.(), (m.points ?? []).map((p: number[]) => p.map((v) => Math.round(v * 1000)))]);
    let hash = 0x811c9dc5;
    for (const c of JSON.stringify(drawn)) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return `${super._hashExtra()}:${this._pairing}:${hash.toString(16)}`;
  }
}
