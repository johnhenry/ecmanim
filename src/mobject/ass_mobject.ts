// ASS/SSA subtitle player (v1 scope) — the mobject half of the ASS/SSA
// importer. Mirrors src/mobject/lottie_mobject.ts's two-phase contract:
// `_buildCues()` runs once at construction (stable per-event Group topology
// decided from the parsed script), `_updateCues(tMs)` runs on every
// `setTime`/`setFrame` call and REBUILDS each visible cue's text geometry
// from scratch every time (never mutates incrementally) -- this is what
// makes `setTime` a provably pure function of time: same tMs in, same world
// geometry out, in any call order. That purity is required both for
// scrub-safety and for ecmanim's content-hash partial-movie render cache
// (Fingerprinter.mobject() reads a mobject's CURRENT geometry/paint at
// wait()-time; it never re-invokes updaters to check for hidden state).
//
// Supported (v1): \pos, \move, \an (+legacy \a) + margins, \fad, \fade,
// \c/\1c-\4c, \alpha/\1a-\4a, \fscx, \fscy, \fs, \fn (with fallback+warn),
// \b, \i, \u, \s, \frz/\fr (about the anchor of the line when no \org is
// given), \bord, \shad, \k (instant karaoke), Layer z-order, \N (+\n under
// WrapStyle 2) hard line breaks, greedy word-wrap within PlayRes margins.
// Supported (v1.5): \t(t1,t2,accel,tags) animating numeric/color fields
// (see applyTransformTag in the loader), rectangular \clip/\iclip via
// CompositeGroup + destination-in/out (verbatim reuse of LottieMobject's
// own mask mechanism -- see _clipMask below), \org (explicit rotate/shear
// pivot, applied post-placement -- see _turn), \fax/\fay
// (shear, via Mobject.applyMatrix), \be/\blur (via Mobject.blur()), \kf/\K
// (continuous sweep-fill karaoke -- secondary-color base + primary-color
// overlay clipped to the sampled per-frame fraction via the same
// CompositeGroup+destination-in mask mechanism as \clip, see
// _renderKaraoke), \ko (approximated as an instant color swap, not a true
// outline-only sweep -- see _renderKaraoke for the scope-management
// reasoning).
// Supported (v2): \p<n> drawing-mode dialogue lines (m/l/b/s/p/c mini-
// language, via ass_loader.ts's parseDrawingCommands + svg_path.ts's
// subpathsToVMobject, reused verbatim) -- see _renderDrawing. A drawing
// run's own (0,0) origin maps directly to the line's \pos/alignment anchor
// point (a documented simplification of the real alignment-vs-bbox
// interaction libass uses; the overwhelming majority of real \p content
// pairs \an7+\pos for exactly this top-left-origin placement anyway).
// NOT yet implemented (recognized, silently skipped -- warned once by tag
// name): vector-drawing \clip/\iclip (the drawing PARSER this needs now
// exists via v2, but wiring it into the clip-mask path is still open),
// \pbo. Unsupported features never throw.

import { Group, CompositeGroup } from "./Mobject.ts";
import type { Mobject } from "./Mobject.ts";
import { Text } from "./text/Text.ts";
import { measureText } from "../measure/text_metrics.ts";
import { Rectangle } from "./geometry.ts";
import { VMobject } from "./VMobject.ts";
import { subpathsToVMobject } from "./svg_path.ts";
import {
  parseASS,
  tokenizeOverrideText,
  resolveLineRuns,
  evalLineOpacity,
  evalClipRect,
  evalKaraoke,
  extractKaraokeSyllables,
  hasKaraokeTags,
  isKaraokeTag,
  alignmentAnchorFraction,
  parseDrawingCommands,
} from "../loaders/ass_loader.ts";
import type { ASSScript, ASSStyle, ASSEvent, ASSToken, ResolvedRun, ResolvedRunStyle, ClipRect } from "../loaders/ass_loader.ts";

export interface ASSConfig {
  /** World-unit fit (like LottieConfig) -- default ~10 units wide. */
  width?: number;
  height?: number;
  /** attachTo clock multiplier (default 1). No `loop` option -- subtitles have a natural non-looping end (durationMs). */
  speed?: number;
  /** Resolve an ASS style's FontName to a font ecmanim can actually load; falsy/undefined falls back to the default font (warned once per distinct missing name). */
  fontResolver?: (styleFontName: string) => string | undefined;
}

