// A second render backend that walks the same mobjects[] tree the
// CanvasRenderer walks and emits an SVG document (one per frame) instead of
// drawing to a canvas. This yields resolution-independent, tiny, editable
// vector output, matching what manim's Cairo backend can emit.
//
// Geometry mirrors CanvasRenderer exactly: every world point is projected
// through `camera.toPixel`, the mobject tree is flattened + sorted in the same
// painter's order, and stroke widths are scaled by `camera.strokeScale()`.
//
// Isomorphic: no node-only imports. Importable in Node and the browser.

import { drawing, partsDrawn } from "../core/drawn_parts.ts";
import { partialBezier } from "../core/math/bezier.ts";
import { logMessage } from "../core/log.ts";
import { isCutAway, visiblePart } from "./solid_look.ts";
import { drawFlat, highlightPlaces } from "./fixed_with.ts";
import { Color } from "../core/color.ts";
import { radialGradientMatrix } from "../mobject/VMobject.ts";
import { closesCorners, comesBack, dashInPixels, drawnMiterLimit, newDashBudget } from "../core/stroke_dash.ts";
import type { Camera } from "./CanvasRenderer.ts";
import type { Mobject } from "../mobject/Mobject.ts";

export interface SVGRenderOptions {
  /** Decimal places for coordinates, default 2. */
  precision?: number;
  /** Fill a background <rect>; default null = transparent. */
  background?: string | null;
}

// Resolve a mobject color-ish field to a CSS rgb/rgba string. Mirrors
// CanvasRenderer's use of `color.toRGBAString(alpha)` when present, else falls
// back to Color.parse. Returns "none" for a null/undefined color.
function colorToCss(color: any, alpha: number): string {
  if (color == null) return "none";
  if (typeof color.toRGBAString === "function") return color.toRGBAString(alpha);
  return Color.parse(color).toRGBAString(alpha);
}

// Escape text destined for SVG element content / attribute values.
function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Average of a point list — a cheap mobject center for 3D depth sorting.
function centroid(points: number[][]): number[] {
  let x = 0, y = 0, z = 0;
  for (const p of points) { x += p[0]; y += p[1]; z += (p[2] ?? 0); }
  const n = points.length || 1;
  return [x / n, y / n, z / n];
}

export class SVGRenderer {
  camera: Camera;
  precision: number;
  background: string | null;
  // What the camera had at first. When a scene gives it another one, that is drawn.
  private _firstBackground: unknown;
  // Per-renderToString-call gradient <defs>, so a gradient-filled VMobject
  // (mob.gradientColors, set e.g. by SVGMobject's <linearGradient> import or
  // VMobject.setColorByGradient) doesn't silently flatten to a solid color
  // on this export path -- mirrors CanvasRenderer._buildGradient's
  // bounding-box + sheenDirection approach, emitted as real SVG markup.
  private _gradientDefs: string[] = [];
  // Mobjects (or preset owners) already warned about for unsupported particles.
  private _warnedParticles = new WeakSet<object>();
  private _warnedShaderTypes = new Set<string>();
  private _gradientCounter = 0;
  // Per-renderToString-call effect <filter> defs, same lifecycle as gradients.
  private _filterDefs: string[] = [];
  private _filterCounter = 0;

  constructor(camera: Camera, opts: SVGRenderOptions = {}) {
    this.camera = camera;
    this.precision = opts.precision ?? 2;
    this.background = opts.background ?? null;
    this._firstBackground = camera?.background;
  }

