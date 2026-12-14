// Frame inspection with a versioned JSON report (#172 "Composition integration").
//
// `snapshotFrame` records an immutable measurement of what is on screen,
// `runChecks` evaluates layout checks over a snapshot, and `reinspect` re-runs
// them on the SAME snapshot after a proposed correction (translations applied
// to the measurements, not to the scene), so a placement tool can validate a
// repair before touching anything. Diagnostics work with no solver installed.
//
// Checks: `cut` / `off-screen` (past a frame edge by more than a tolerance),
// `text-overlap` (overlap above a fraction of the smaller text box; identical
// ink in the same place is ignored), `small-text` (em size under a pixel
// threshold at 1080p). `crossing` and `covered` are reported in `skipped`.
// Intentional overlap and scoped suppression are reported under `suppressed`,
// never as a silent pass.

import type { Mobject } from "../mobject/Mobject.ts";
import { Text, RasterText } from "../mobject/text/Text.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import type { Rect, Stamp } from "./geometry.ts";
import { freezeDeep, makeStamp, mobjectId, overlapArea, rectArea, rectIsEmpty } from "./geometry.ts";
import { measureBounds } from "./bounds.ts";
import { measureText } from "./text_metrics.ts";
import type { TextMetrics } from "./text_metrics.ts";
import { createSpaceConverter } from "./spaces.ts";
import type { CameraLike } from "./spaces.ts";

export type InspectCheck = "cut" | "off-screen" | "text-overlap" | "small-text" | "crossing" | "covered";
export type InspectSeverity = "error" | "warning" | "note";

export interface InspectItem {
  id: string;
  name: string;
  kind: string;
  isText: boolean;
  /** Painted footprint in camera space (centered, Y-up, scene units); null if it cannot be placed (e.g. behind the camera). */
  rect: Rect | null;
  /** Text only: ink (or estimated layout) in camera space. */
  textRect: Rect | null;
  /** Text only: em size in px at 1080p reference height. */
  emPx1080: number | null;
  /** Text measurement was provisional. */
  provisional: boolean;
  /** Optional author-facing location, e.g. `scene.ts:42`. */
  source: string | null;
}

export interface FrameSnapshot {
  version: 1;
  stamp: Stamp;
  /** Camera-space frame: centered rect of the base frame. */
  frame: Rect;
  pixelWidth: number;
  pixelHeight: number;
  items: InspectItem[];
}

export interface InspectOptions {
  camera?: CameraLike | null;
  time?: number | null;
  frameIndex?: number | null;
  /** Overshoot (scene units) allowed past a frame edge. Default 0.02. */
  cutTolerance?: number;
  /** Overlap threshold as a fraction of the smaller text box. Default 0.05. */
  overlapFraction?: number;
  /** Minimum em size in px at 1080p. Default 20. */
  minTextPx?: number;
  /** Pairs of ids that overlap on purpose (reported under `suppressed`). `"*"` matches any id. */
  intentionalOverlaps?: ReadonlyArray<readonly [string, string]>;
  /** Scoped suppressions: skip a check for these ids (reported under `suppressed`). */
  suppress?: ReadonlyArray<{ check: InspectCheck; ids?: ReadonlyArray<string>; reason?: string }>;
  /** Map id -> `file:line`, e.g. captured at construction. Falls back to `mob._source`. */
  locations?: ReadonlyMap<string, string> | Record<string, string>;
  /** Which mobjects count as "background" and are noted instead of failed when cut. Default: non-text. */
  ids?: (m: Mobject) => string;
}

export interface InspectProblem {
  /** Stable key: check + sorted object IDs. Same problem -> same key across frames. */
  key: string;
  check: InspectCheck;
  severity: InspectSeverity;
  message: string;
  objects: Array<{ id: string; name: string; source: string | null }>;
  /** Space the bounds are in (always camera space for now). */
  space: "camera";
  time: number | null;
  frame: number | null;
  bounds: Rect[];
  threshold: number;
  evidence: Record<string, number | string | boolean | null>;
}

export interface InspectReport {
  version: 1;
  stamp: Stamp;
  space: "camera";
  frameRect: Rect;
  problems: InspectProblem[];
  suppressed: Array<{ key: string; check: InspectCheck; reason: string; objects: string[] }>;
  skipped: Array<{ check: InspectCheck; reason: string }>;
  /** True when no `error` problems remain. */
  ok: boolean;
  counts: { error: number; warning: number; note: number };
}

const DEFAULT_CAMERA = (): CameraLike => new Camera() as unknown as CameraLike;

function locationOf(m: any, id: string, locs: InspectOptions["locations"]): string | null {
  if (locs) {
    const v = locs instanceof Map ? locs.get(id) : (locs as Record<string, string>)[id];
    if (v) return v;
  }
  return typeof m._source === "string" ? m._source : null;
}

function collectTexts(root: Mobject, out: Mobject[], seen: Set<Mobject>): void {
  if (seen.has(root)) return;
  seen.add(root);
  if (root instanceof Text || root instanceof RasterText) { out.push(root); return; }
  for (const s of root.submobjects) collectTexts(s, out, seen);
}