// Tags known to the loader but not yet rendered at this stage -- used only
// to produce an accurate "not yet supported" warning instead of silently
// doing nothing with no explanation.
const NOT_YET_SUPPORTED_TAGS = new Set(["pbo"]);

interface CueState {
  event: ASSEvent;
  tokens: ASSToken[];
  style: ASSStyle;
  karaoke: boolean;
  outer: Group;
}

export function loadASS(assText: string, config: ASSConfig = {}): ASSMobject {
  return new ASSMobject(parseASS(assText), config);
}

export class ASSMobject extends Group {
  readonly warnings: string[] = [];
  readonly resX: number;
  readonly resY: number;
  /** Duration in ms: the last event's end time. */
  readonly durationMs: number;
  speed: number;

  private _script: ASSScript;
  private _cues: CueState[] = [];
  private _k: number; // pixel -> world scale
  private _clock = 0;
  private readonly _fontResolver?: (name: string) => string | undefined;
  private readonly _warnedFonts = new Set<string>();

  constructor(script: ASSScript, config: ASSConfig = {}) {
    super();
    this._script = script;
    this.resX = script.info.playResX;
    this.resY = script.info.playResY;
    this.speed = config.speed ?? 1;
    this._fontResolver = config.fontResolver;
    this.durationMs = script.events.reduce((m, e) => (e.isComment ? m : Math.max(m, e.endMs)), 0);

    const w = this.resX || 1;
    const h = this.resY || 1;
    if (config.width != null && config.height != null) {
      this._k = Math.min(config.width / w, config.height / h);
    } else if (config.width != null) {
      this._k = config.width / w;
    } else if (config.height != null) {
      this._k = config.height / h;
    } else {
      this._k = 10 / w;
    }

    this._buildCues();
    this.setTime(0);
  }

  // --- public API ------------------------------------------------------------

  /** Pose every cue at `tMs` -- a pure function of the script. Same tMs in, same world geometry out, in any call order. */
  setTime(tMs: number): this {
    for (const cue of this._cues) {
      const visible = tMs >= cue.event.startMs && tMs < cue.event.endMs;
      if (!visible) {
        if (cue.outer.submobjects.length) cue.outer.submobjects = [];
        continue;
      }
      cue.outer.submobjects = this._renderCue(cue, tMs);
    }
    return this;
  }

  /** Pose at frame `f` (`setTime((f / fps) * 1000)`). */
  setFrame(f: number, fps = 30): this {
    return this.setTime((f / fps) * 1000);
  }

  attachTo(scene: { add(...mobs: Mobject[]): unknown }): this {
    this.addUpdater((_m: Mobject, dt: number) => {
      this._clock += dt * 1000 * this.speed;
      this.setTime(Math.min(this._clock, this.durationMs));
    });
    scene.add(this);
    return this;
  }