  // Register a <linearGradient> def for `mob` (if it carries gradientColors)
  // and return its `url(#id)` fill reference, or null if not gradient-filled.
  private gradientFillRef(mob: any): string | null {
    const colors: any[] = mob.gradientColors;
    if (!colors || colors.length === 0) return null;
    const { camera } = this;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of mob.points) {
      const [x, y] = camera.toPixel(p);
      minx = Math.min(minx, x); miny = Math.min(miny, y);
      maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    }
    if (!isFinite(minx)) return null;
    if (mob.gradientShape) {
      const id = `grad${this._gradientCounter++}`;
      const { focus, offsets } = mob.gradientShape;
      const short = (v: number): string => String(Number(v.toPrecision(6)));
      const stops = colors.map((c, i) =>
        `<stop offset="${short(offsets[i] ?? 1)}" stop-color="${colorToCss(c, 1)}"${(c.a ?? 1) < 1 ? ` stop-opacity="${short(c.a)}"` : ""}/>`).join("");
      this._gradientDefs.push(
        `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" fx="${short(focus[0])}" fy="${short(focus[1])}" ` +
        `gradientTransform="matrix(${radialGradientMatrix(mob.gradientShape, minx, miny, maxx, maxy).map(short).join(" ")})">${stops}</radialGradient>`,
      );
      return `url(#${id})`;
    }
    const dir = mob.sheenDirection ?? [-1, 1, 0];
    const dx = dir[0];
    const dy = -(dir[1] ?? 0); // world y-up -> pixel y-down, mirroring CanvasRenderer
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    const hw = (maxx - minx) / 2 || 1, hh = (maxy - miny) / 2 || 1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const id = `grad${this._gradientCounter++}`;
    const n = colors.length;
    const stops = colors
      .map((c, i) => `<stop offset="${this.n(n === 1 ? 0 : i / (n - 1))}" stop-color="${colorToCss(c, 1)}"/>`)
      .join("");
    this._gradientDefs.push(
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
      `x1="${this.n(cx - ux * hw)}" y1="${this.n(cy - uy * hh)}" ` +
      `x2="${this.n(cx + ux * hw)}" y2="${this.n(cy + uy * hh)}">${stops}</linearGradient>`,
    );
    return `url(#${id})`;
  }

  // Round a number to `precision` decimals, stripping a trailing ".00". Guards
  // against NaN/Infinity so they never reach the output string.
  private n(v: number): string {
    if (!Number.isFinite(v)) v = 0;
    const p = this.precision;
    const r = Number(v.toFixed(p));
    // Number(...).toString() trims trailing zeros and avoids "-0".
    return (Object.is(r, -0) ? 0 : r).toString();
  }

  // Render the current scene state to a complete standalone SVG document.
  renderToString(mobjects: any[]): string { return drawing(mobjects, () => this._renderToString(mobjects)); }

  private _renderToString(mobjects: any[]): string {
    // Sync the viewport to an animatable camera frame (no-op when unset).
    this.camera.preRender?.();
    const { camera } = this;
    const W = camera.pixelWidth;
    const H = camera.pixelHeight;

    this._dashBudget = newDashBudget();
    this._gradientDefs = [];
    this._gradientCounter = 0;
    this._filterDefs = [];
    this._filterCounter = 0;

    const body: string[] = [];
    const background = camera.background !== this._firstBackground ? camera.background : this.background;
    if (background != null) {
      body.push(
        `<rect x="0" y="0" width="${this.n(W)}" height="${this.n(H)}" fill="${escapeXml(String(background))}"/>`,
      );
    }

    // Painter's order: flatten the tree, sort by zIndex (then depth, then
    // sequence) exactly like CanvasRenderer.renderMobjects. With a 3D camera we
    // still project every point via toPixel (documented vector approximation;
    // no per-pixel z-buffer in vector mode) and break ties by painter depth.
    const camera3d = typeof (camera as any).projectionDepth === "function" ? camera : null;
    const flat: Array<{ mob: any; z: number; depth: number; seq: number }> = [];
    // What a 3D scene keeps flat on the screen comes last, in the order of the tree, as in CanvasRenderer.
    const fixed: Array<{ mob: any; label: any }> = [], about = camera3d && highlightPlaces(mobjects);
    let seq = 0;
    const collect = (m: any, inheritedZ: number, inFrame: boolean, outer: any) => {
      const z = m.zIndex ?? inheritedZ, place = about?.get(m);
      const frame = inFrame || !!m._fixedInFrame || !!place?.frame, label = outer ?? place?.label ?? (m._fixedOrientation ? m : null);
      if (m._isShader) {
        // A ShaderMobject needs a GPU: nothing is written for it. Warn once per type.
        const type = m.constructor?.name ?? "ShaderMobject";
        if (!this._warnedShaderTypes.has(type)) {
          this._warnedShaderTypes.add(type);
          logMessage("WARNING",
            `[ecmanim] SVGRenderer: ${type} is not supported and will not render ` +
            "(a ShaderMobject needs a GPU backend; see docs/renderers.md).",
          );
        }
      } else if (m.points && m.points.length && camera3d && (frame || label)) {
        fixed.push({ mob: m, label: frame ? null : label });
      } else if (m.points && m.points.length) {
        const depth = camera3d ? (camera3d as any).projectionDepth(centroid(m.points)) : 0;
        flat.push({ mob: m, z, depth, seq: seq++ });
      }
      for (const s of partsDrawn(m)) collect(s, z, frame, label);
    };
    for (const m of mobjects) collect(m, 0, false, null);
    flat.sort((a, b) => (a.z - b.z) || (a.depth - b.depth) || (a.seq - b.seq));

    const centers = new Map<any, number[]>();
    for (const { label } of fixed) if (label && !centers.has(label)) centers.set(label, label.getCenter());
    for (const { mob, label } of [...flat.map(({ mob }) => ({ mob, label: undefined })), ...fixed]) {
      let el: string | null = null;
      if (mob._isParticles) {
        // Particles are Canvas-2D-tier: SVG has no per-particle output. Warn
        // once per mobject (once per preset for Aura/Explosion/Smoke/Beam).
        const key = mob._presetOwner ?? mob;
        if (!this._warnedParticles.has(key)) {
          this._warnedParticles.add(key);
          logMessage("WARNING",
            `[ecmanim] SVGRenderer: ${key === mob ? "ParticleSystem" : key.constructor?.name ?? "particle preset"} ` +
            "is not supported and will not render (particles, blend modes and soft/star materials are Canvas-2D only; " +
            "see docs/particles.md). Use the Canvas-2D backend.",
          );
        }
      }
      try {
        const draw = (): string | null => mob._isText ? this.drawText(mob) : mob._isImage ? this.drawImage(mob)
          : mob._isDotCloud ? this.drawDotCloud(mob) : this.drawVMobject(mob);
        el = label === undefined ? draw() : drawFlat(camera, label && centers.get(label)!, () => {
          const flatEl = draw();
          return flatEl && !label && mob._clipPlanes?.length ? this._clipped(flatEl, mob, false) : flatEl; // as CanvasRenderer does
        });
      } catch {
        // Never throw on a single mobject — skip it and continue.
        el = null;
      }
      // Per-mobject effects: wrap the element (which may be several paths,
      // e.g. fill + partial stroke) in one filtered <g> -- native SVG
      // filters are the idiomatic route, mirroring the gradient-defs pattern.
      if (el && mob.effects?.length) {
        const ref = this.filterRef(mob.effects, mob);
        if (ref) el = `<g filter="${ref}">${el}</g>`;
      }
      if (el && label === undefined && mob._clipPlanes?.length) el = this._clipped(el, mob, !!camera3d);
      if (el) body.push(el);
    }

    // Camera-level frame grading: one filtered <g> around the whole body
    // (background included), then vignette as a trailing radial-gradient rect.
    let bodyStr = body.join("");
    const frameFx = (camera as any).frameEffects as any[] | undefined;
    if (frameFx?.length) {
      const gradable = frameFx.filter((e) => e.type !== "vignette");
      const ref = gradable.length ? this.filterRef(gradable, {}) : null;
      if (ref) bodyStr = `<g filter="${ref}">${bodyStr}</g>`;
      for (const e of frameFx) {
        if (e.type === "vignette" && e.strength > 0) {
          const col = Color.parse(e.color ?? "#000000");
          const id = `fxvig${this._filterCounter++}`;
          this._filterDefs.push(
            `<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.72">` +
            `<stop offset="45%" stop-color="${col.toHex()}" stop-opacity="0"/>` +
            `<stop offset="100%" stop-color="${col.toHex()}" stop-opacity="${this.n(Math.max(0, Math.min(1, e.strength)))}"/>` +
            `</radialGradient>`,
          );
          bodyStr += `<rect x="0" y="0" width="${this.n(W)}" height="${this.n(H)}" fill="url(#${id})"/>`;
        }
      }
    }

    const allDefs = [...this._gradientDefs, ...this._filterDefs];
    const defs = allDefs.length ? `<defs>${allDefs.join("")}</defs>` : "";
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.n(W)}" height="${this.n(H)}" ` +
      `viewBox="0 0 ${this.n(W)} ${this.n(H)}">` +
      defs +
      bodyStr +
      `</svg>`
    );
  }

  /** Only what the clip planes keep. Under a 3D camera a shape is kept or left out as a whole, by its center. */
  private _clipped(el: string, mob: any, deep: boolean): string | null {
    if (deep) return !mob._isDotCloud && isCutAway(mob._clipPlanes, centroid(mob.points)) ? null : el;
    const part = visiblePart(this.camera, mob._clipPlanes);
    if (!part.length) return null;
    const points = part.map((p) => this.camera.toPixel(p).map((v) => this.n(v)).join(",")).join(" ");
    const id = `clip${this._filterCounter++}`;
    this._filterDefs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><polygon points="${points}"/></clipPath>`);
    return `<g clip-path="url(#${id})">${el}</g>`;
  }

  // Build (and register in <defs>) a native SVG <filter> for an effect list,
  // returning the url(#id) reference. Mirrors gradientFillRef's side-effect
  // pattern. color-interpolation-filters="sRGB" keeps results matching the
  // canvas path, which filters in sRGB. Filter region is generous (-40%/180%)
  // so blur/glow spill isn't clipped for typical radii.
  private filterRef(effects: any[], mob: any): string | null {
    const scale = this.camera.strokeScale();
    const prims: string[] = [];
    for (const e of effects) {
      if (e.type === "blur" && e.radius > 0) {
        prims.push(`<feGaussianBlur stdDeviation="${this.n(e.radius * scale)}"/>`);
      } else if (e.type === "shadow") {
        const col = Color.parse(e.color ?? "#000000");
        prims.push(
          `<feDropShadow dx="${this.n((e.offsetX ?? 0) * scale)}" dy="${this.n((e.offsetY ?? 0) * scale)}" ` +
          `stdDeviation="${this.n(e.blur * scale)}" flood-color="${col.toHex()}" flood-opacity="${this.n(col.a ?? 1)}"/>`,
        );
      } else if (e.type === "glow") {
        const strength = Math.max(1, Math.min(4, Math.round(e.strength ?? 2)));
        const col = Color.parse(e.color ?? mob.strokeColor ?? mob.fillColor ?? "#ffffff");
        for (let i = 0; i < strength; i++) {
          prims.push(
            `<feDropShadow dx="0" dy="0" stdDeviation="${this.n(e.radius * scale)}" ` +
            `flood-color="${col.toHex()}" flood-opacity="1"/>`,
          );
        }
      } else if (e.type === "colorAdjust") {
        if (e.saturate != null && e.saturate !== 1) {
          prims.push(`<feColorMatrix type="saturate" values="${this.n(e.saturate)}"/>`);
        }
        if (e.grayscale != null && e.grayscale !== 0) {
          // grayscale(g) == saturate(1 - g) per the CSS filter spec.
          prims.push(`<feColorMatrix type="saturate" values="${this.n(1 - Math.max(0, Math.min(1, e.grayscale)))}"/>`);
        }
        if (e.hueRotate != null && e.hueRotate !== 0) {
          prims.push(`<feColorMatrix type="hueRotate" values="${this.n(e.hueRotate)}"/>`);
        }
        if ((e.brightness != null && e.brightness !== 1) || (e.contrast != null && e.contrast !== 1)) {
          // CSS-filter-spec linear transfer: brightness = slope b; contrast =
          // slope c with intercept (1-c)/2. Composed: slope b*c, intercept
          // applied after brightness.
          const b = e.brightness ?? 1;
          const c = e.contrast ?? 1;
          const slope = b * c;
          const intercept = (1 - c) / 2;
          const fn = `<feFuncR type="linear" slope="${this.n(slope)}" intercept="${this.n(intercept)}"/>` +
            `<feFuncG type="linear" slope="${this.n(slope)}" intercept="${this.n(intercept)}"/>` +
            `<feFuncB type="linear" slope="${this.n(slope)}" intercept="${this.n(intercept)}"/>`;
          prims.push(`<feComponentTransfer>${fn}</feComponentTransfer>`);
        }
      } else if (e.type === "noise" && e.amount > 0) {
        // Best-effort: feTurbulence's fractal character differs from the
        // canvas path's uniform tile -- acceptable variance, documented.
        prims.push(
          `<feTurbulence type="fractalNoise" baseFrequency="0.9" seed="${this.n(e.seed ?? 0)}" result="fxnoise"/>` +
          `<feComposite operator="in" in="fxnoise" in2="SourceGraphic" result="fxnoiseclip"/>` +
          `<feComponentTransfer in="fxnoiseclip" result="fxnoisefade">` +
          `<feFuncA type="linear" slope="${this.n(Math.max(0, Math.min(1, e.amount)))}"/>` +
          `</feComponentTransfer>` +
          `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="fxnoisefade"/></feMerge>`,
        );
      }
    }
    if (!prims.length) return null;
    const id = `fx${this._filterCounter++}`;
    this._filterDefs.push(
      `<filter id="${id}" x="-40%" y="-40%" width="180%" height="180%" ` +
      `color-interpolation-filters="sRGB">${prims.join("")}</filter>`,
    );
    return `url(#${id})`;
  }

  /** SceneRenderer-shaped alias for renderToString(), satisfying the shared
   *  interface in scene_renderer.ts. Purely delegating -- renderToString()
   *  remains the primary, unchanged public method. */
  renderFrame(mobjects: Mobject[]): string {
    return this.renderToString(mobjects);
  }

  // Build SVG path data for a VMobject, honoring strokeEnd (proportion) and
  // strokeStart (startProportion) using partialBezier — mirrors
  // CanvasRenderer.tracePath exactly.
  private tracePathData(mob: any, proportion = 1, startProportion = 0, close = false): string {
    const { camera } = this;
    const subpaths: number[][][] = mob.getSubpaths ? mob.getSubpaths() : [];
    const totalCurves = subpaths.reduce(
      (n, sp) => n + Math.max(0, Math.floor((sp.length - 1) / 3)),
      0,
    );
    const drawCurves = totalCurves * Math.max(0, Math.min(1, proportion));
    const skipCurves = totalCurves * Math.max(0, Math.min(1, startProportion));
    let drawn = 0;
    let penDown = false;
    const out: string[] = [];

    for (const [index, sp] of subpaths.entries()) {
      const nc = Math.floor((sp.length - 1) / 3);
      if (nc < 1) continue;
      if (drawn >= drawCurves) break;
      penDown = false;
      for (let i = 0; i < nc; i++) {
        if (drawn >= drawCurves) break;
        if (drawn + 1 <= skipCurves) {
          drawn += 1;
          continue;
        }
        let a = sp[3 * i], c1 = sp[3 * i + 1], c2 = sp[3 * i + 2], b = sp[3 * i + 3];
        const t0 = Math.max(0, skipCurves - drawn);
        const t1 = Math.min(1, drawCurves - drawn);
        if (t0 > 0 || t1 < 1) {
          [a, c1, c2, b] = partialBezier(a, c1, c2, b, t0, t1);
        }
        if (!penDown || t0 > 0) {
          const [sx, sy] = camera.toPixel(a);
          out.push(`M${this.n(sx)} ${this.n(sy)}`);
          penDown = true;
        }
        const p1 = camera.toPixel(c1);
        const p2 = camera.toPixel(c2);
        const p3 = camera.toPixel(b);
        out.push(
          `C${this.n(p1[0])} ${this.n(p1[1])} ${this.n(p2[0])} ${this.n(p2[1])} ` +
          `${this.n(p3[0])} ${this.n(p3[1])}`,
        );
        drawn += 1;
      }
      if (close && comesBack(mob, sp, index, subpaths.length)) out.push("Z");
    }
    return out.join("");
  }

  // Emit an SVG <path> for a VMobject. Mirrors drawVMobject's style reads and
  // maps them to SVG paint attributes.
  // A DotCloud (src/mobject/dot_cloud.ts): one <circle> per dot inside one <g>.
  // The group carries the fill when every dot shares it.
  drawDotCloud(mob: any): string | null {
    const dots: Array<{ x: number; y: number; r: number; color: Color; alpha: number }> = mob._projectDots(this.camera);
    if (!dots.length) return null;
    // One gradient for each color, sized by the circle it fills.
    const gradients = new Map<string, string>();
    const paint = (d: { color: Color; alpha: number }) => {
      const gradient = mob._dotGradient(d.color, d.alpha);
      if (!gradient) return flat(d);
      const key = `${d.color.toHex()} ${d.alpha}`;
      if (!gradients.has(key)) {
        const id = `dot${this._gradientCounter++}`;
        gradients.set(key, id);
        const [x, y] = gradient.at;
        const stops = gradient.stops.map((s: { offset: number; color: Color; alpha: number }) =>
          `<stop offset="${s.offset}" stop-color="${s.color.toHex()}"${s.alpha < 1 ? ` stop-opacity="${Number(s.alpha.toPrecision(3))}"` : ""}/>`);
        this._gradientDefs.push(`<radialGradient id="${id}"${x || y ? ` cx="${this.n(0.5 + x / 2)}" cy="${this.n(0.5 + y / 2)}" r="${this.n(gradient.radius / 2)}"` : ""}>${stops.join("")}</radialGradient>`);
      }
      return `fill="url(#${gradients.get(key)})"`;
    };
    const flat = (d: { color: Color; alpha: number }) =>
      `fill="${d.color.toHex()}"` + (d.alpha < 1 ? ` fill-opacity="${this.n(d.alpha)}"` : "");
    const shared = paint(dots[0]);
    const uniform = dots.every((d) => paint(d) === shared);
    const circles = dots.map((d) =>
      `<circle cx="${this.n(d.x)}" cy="${this.n(d.y)}" r="${this.n(d.r)}"${uniform ? "" : " " + paint(d)}/>`);
    return `<g${uniform ? " " + shared : ""}>${circles.join("")}</g>`;
  }

  // What the frame has left for dashed strokes, see stroke_dash.ts.
  private _dashBudget = newDashBudget();

  // Three digits for a share: two decimals would hide a very faint line.
  private strokeAlpha(alpha: number, share: number): string {
    return share < 1 ? String(Number((alpha * share).toPrecision(3))) : this.n(alpha);
  }

  // Attributes for a stroke's dashes and miter limit, "" when it has neither,
  // and how much of its opacity it keeps (dashes too fine to be drawn).
  private strokeExtras(mob: any, width: number, startProportion = 0): { extras: string; share: number } {
    const { camera } = this;
    const dash = mob.strokeDash
      ? dashInPixels(mob, { project: (p) => camera.toPixel(p), width: camera.pixelWidth, height: camera.pixelHeight, budget: this._dashBudget }, width * camera.strokeScale(), startProportion)
      : null;
    let out = "";
    const miterLimit = drawnMiterLimit(mob);
    if (miterLimit) out += ` stroke-miterlimit="${this.n(miterLimit)}"`;
    if (dash && "lengths" in dash) {
      out += ` stroke-dasharray="${dash.lengths.map((v) => this.n(v)).join(" ")}"`;
      if (dash.offset) out += ` stroke-dashoffset="${this.n(dash.offset)}"`;
    }
    return { extras: out, share: dash && "share" in dash ? dash.share : 1 };
  }

  drawVMobject(mob: any): string | null {
    if (!mob.points || mob.points.length === 0) return null;

    const proportion = mob.strokeEnd ?? 1;
    const startProportion = mob.strokeStart ?? 0;
    const opacity = mob.opacity ?? 1;
    const lineJoin = mob.lineJoin ?? "round";
    const lineCap = mob.lineCap ?? "round";
    const fillRule = mob.fillRule === "evenodd" ? "evenodd" : "nonzero";

    // Fill is only meaningful when the whole path is present (mirrors Canvas:
    // fill draws with proportion 1 only when strokeEnd >= 1).
    const fillOpacity = mob.fillOpacity ?? 0;
    const hasFill = fillOpacity > 0 && proportion >= 1;

    const strokeOpacity = mob.strokeOpacity ?? 1;
    const strokeWidth = mob.strokeWidth ?? 0;
    const hasStroke = strokeWidth > 0 && strokeOpacity > 0;

    if (!hasFill && !hasStroke) return null;

    // Fill uses the full path; stroke uses the (possibly partial) path. When
    // both are present with the same proportion they share one <path>; when the
    // stroke is truncated we emit a separate stroked path so the fill stays
    // whole (matching Canvas, which fills at 1 and strokes at proportion).
    // NOTE: build `attrs` only inside the branch that actually returns it --
    // gradientFillRef() has a side effect (registers a <defs> entry), so
    // computing it here unconditionally and then falling through to the
    // "otherwise" block below (which computes its own fill paint) would
    // register a duplicate, unused gradient def and use the wrong one.
    if (hasStroke && proportion >= 1 && startProportion <= 0) {
      // Single path carries both fill and stroke.
      const attrs: string[] = [];
      if (hasFill) {
        const fillPaint = this.gradientFillRef(mob) ?? colorToCss(mob.fillColor, 1);
        attrs.push(`fill="${fillPaint}"`);
        attrs.push(`fill-opacity="${this.n(fillOpacity * opacity)}"`);
        attrs.push(`fill-rule="${fillRule}"`);
      } else {
        attrs.push(`fill="none"`);
      }
      const { extras, share } = this.strokeExtras(mob, strokeWidth);
      attrs.push(`stroke="${colorToCss(mob.strokeColor, 1)}"`);
      attrs.push(`stroke-width="${this.n(strokeWidth * this.camera.strokeScale())}"`);
      attrs.push(`stroke-opacity="${this.strokeAlpha(strokeOpacity * opacity, share)}"`);
      attrs.push(`stroke-linejoin="${escapeXml(lineJoin)}"`);
      attrs.push(`stroke-linecap="${escapeXml(lineCap)}"${extras}`);
      const d = this.tracePathData(mob, 1, 0, closesCorners(mob, 1, 0));
      if (!d) return null;
      return `<path ${attrs.join(" ")} d="${d}"/>`;
    }

    // Otherwise: fill path (whole) then, if any, a truncated stroke path.
    const parts: string[] = [];
    if (hasFill) {
      const dFill = this.tracePathData(mob, 1);
      if (dFill) {
        const fillPaint = this.gradientFillRef(mob) ?? colorToCss(mob.fillColor, 1);
        parts.push(
          `<path fill="${fillPaint}" ` +
          `fill-opacity="${this.n(fillOpacity * opacity)}" fill-rule="${fillRule}" ` +
          `stroke="none" d="${dFill}"/>`,
        );
      }
    }
    if (hasStroke) {
      const dStroke = this.tracePathData(mob, proportion, startProportion);
      if (dStroke) {
        const { extras, share } = this.strokeExtras(mob, strokeWidth, startProportion);
        parts.push(
          `<path fill="none" ` +
          `stroke="${colorToCss(mob.strokeColor, 1)}" ` +
          `stroke-width="${this.n(strokeWidth * this.camera.strokeScale())}" ` +
          `stroke-opacity="${this.strokeAlpha(strokeOpacity * opacity, share)}" ` +
          `stroke-linejoin="${escapeXml(lineJoin)}" ` +
          `stroke-linecap="${escapeXml(lineCap)}"${extras} d="${dStroke}"/>`,
        );
      }
    }
    return parts.length ? parts.join("") : null;
  }

  // Emit an SVG <text> (one <tspan> per line) for a raster Text mobject.
  // Mirrors drawText's font sizing, family, weight, slant, fill, alignment and
  // anchor math.
  drawText(mob: any): string | null {
    const { camera } = this;
    const alpha = (mob.fillOpacity ?? 1) * (mob.opacity ?? 1);
    if (alpha <= 0) return null;

    const box = mob.getBoundingBox();
    const center = mob.getCenter();
    const fontHeightWorld = mob.currentFontHeight();
    const fontPx = (fontHeightWorld / camera.frameHeight) * camera.pixelHeight;
    const lines = String(mob.text ?? "").split("\n");
    const lineStepPx = fontPx * 1.2;

    const anchor = mob.align === "left" ? "start" : mob.align === "right" ? "end" : "middle";
    const anchorX = mob.align === "left" ? box.min[0] : mob.align === "right" ? box.max[0] : center[0];
    const [cx] = camera.toPixel([anchorX, 0, 0]);
    const [, cyTop] = camera.toPixel([0, box.max[1], 0]);

    const fill = colorToCss(mob.fillColor, alpha);
    const fontStyle = mob.slant === "italic" ? "italic" : "normal";
    const fontWeight = mob.weight ?? "normal";
    const fontFamily = mob.font ?? "sans-serif";

    const tspans = lines
      .map((line: string, i: number) => {
        const y = cyTop + lineStepPx * (i + 0.5);
        return `<tspan x="${this.n(cx)}" y="${this.n(y)}">${escapeXml(line)}</tspan>`;
      })
      .join("");

    return (
      `<text text-anchor="${anchor}" dominant-baseline="middle" ` +
      `font-family="${escapeXml(fontFamily)}" font-size="${this.n(fontPx)}" ` +
      `font-weight="${escapeXml(String(fontWeight))}" font-style="${fontStyle}" ` +
      `fill="${fill}">${tspans}</text>`
    );
  }

  // Emit an SVG <image> for an ImageMobject, positioned by the projected bbox of
  // mob.points (min/max toPixel), mirroring drawImage. Falls back to a
  // placeholder <rect> when no data URL is obtainable — never throws.
  drawImage(mob: any): string | null {
    if (!mob.points || !mob.points.length) return null;
    // A MediaLayer outside its time range has no image: nothing is on screen.
    if (mob._isMediaLayer && !mob.image) return null;
    const { camera } = this;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of mob.points) {
      const [x, y] = camera.toPixel(p);
      minx = Math.min(minx, x); miny = Math.min(miny, y);
      maxx = Math.max(maxx, x); maxy = Math.max(maxy, y);
    }
    if (!Number.isFinite(minx)) return null;
    const w = maxx - minx;
    const h = maxy - miny;
    const opacity = mob.opacity ?? 1;

    const href = this.imageHref(mob);
    if (href) {
      return (
        `<image x="${this.n(minx)}" y="${this.n(miny)}" ` +
        `width="${this.n(w)}" height="${this.n(h)}" opacity="${this.n(opacity)}" ` +
        `href="${escapeXml(href)}" preserveAspectRatio="none"/>`
      );
    }
    // Placeholder — keep the layout slot without throwing on an un-encodable image.
    return (
      `<rect x="${this.n(minx)}" y="${this.n(miny)}" ` +
      `width="${this.n(w)}" height="${this.n(h)}" opacity="${this.n(opacity)}" ` +
      `fill="none" stroke="#888888" stroke-width="1"/>`
    );
  }

  // Try to obtain a data URL for an ImageMobject. `mob.src` may already be a
  // data URL or a path; `mob.image` may be a canvas/bitmap with toDataURL.
  private imageHref(mob: any): string | null {
    const src = mob.src;
    if (typeof src === "string" && (src.startsWith("data:") || /^https?:\/\//.test(src) || src.length)) {
      return src;
    }
    const img = mob.image;
    if (img && typeof img.toDataURL === "function") {
      try {
        return img.toDataURL();
      } catch {
        return null;
      }
    }
    return null;
  }
}

// Convenience: build a Camera + SVGRenderer and return the SVG for a mobject
// list. Accepts either a pre-built `camera` or Camera config fields.
export function mobjectsToSVG(
  mobjects: any[],
  opts: SVGRenderOptions & {
    pixelWidth?: number;
    pixelHeight?: number;
    frameHeight?: number;
    frameWidth?: number;
    frameCenter?: number[];
    camera?: any;
  } = {},
): string {
  let camera = opts.camera;
  if (!camera) {
    // Lazily import Camera to keep this module's top-level import graph minimal;
    // but CanvasRenderer's Camera is already imported for types, so use it.
    camera = new CameraCtor({
      pixelWidth: opts.pixelWidth,
      pixelHeight: opts.pixelHeight,
      frameHeight: opts.frameHeight,
      frameWidth: opts.frameWidth,
      frameCenter: opts.frameCenter,
    });
  }
  const renderer = new SVGRenderer(camera, {
    precision: opts.precision,
    background: opts.background,
  });
  return renderer.renderToString(mobjects);
}

// Value-level import of Camera for mobjectsToSVG. Kept as a separate binding so
// the type-only `import type { Camera }` above stays erasable.
import { Camera as CameraCtor } from "./CanvasRenderer.ts";