/** Measure a frame's contents once, into an immutable snapshot (camera space, Y-up). */
export function snapshotFrame(mobjects: ReadonlyArray<Mobject>, opts: InspectOptions = {}): FrameSnapshot {
  const camera = opts.camera ?? DEFAULT_CAMERA();
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));
  const conv = createSpaceConverter(camera);
  const frame: Rect = { x: -camera.frameWidth / 2, y: -camera.frameHeight / 2, width: camera.frameWidth, height: camera.frameHeight };
  const items: InspectItem[] = [];

  const px = (r: Rect | null): Rect | null => {
    if (!r) return null;
    const c = conv.convertRect(r, "world", "camera");
    return c.ok ? c.envelope : null;
  };
  const worldToCam = (b: ReturnType<typeof measureBounds>): Rect | null => {
    // Prefer the projected painted envelope (handles perspective, roll, fixed-in-frame).
    const pe = b.projected?.envelope;
    if (pe) {
      const tl = conv.outputToCamera({ x: pe.x, y: pe.y });
      const br = conv.outputToCamera({ x: pe.x + pe.width, y: pe.y + pe.height });
      return { x: tl.x, y: br.y, width: br.x - tl.x, height: tl.y - br.y };
    }
    return px(b.effects ?? b.stroke);
  };

  const pixelsPerUnit1080 = 1080 / camera.frameHeight;
  const zoom = ((camera as any).zoom ?? 1) * Math.exp((camera as any).effectLogZoom ?? 0);
  const seenText = new Set<Mobject>();
  const textRoots: Mobject[] = [];
  const nonText: Mobject[] = [];
  const probe = new Set<Mobject>();
  for (const m of mobjects) {
    const texts: Mobject[] = [];
    collectTexts(m, texts, probe);
    if (texts.length === 1 && texts[0] === m) textRoots.push(m);
    else { textRoots.push(...texts); nonText.push(m); }
  }

  for (const t of textRoots) {
    if (seenText.has(t)) continue;
    seenText.add(t);
    const id = idOf(t);
    const b = measureBounds(t, { camera, time: opts.time, frame: opts.frameIndex, id });
    const metrics: TextMetrics = measureText(t as Text, { id });
    const ink = metrics.ink ?? metrics.layout;
    items.push({
      id, name: (t as any).name ?? t.constructor.name, kind: t.constructor.name, isText: true,
      rect: worldToCam(b), textRect: px(ink),
      emPx1080: metrics.fontSize * 1.4 * pixelsPerUnit1080 / zoom,
      provisional: metrics.provisional,
      source: locationOf(t, id, opts.locations),
    });
  }
  for (const m of nonText) {
    const id = idOf(m);
    const b = measureBounds(m, { camera, time: opts.time, frame: opts.frameIndex, id });
    if (!b.visible) continue;
    items.push({
      id, name: (m as any).name ?? m.constructor.name, kind: m.constructor.name, isText: false,
      rect: worldToCam(b), textRect: null, emPx1080: null, provisional: false,
      source: locationOf(m, id, opts.locations),
    });
  }
  return freezeDeep({
    version: 1 as const,
    stamp: makeStamp("frame", "camera", { time: opts.time ?? null, frame: opts.frameIndex ?? null }),
    frame, pixelWidth: camera.pixelWidth, pixelHeight: camera.pixelHeight, items,
  });
}

function sameInk(a: Rect, b: Rect): boolean {
  const tol = 1e-6 * Math.max(1, a.width, a.height);
  return Math.abs(a.x - b.x) < tol && Math.abs(a.y - b.y) < tol && Math.abs(a.width - b.width) < tol && Math.abs(a.height - b.height) < tol;
}