  cues(): string[] {
    return this._cues.map((c, i) => {
      const { startMs, endMs, style } = c.event;
      const preview = c.event.text.replace(/\{[^}]*\}/g, "").slice(0, 40);
      return `[${i}] ${fmtMs(startMs)}–${fmtMs(endMs)} Style=${style}: ${preview}`;
    });
  }

  cue(index: number): Mobject | undefined {
    return this._cues[index]?.outer;
  }

  styles(): string[] {
    return Array.from(this._script.styles.keys());
  }

  style(name: string): ASSStyle | undefined {
    return this._script.styles.get(name);
  }

  // --- warnings ----------------------------------------------------------------

  private _warn(msg: string): void {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }

  // --- static structure (decided once) ------------------------------------------

  private _buildCues(): void {
    const dialogue = this._script.events
      .map((event, fileOrder) => ({ event, fileOrder }))
      .filter((e) => !e.event.isComment)
      .sort((a, b) => a.event.layer - b.event.layer || a.fileOrder - b.fileOrder);

    for (const { event } of dialogue) {
      const style = this._script.styles.get(event.style) ?? this._script.styles.get("Default")!;
      const tokens = tokenizeOverrideText(event.text);
      const outer = new Group();
      this._cues.push({ event, tokens, style, karaoke: hasKaraokeTags(tokens), outer });
      this.add(outer);
      this._warnUnsupportedTags(tokens);
    }
  }

  private _warnUnsupportedTags(tokens: ASSToken[]): void {
    for (const tok of tokens) {
      if (tok.type === "tag" && NOT_YET_SUPPORTED_TAGS.has(tok.name)) {
        this._warn(`\\${tok.name} is recognized but not yet implemented -- ignored`);
      }
    }
    if (evalClipRect(tokens).vectorFormPresent) {
      this._warn("\\clip/\\iclip with a vector-drawing shape is not yet implemented -- only the rectangular form is; ignored");
    }
  }

  // --- per-frame geometry (rebuilt from scratch every call) ---------------------

  private _renderCue(cue: CueState, tMs: number): Mobject[] {
    const { event, tokens, style } = cue;
    const lineDurMs = Math.max(1, event.endMs - event.startMs);
    const opacity = evalLineOpacity(tokens, tMs, event.startMs, lineDurMs);
    const runs = resolveLineRuns(tokens, style, this._script.styles, tMs, event.startMs, lineDurMs);

    let mobs = runs.some((r) => r.style.drawScale > 0)
      ? this._renderDrawing(runs, event, style)
      : cue.karaoke
      ? this._renderKaraoke(cue, runs, tMs)
      : this._renderRuns(runs, event, style);

    for (const m of mobs) m.opacity = (m.opacity ?? 1) * opacity;

    const { rect } = evalClipRect(tokens);
    if (rect) mobs = [this._clipMask(mobs, rect)];
    return mobs;
  }

  // World-unit font size a ResolvedRunStyle should actually be measured/rendered
  // at -- ASS font sizes are PlayRes pixels, so this must go through the same
  // pixel->world scale (_k) everywhere a width/height gets measured or a Text
  // mobject gets constructed, or layout math and rendered glyphs will disagree.
  private _worldFontSize(style: Pick<ResolvedRunStyle, "fontSize">): number {
    return style.fontSize * this._k;
  }

  // \bord/\shad/\blur/\be values are PlayRes pixels, but Mobject.strokeWidth/
  // blur()/dropShadow() all live in the "roughly px at 1080p" reference space
  // strokeScale() (src/renderer/CanvasRenderer.ts) later converts to actual
  // output pixels -- NOT world units, despite every other pixel-valued ASS
  // field on this class (_worldFontSize, _worldX/_worldY) going through the
  // world-unit scale `_k`. Scaling these three by `_k` instead (an earlier,
  // uncaught bug in this file) put border/shadow/blur into WORLD-unit-sized
  // numbers a thousandfold too small once strokeScale() then shrank them
  // again -- border invisible, shadow/blur imperceptible even at extreme
  // ASS values. This mirrors lottie_mobject.ts's STROKE_PX_PER_WORLD_UNIT
  // precedent (= 1080/8, the same "reference height" idea) but keyed off the
  // script's own PlayResY instead of a world frame height, since there's no
  // world-unit hop in between for this conversion.
  private _refPx(playResPx: number): number {
    return playResPx * (1080 / (this.resY || 1));
  }

  private _worldX(px: number): number {
    return this._k * (px - this.resX / 2);
  }

  private _worldY(py: number): number {
    return -this._k * (py - this.resY / 2);
  }

  // Uses a straight lerp between the two margin-inset edges (rather than a
  // 3-way ternary on the fraction) specifically because a ternary chain here
  // already produced a real, hard-to-spot bug once (ax===1/ay===1 briefly
  // mislabeled as the CENTER case instead of the right/top case, sending
  // \an2's default center anchor to the right edge -- caught only via an
  // actual rendered still, not the object-graph smoke test).
  private _marginAnchor(event: ASSEvent, style: ASSStyle, alignment: number): [number, number] {
    const [ax, ay] = alignmentAnchorFraction(alignment); // ax: 0=left,0.5=center,1=right; ay: 0=bottom,0.5=middle,1=top
    const mL = event.marginL > 0 ? event.marginL : style.marginL;
    const mR = event.marginR > 0 ? event.marginR : style.marginR;
    const mV = event.marginV > 0 ? event.marginV : style.marginV;
    const pxX = mL + (this.resX - mR - mL) * ax;
    const pxYBottom = this.resY - mV; // ay=0
    const pxYTop = mV; // ay=1
    const pxY = pxYBottom + (pxYTop - pxYBottom) * ay;
    return [this._worldX(pxX), this._worldY(pxY)];
  }

  // Rectangular \clip(x1,y1,x2,y2) / \iclip(...): wrap the cue's content in a
  // CompositeGroup with a Rectangle mask, VERBATIM the same mechanism
  // LottieMobject uses for masks/mattes (a mask VMobject's
  // compositeOperation set to "destination-in"/"destination-out", added
  // alongside the target inside a CompositeGroup) -- no new renderer code.
  private _clipMask(content: Mobject[], rect: ClipRect): Mobject {
    const left = this._worldX(Math.min(rect.x1, rect.x2));
    const right = this._worldX(Math.max(rect.x1, rect.x2));
    const top = this._worldY(Math.min(rect.y1, rect.y2)); // smaller pixel Y -> larger world Y
    const bottom = this._worldY(Math.max(rect.y1, rect.y2));
    const mask = new Rectangle({
      width: Math.max(0, right - left),
      height: Math.max(0, top - bottom),
      point: [(left + right) / 2, (top + bottom) / 2, 0],
      fillColor: "#FFFFFF", fillOpacity: 1, strokeWidth: 0,
    });
    mask.compositeOperation = rect.invert ? "destination-out" : "destination-in";
    return new CompositeGroup(new Group(...content), mask);
  }

  // Left edge (world X) of a `totalW`-wide line so that the horizontal
  // alignment fraction `ax` (0=left, 0.5=center, 1=right, from
  // alignmentAnchorFraction) lands the line correctly relative to anchorX.
  private _lineLeftX(anchorX: number, totalW: number, ax: number): number {
    return anchorX - totalW * ax;
  }

  // Non-karaoke path: greedy word-wrap across styled runs (wrap boundaries
  // are between runs/words only -- wrapping mid-run is a documented v1
  // simplification), then position the whole block per \pos/\move or the
  // default alignment+margin rule.
  private _renderRuns(runs: ResolvedRun[], event: ASSEvent, baseStyle: ASSStyle): Mobject[] {
    if (runs.length === 0) return [];
    const alignment = runs[0].style.alignment;

    // Expand into hard-broken lines of {text, style} words: \N always breaks;
    // \n breaks only under WrapStyle 2 (otherwise treated as a plain space).
    type Word = { text: string; style: ResolvedRunStyle };
    const breakOnLowerN = this._script.info.wrapStyle === 2;
    const lines: Word[][] = [[]];
    for (const run of runs) {
      const normalized = breakOnLowerN ? run.text : run.text.replace(/\\n/g, " ");
      const pieces = normalized.split(/\\N|\\n/);
      pieces.forEach((piece, i) => {
        if (i > 0) lines.push([]);
        for (const word of piece.split(/\s+/)) {
          if (word !== "") lines[lines.length - 1].push({ text: word, style: run.style });
        }
      });
    }

    // Measure-then-position: estimateTextSize is only an APPROXIMATION (its
    // own doc warns it can disagree with a real constructed mobject's width
    // by ~10%+, especially off the default/fallback font) -- close enough
    // for the earlier synthetic-fixture-count check, but not for word
    // spacing, where that error visibly closes the gap between words. Build
    // every word's mobject at the origin first, measure its REAL
    // getWidth()/getHeight(), compute layout from those real numbers, then
    // moveTo() each into its final position.
    // Per-word-size space width, not one shared style-default width: a
    // mid-line \fs/\fscx override changes THAT word's own rendered size, and
    // reusing the line's base style size for the gap after it silently
    // closes the intended space (this bit the earlier \fs90 fixture).
    const spaceWCache = new Map<number, number>();
    const spaceWFor = (worldFs: number): number => {
      const key = Math.round(worldFs * 1000);
      let w = spaceWCache.get(key);
      if (w == null) { w = new Text(" ", { fontSize: worldFs }).getWidth(); spaceWCache.set(key, w); }
      return w;
    };
    const placed = lines.map((line) =>
      line.map((word): Piece => {
        const mob = this._buildRunText(word.text, word.style, [0, 0, 0]), pen = this._pen(mob), w = pen?.advance ?? mob.getWidth();
        return { mob, style: word.style, h: mob.getHeight(), baseline: pen?.baseline ?? 0, start: pen?.start ?? -w / 2, w, gap: spaceWFor(this._worldFontSize(word.style)) * (word.style.scaleX / 100) };
      }),
    );
    return this._placeLines(placed, this._anchor(runs, event, baseStyle), alignment, baseStyle);
  }

  /** The point of a line: its \pos or \move, or the one that its alignment and the margins give. */
  private _anchor(runs: ResolvedRun[], event: ASSEvent, baseStyle: ASSStyle): [number, number] {
    const pos = runs.find((r) => r.style.posOverride)?.style.posOverride;
    return pos ? [this._worldX(pos[0]), this._worldY(pos[1])] : this._marginAnchor(event, baseStyle, runs[0].style.alignment);
  }

  /** Put pieces that were built at the origin in their rows, and the block at its anchor. Then turn what is turned. */
  private _placeLines(lines: Piece[][], anchor: [number, number], alignment: number, baseStyle: ASSStyle): Mobject[] {
    const baseFs = this._worldFontSize({ fontSize: baseStyle.fontSize });
    const inks = lines.map(inkOfLine), heights = inks.map(({ top, bottom }) => (top - bottom) * 1.2 || baseFs * 1.2);
    const [ax, ay] = alignmentAnchorFraction(alignment);
    // The top of the block: the anchor is at its top (ay=1), middle or bottom (ay=0).
    let rowTop = anchor[1] + heights.reduce((a, b) => a + b, 0) * (1 - ay);

    const mobs: Mobject[] = [];
    lines.forEach((line, k) => {
      // The words stand on one line, and the row is in the middle of its place.
      const baselineY = rowTop - heights[k] / 2 - (inks[k].top + inks[k].bottom) / 2;
      const totalW = line.reduce((s, p, i) => s + p.w + (i < line.length - 1 ? p.gap : 0), 0);
      let x = this._lineLeftX(anchor[0], totalW, ax);
      for (const p of line) {
        p.mob.moveTo([x - p.start, baselineY - p.baseline, 0]);
        this._turn(p.mob, p.style, anchor, baselineY);
        mobs.push(p.mob);
        x += p.w + p.gap;
      }
      rowTop -= heights[k];
    });
    return mobs;
  }

  // \p<n> drawing-mode dialogue lines (fansub sign/logo redraws): each
  // drawing run's own (0,0) origin is built at world [0,0,0] first, then
  // shifted to the line's \pos/alignment anchor, and turned about it.
  // A plain-text run mixed into a \p line (rare -- most real content is a
  // drawing run alone) is simply skipped, not rendered as text; that
  // mixed-content case isn't supported at this stage.
  private _renderDrawing(runs: ResolvedRun[], event: ASSEvent, baseStyle: ASSStyle): Mobject[] {
    const mobs: Mobject[] = [];
    for (const run of runs) {
      if (run.style.drawScale <= 0) continue;
      const subpaths = parseDrawingCommands(run.text, run.style.drawScale);
      if (subpaths.length === 0) continue;

      const vm = new VMobject({
        fillColor: run.style.primary, fillOpacity: run.style.primary.a,
        strokeColor: run.style.outline,
        strokeWidth: this._refPx(run.style.borderWidth),
        strokeOpacity: run.style.borderWidth > 0 ? run.style.outline.a : 0,
      });
      // scale by _k (PlayRes px -> world units, same scale every other
      // pixel-valued field on this class uses) and flip Y (ASS drawing
      // space is Y-down like SVG; ecmanim world space is Y-up).
      subpathsToVMobject(vm, subpaths, { scale: this._k, flipY: true });

      if (run.style.blurRadius > 0) vm.blur(this._refPx(run.style.blurRadius));

      let anchorX: number, anchorY: number;
      if (run.style.posOverride) [anchorX, anchorY] = [this._worldX(run.style.posOverride[0]), this._worldY(run.style.posOverride[1])];
      else [anchorX, anchorY] = this._marginAnchor(event, baseStyle, run.style.alignment);
      vm.shift([anchorX, anchorY, 0]);
      this._turn(vm, run.style, [anchorX, anchorY], anchorY);
      mobs.push(vm);
    }
    return mobs;
  }

  // Where the pen starts in a run that was built at the origin, how far it goes, spaces at the ends included, and the
  // height of the baseline. Not for one that is drawn without a vector font: that is placed by its box.
  private _pen(mob: Mobject): { start: number; advance: number; baseline: number } | null {
    const text = mob instanceof Text ? mob : mob.submobjects[0];
    if (!(text instanceof Text) || !text._layoutRecord) return null;
    const [line] = measureText(text).lines, [cx, cy] = mob.getCenter();
    if (line?.advance == null || line.baseline == null || !line.layout.ok) return null;
    return { start: line.layout.rect.x - cx, advance: line.advance, baseline: line.baseline - cy };
  }

  // \frz, \fax and \fay: after the text is in its place, so that a line turns as one. It turns about \org, or else
  // about its anchor (\pos, or where its alignment puts it), and leans on its own baseline.
  private _turn(mob: Mobject, style: ResolvedRunStyle, anchor: [number, number], baselineY: number): void {
    const org = style.orgOverride && [this._worldX(style.orgOverride[0]), this._worldY(style.orgOverride[1]), 0];
    if (style.shearX || style.shearY) mob.applyMatrix([[1, style.shearX], [style.shearY, 1]], { aboutPoint: org ?? [anchor[0], baselineY, 0] });
    if (style.angle) mob.rotate((style.angle * Math.PI) / 180, { aboutPoint: org ?? [...anchor, 0] });
  }

  private _buildRunText(text: string, style: ResolvedRunStyle, at: number[]): Mobject {
    const font = this._resolveFont(style.fontName);
    // NOTE: Text's constructor `weight`/`slant` fields are stored but never
    // actually applied to glyph outlines (confirmed by reading
    // text_shaping.ts/buildGlyphRun -- neither is referenced there at all).
    // Bold/italic only have a visible effect through the t2w/t2s SUBSTRING
    // MAPS (stroke-based bold emulation, shear-based italic emulation) --
    // route through those instead, mapping the run's own text to itself.
    // Known interaction: t2w's bold emulation unconditionally sets each
    // glyph's strokeColor to its fillColor, so a run with BOTH \b1 and a
    // custom \3c outline color will show the bold-emulation color, not the
    // custom outline color -- a real but narrow v1 approximation inherited
    // from how Text itself emulates bold without a real bold font face.
    const t = new Text(text, {
      fontSize: this._worldFontSize(style),
      ...(font ? { font } : {}),
      ...(style.bold ? { t2w: { [text]: "bold" } } : {}),
      ...(style.italic ? { t2s: { [text]: "italic" } } : {}),
      fillColor: style.primary,
      fillOpacity: style.primary.a,
      strokeColor: style.outline,
      strokeWidth: this._refPx(style.borderWidth),
      strokeOpacity: style.borderWidth > 0 ? style.outline.a : 0,
      align: "center",
      point: at,
    });
    if (style.scaleX !== 100) t.stretch(style.scaleX / 100, 0);
    if (style.scaleY !== 100) t.stretch(style.scaleY / 100, 1);
    if (style.shadowDepth > 0) {
      t.dropShadow({ color: style.back, offsetX: this._refPx(style.shadowDepth), offsetY: -this._refPx(style.shadowDepth) });
    }
    if (style.blurRadius > 0) t.blur(this._refPx(style.blurRadius));
    if (!style.underline && !style.strikeOut) return t;

    const w = t.getWidth();
    const h = t.getHeight();
    const deco = new Rectangle({
      width: w,
      height: Math.max(0.002, this._worldFontSize(style) * 0.05),
      fillColor: style.primary,
      fillOpacity: style.primary.a,
      strokeWidth: 0,
      point: [at[0], at[1] + (style.underline ? -h * 0.45 : 0), 0],
    });
    return new Group(t, deco);
  }

  private _resolveFont(styleFontName: string): string | undefined {
    const resolved = this._fontResolver?.(styleFontName);
    if (resolved) return resolved;
    if (!this._warnedFonts.has(styleFontName)) {
      this._warnedFonts.add(styleFontName);
      this._warn(`font "${styleFontName}" not resolved -- falling back to the default font`);
    }
    return undefined;
  }

  // Karaoke path: one Text per syllable, active/inactive color swaps
  // INSTANTLY at the syllable boundary (a true step function, per \k's spec
  // -- NOT eased like WordCaptionTrack's TikTok-style pop, which this
  // deliberately doesn't reuse for that reason even though the underlying
  // coloring pattern is the same shape).
  //
  // The text runs of the line, each with the syllable it belongs to. Text before the first \k belongs to none, and has
  // its color from the start. Real karaoke syllables carry their own spaces ("{\k30}one {\k40}two"), and a word that
  // is split ("{\k50}ka{\k50}ra") has none on purpose, so the pieces follow each other without a gap.
  //
  // \k and \ko change the color when the syllable begins (for \ko, which is rare, the outline alone is not swept).
  // \kf and \K sweep: the text in the secondary color, and over it the text in the primary one, cut by a mask.
  private _renderKaraoke(cue: CueState, runs: ResolvedRun[], tMs: number): Mobject[] {
    const syllables = extractKaraokeSyllables(cue.tokens);
    const { index: activeIndex, fraction } = evalKaraoke(syllables, tMs, cue.event.startMs);
    const breaks = this._script.info.wrapStyle === 2 ? /\\[Nn]/ : /\\N/;

    const lines: Array<Array<{ text: string; style: ResolvedRunStyle; syllable: number }>> = [[]];
    let syllable = -1, next = 0;
    for (const tok of cue.tokens) {
      if (tok.type === "tag") { if (isKaraokeTag(tok.name)) syllable++; continue; }
      if (!tok.text) continue;
      const { style } = runs[next++];
      tok.text.split(breaks).forEach((text, i) => {
        if (i > 0) lines.push([]);
        if (text) lines[lines.length - 1].push({ text: text.replace(/\\n/g, " "), style, syllable });
      });
    }
    // The spaces at the ends of a line do not count.
    for (const line of lines) {
      while (line.length && !line[0].text.trim()) line.shift();
      while (line.length && !line[line.length - 1].text.trim()) line.pop();
      if (line.length) { line[0].text = line[0].text.trimStart(); line[line.length - 1].text = line[line.length - 1].text.trimEnd(); }
    }

    // A syllable can have several pieces: the sweep goes over them in turn.
    let sweep = fraction >= 1 ? Infinity : lines.flat().filter((p) => p.syllable === activeIndex).reduce((w, p) => w + this._buildRunText(p.text, p.style, [0, 0, 0]).getWidth(), 0) * fraction;
    const placed = lines.map((line) => line.map(({ text, style, syllable: i }): Piece => {
      const sung = this._buildRunText(text, i <= activeIndex ? style : { ...style, primary: style.secondary }, [0, 0, 0]);
      const pen = this._pen(sung), w = sung.getWidth(), h = sung.getHeight();
      const at = { style, h, baseline: pen?.baseline ?? 0, start: pen?.start ?? -w / 2, w: pen?.advance ?? w, gap: 0 };
      if (i < 0 || i !== activeIndex || syllables[i].kind !== "kf") return { ...at, mob: sung };
      const done = Math.max(0, Math.min(w, sweep));
      sweep -= w;
      if (done >= w) return { ...at, mob: sung };
      const base = this._buildRunText(text, { ...style, primary: style.secondary }, [0, 0, 0]);
      if (done <= 0) return { ...at, mob: base };
      const mask = new Rectangle({ width: done, height: h * 1.5, point: [-w / 2 + done / 2, 0, 0], fillColor: "#FFFFFF", fillOpacity: 1, strokeWidth: 0 });
      mask.compositeOperation = "destination-in";
      return { ...at, mob: new Group(base, new CompositeGroup(sung, mask)) };
    }));
    return this._placeLines(placed, this._anchor(runs, cue.event, cue.style), runs[0].style.alignment, cue.style);
  }
}

/** A word or syllable that was built at the origin. `start` is where its pen starts, from its middle; `gap` the space after it. */
interface Piece { mob: Mobject; style: ResolvedRunStyle; h: number; baseline: number; start: number; w: number; gap: number }

/** How far the pieces of a line go above and below its baseline. `baseline` counts from the middle of a piece, `h` is its height. */
function inkOfLine(line: Array<{ h: number; baseline: number }>): { top: number; bottom: number } {
  return line.length ? { top: Math.max(...line.map((p) => p.h / 2 - p.baseline)), bottom: Math.min(...line.map((p) => -p.h / 2 - p.baseline)) } : { top: 0, bottom: 0 };
}

function fmtMs(ms: number): string {
  const totalCs = Math.round(ms / 10);
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}