/** Evaluate the layout checks over a snapshot. Pure. */
export function runChecks(snap: FrameSnapshot, opts: InspectOptions = {}): InspectReport {
  const tol = opts.cutTolerance ?? 0.02;
  const overlapFrac = opts.overlapFraction ?? 0.05;
  const minPx = opts.minTextPx ?? 20;
  const problems: InspectProblem[] = [];
  const suppressed: InspectReport["suppressed"] = [];
  const time = snap.stamp.time, frameIdx = snap.stamp.frame;
  const f = snap.frame;
  const obj = (it: InspectItem) => ({ id: it.id, name: it.name, source: it.source });

  const isSuppressed = (check: InspectCheck, ids: string[]): string | null => {
    for (const s of opts.suppress ?? []) {
      if (s.check !== check) continue;
      if (!s.ids || s.ids.length === 0 || ids.every((i) => s.ids!.includes(i))) return s.reason ?? "suppressed by scope";
    }
    return null;
  };
  const push = (p: Omit<InspectProblem, "key" | "space" | "time" | "frame">) => {
    const ids = p.objects.map((o) => o.id).sort();
    const key = `${p.check}:${ids.join("+")}`;
    const why = isSuppressed(p.check, ids);
    if (why) { suppressed.push({ key, check: p.check, reason: why, objects: ids }); return; }
    problems.push({ ...p, key, space: "camera", time, frame: frameIdx });
  };

  for (const it of snap.items) {
    if (!it.rect) continue;
    const r = it.rect;
    const overL = f.x - r.x, overR = r.x + r.width - (f.x + f.width);
    const overB = f.y - r.y, overT = r.y + r.height - (f.y + f.height);
    const past = Math.max(overL, overR, overB, overT);
    const fullyOut = r.x >= f.x + f.width || r.x + r.width <= f.x || r.y >= f.y + f.height || r.y + r.height <= f.y;
    if (fullyOut) {
      push({ check: "off-screen", severity: "note", message: `${it.name} is fully off-screen`, objects: [obj(it)], bounds: [r], threshold: tol, evidence: { pastEdge: past } });
    } else if (past > tol) {
      push({
        check: "cut", severity: it.isText ? "error" : "note",
        message: `${it.name} extends ${past.toFixed(3)} past the frame edge`,
        objects: [obj(it)], bounds: [r], threshold: tol,
        evidence: { pastEdge: past, left: Math.max(0, overL), right: Math.max(0, overR), bottom: Math.max(0, overB), top: Math.max(0, overT) },
      });
    }
    if (it.isText && it.emPx1080 != null && it.emPx1080 < minPx) {
      push({
        check: "small-text", severity: "warning",
        message: `${it.name} is ${it.emPx1080.toFixed(1)} px (at 1080p), under ${minPx}`,
        objects: [obj(it)], bounds: r ? [r] : [], threshold: minPx, evidence: { emPx1080: it.emPx1080 },
      });
    }
  }

  const texts = snap.items.filter((i) => i.isText && i.textRect && !rectIsEmpty(i.textRect));
  const intentional = opts.intentionalOverlaps ?? [];
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      const ra = a.textRect!, rb = b.textRect!;
      if (sameInk(ra, rb)) continue; // identical ink in the same place (duplicate draw)
      const inter = overlapArea(ra, rb);
      const smaller = Math.min(rectArea(ra), rectArea(rb));
      if (smaller <= 0 || inter / smaller <= overlapFrac) continue;
      const ids = [a.id, b.id];
      const planned = intentional.some(([p, q]) => (p === "*" || ids.includes(p)) && (q === "*" || ids.includes(q)) && (p === "*" || q === "*" || p !== q));
      if (planned) {
        suppressed.push({ key: `text-overlap:${[...ids].sort().join("+")}`, check: "text-overlap", reason: "intentional overlap", objects: [...ids].sort() });
        continue;
      }
      push({
        check: "text-overlap", severity: "error",
        message: `${a.name} and ${b.name} overlap by ${(100 * inter / smaller).toFixed(0)}% of the smaller box`,
        objects: [obj(a), obj(b)], bounds: [ra, rb], threshold: overlapFrac,
        evidence: { overlapArea: inter, fractionOfSmaller: inter / smaller },
      });
    }
  }

  const counts = { error: 0, warning: 0, note: 0 };
  for (const p of problems) counts[p.severity]++;
  return freezeDeep({
    version: 1 as const, stamp: snap.stamp, space: "camera" as const, frameRect: snap.frame,
    problems, suppressed,
    skipped: [
      { check: "crossing" as const, reason: "not implemented: needs path-vs-box intersection (see #172)" },
      { check: "covered" as const, reason: "not implemented: needs fill-order coverage sampling (see #172)" },
    ],
    ok: counts.error === 0, counts,
  });
}

/** Snapshot then check, in one call. */
export function inspectFrame(mobjects: ReadonlyArray<Mobject>, opts: InspectOptions = {}): InspectReport {
  return runChecks(snapshotFrame(mobjects, opts), opts);
}

/** Inspect a scene's current state (live mobjects, camera, time, frame count). */
export function inspectScene(scene: { mobjects: Mobject[]; camera?: CameraLike | null; time?: number; frameCount?: number }, opts: InspectOptions = {}): InspectReport {
  return inspectFrame(scene.mobjects, { camera: scene.camera, time: scene.time, frameIndex: scene.frameCount, ...opts });
}

/** A proposed correction: move the object by (dx, dy) camera-space scene units. Nothing in the scene is touched. */
export interface ProposedCorrection { id: string; dx?: number; dy?: number }

/**
 * Re-run the checks on the same snapshot as if `corrections` had been applied.
 * Items are translated in the measurements only, so the scene is untouched.
 */
export function reinspect(snap: FrameSnapshot, corrections: ReadonlyArray<ProposedCorrection>, opts: InspectOptions = {}): InspectReport {
  const by = new Map(corrections.map((c) => [c.id, c]));
  const move = (r: Rect | null, c: ProposedCorrection | undefined): Rect | null =>
    r && c ? { ...r, x: r.x + (c.dx ?? 0), y: r.y + (c.dy ?? 0) } : r;
  const items = snap.items.map((it) => {
    const c = by.get(it.id);
    return c ? { ...it, rect: move(it.rect, c), textRect: move(it.textRect, c) } : it;
  });
  return runChecks({ ...snap, items }, opts);
}

