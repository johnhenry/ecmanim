// Measured layout and atomic placement (#207, epic #200).
//
//   measure  ->  propose  ->  validate  ->  apply
//
// `planPlacement` measures the targets (camera space, Y-up, through a camera
// synced like the renderer's), asks a solver for geometry, validates the
// proposal and returns accepted geometry plus diagnostics WITHOUT touching the
// scene. `applyPlacement` then moves every target or none. The solver is a
// plain function over the structural Rect contract: nothing here imports
// Constrain or any other solver, and a tiny built-in ordered-stacking solver
// is the default.
//
// Evaluation order of a frame (see docs/measurement.md):
//   interpolate -> regular updaters -> camera effects -> function tracks ->
//   [placement hook] -> `after-placement` updaters -> other observers /
//   recorders -> drawing.
// After a play() segment finishes (its animations assign their final state)
// the hook settles once more, so the state a scene is left in between play()
// calls is placed. The hook measures a detached, synced copy of the camera,
// so the live camera is never written, and it writes each target once per
// evaluation.
//
// Footprint: placement and collision use the PROJECTED ENVELOPE of an object
// (what `measureBounds` calls `projected.envelope`: paint, stroke and effect
// padding, in camera space). Text reflow (reflow.ts) fits the INK of the text
// instead, because a budget is about readable glyphs. The two differ by the
// stroke and padding; see docs/measurement.md ("Ink or footprint").

import type { Mobject } from "../mobject/Mobject.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import type { Scene } from "../scene/Scene.ts";
import type { CoordinateSpace, FailureCategory, Rect, Stamp } from "./geometry.ts";
import { SPACES, categoryOf, freezeDeep, makeStamp, mobjectId, overlapArea, rectContains, rectCenter, unionRects } from "./geometry.ts";
import { measureBounds } from "./bounds.ts";
import { createSpaceConverter, syncCamera } from "./spaces.ts";
import type { CameraLike, SpaceConverter } from "./spaces.ts";
import { reinspect, snapshotFrame } from "./inspect.ts";
import type { InspectReport } from "./inspect.ts";

// --- types -------------------------------------------------------------------

/** One measured object handed to a solver. `rect` is in camera space (Y-up, min corner). */
export interface PlacementItem {
  id: string;
  name: string;
  rect: Rect;
  /** False for obstacles: the solver may read them but not move them. */
  movable: boolean;
}

/** Immutable input of a solver. */
export interface PlacementProblem {
  version: 1;
  stamp: Stamp;
  space: CoordinateSpace;
  /** The visible frame in camera space (centered, Y-up). */
  frame: Rect;
  /** Optional region every placed rect must stay inside (camera space). */
  safe: Rect | null;
  items: PlacementItem[];
}

export type PlacementProposal =
  | { ok: true; placements: ReadonlyArray<{ id: string; rect: Rect }> }
  /** A solver failure keeps its own `reason`, optional `category` (default `conflict`) and structured `detail`. */
  | { ok: false; reason: string; category?: FailureCategory; detail?: unknown; message?: string };

/** A placement solver: a plain, synchronous function over the structural Rect contract. */
export type PlacementSolver = ((problem: PlacementProblem) => PlacementProposal) & {
  /**
   * What identifies this solver and its options in the partial-movie cache key
   * (a string, or a function returning one). Without it the solver's source
   * text is used, which does not see closed-over options: give a solver with
   * options a fingerprint.
   */
  fingerprint?: string | (() => string);
};

export type PlacementDiagnosticReason =
  | "unmeasurable" | "nested-targets" | "unprojectable"
  | "solver-failed" | "solver-threw" | "malformed-proposal" | "proposal-uncloneable" | "validation-failed" | "unknown-id" | "duplicate-id"
  | "fixed-item-moved" | "size-changed" | "non-finite"
  | "outside-frame" | "outside-safe-area" | "overlap" | "target-not-in-scene" | (string & {});

export interface PlacementDiagnostic {
  severity: "error" | "warning" | "note";
  reason: PlacementDiagnosticReason;
  category: FailureCategory;
  ids: string[];
  /** A string, or the solver's own structured detail kept as the object it sent. */
  detail?: unknown;
  message?: string;
  /** For `solver-failed`: the reason code the solver gave. */
  solverReason?: string;
}

function diag(severity: PlacementDiagnostic["severity"], reason: PlacementDiagnosticReason, ids: string[], extra: { detail?: unknown; message?: string; category?: FailureCategory; solverReason?: string } = {}): PlacementDiagnostic {
  const d: PlacementDiagnostic = { severity, reason, category: extra.category ?? categoryOf(reason), ids };
  if (extra.detail !== undefined) d.detail = extra.detail;
  if (extra.message !== undefined) d.message = extra.message;
  if (extra.solverReason !== undefined) d.solverReason = extra.solverReason;
  return d;
}

export interface PlacementOptions {
  /** Default: `stackingSolver()`. */
  solver?: PlacementSolver;
  /** Objects measured as obstacles that the solver must not move. */
  fixed?: ReadonlyArray<Mobject>;
  camera?: CameraLike | null;
  time?: number | null;
  frameIndex?: number | null;
  /** Reject placements that leave the visible frame. Default true. */
  keepInFrame?: boolean;
  /** Camera-space region placements must stay inside. */
  safeArea?: Rect;
  /** `true` allows any overlap; a list of id pairs (`"*"` matches any id) allows those. Allowed overlaps are reported as notes. */
  allowOverlap?: boolean | ReadonlyArray<readonly [string, string]>;
  /** Override how IDs are derived. */
  ids?: (m: Mobject) => string;
}

export interface AcceptedPlacement {
  id: string;
  /** Measured camera-space rect before placement. */
  from: Rect;
  /** Accepted camera-space rect. */
  to: Rect;
  delta: { dx: number; dy: number };
}

export interface PlacementPlanBody {
  version: 1;
  stamp: Stamp;
  space: CoordinateSpace;
  problem: PlacementProblem;
  /** The solver's proposal as received (null when it failed or threw). */
  proposal: PlacementProposal | null;
  /** Empty unless `ok`. */
  accepted: AcceptedPlacement[];
  /** Final camera-space rect of every movable target when `ok` (unplaced ones stay where they are). */
  layout: Array<{ id: string; rect: Rect }>;
  diagnostics: PlacementDiagnostic[];
  /** Layout checks of the measured scene. */
  before: InspectReport;
  /** The same checks as if the accepted placement had been applied (null unless `ok`). */
  after: InspectReport | null;
}

/**
 * A plan: `ok: true` when nothing was rejected (`accepted` may be applied), else
 * `ok: false` with the `reason` and `category` of the first error (the full list
 * is in `diagnostics`).
 */
export type PlacementPlan = PlacementPlanBody & (
  | { ok: true }
  | { ok: false; reason: PlacementDiagnosticReason; category: FailureCategory; detail?: unknown; message?: string }
);

export type PlacementApplication =
  | { ok: true; ids: string[] }
  | {
    ok: false;
    reason: "plan-rejected" | "stale-measurement" | "unprojectable" | "apply-failed";
    category: FailureCategory;
    ids: string[];
    detail?: unknown;
    message?: string;
  };

// --- internals ---------------------------------------------------------------

interface PlanInternals { targets: Mobject[]; ids: string[]; camera: CameraLike; fixed: Mobject[]; byId: Map<string, Mobject> }
const internals = new WeakMap<object, PlanInternals>();

const EPS = 1e-9;
const DEFAULT_CAMERA = (): CameraLike => new Camera() as unknown as CameraLike;
const camSpace = (): CoordinateSpace => {
  const c = SPACES.camera;
  return { name: c.name, units: c.units, origin: c.origin, yAxis: c.yAxis };
};
const finiteRect = (r: any): r is Rect => !!r && [r.x, r.y, r.width, r.height].every((v) => typeof v === "number" && Number.isFinite(v));

type Measure = { ok: true; rect: Rect } | { ok: false; reason: string; detail?: string };

/** A solver's identity for cache keys: its `fingerprint`, else its source text. */
function solverFingerprint(solver: PlacementSolver | undefined): string {
  const s = solver ?? defaultSolver();
  const f = s.fingerprint;
  return typeof f === "function" ? f() : typeof f === "string" ? f : `fn:${Function.prototype.toString.call(s)}`;
}

function measureCameraRect(m: Mobject, camera: CameraLike, conv: SpaceConverter, id: string, time: number | null | undefined, frameIndex: number | null | undefined): Measure {
  const b = measureBounds(m, { camera, time, frameIndex, id });
  if (!b.visible) return { ok: false, reason: b.visibilityReasons[0] ?? "not-painted" };
  const p = b.projected;
  if (!p.ok) return { ok: false, reason: p.reason, detail: p.detail };
  const tl = conv.frameToCamera({ x: p.envelope.x, y: p.envelope.y });
  const br = conv.frameToCamera({ x: p.envelope.x + p.envelope.width, y: p.envelope.y + p.envelope.height });
  return { ok: true, rect: { x: tl.x, y: br.y, width: br.x - tl.x, height: tl.y - br.y } };
}

function pairAllowed(allow: PlacementOptions["allowOverlap"], a: string, b: string): boolean {
  if (allow === true) return true;
  if (!allow) return false;
  return allow.some(([p, q]) => ((p === "*" || p === a) && (q === "*" || q === b)) || ((p === "*" || p === b) && (q === "*" || q === a)));
}

// --- the built-in solver -------------------------------------------------------

export interface StackingOptions {
  /** `vertical` stacks top to bottom (Y-up: the first item is highest); `horizontal` left to right. Default `vertical`. */
  axis?: "vertical" | "horizontal";
  /** Space between neighbours, scene units of the camera space. Default 0.2. */
  gap?: number;
  /** Cross-axis alignment. Default `center`. */
  align?: "start" | "center" | "end";
  /** Explicit order by id; movable items not listed keep their problem order after the listed ones. */
  order?: ReadonlyArray<string>;
}

/**
 * Ordered stacking: lay the movable items out in a line, in order, with a fixed
 * gap, keeping the stack centered on the centre of the items' current union.
 * Obstacles are ignored (validation reports any overlap with them). It is the
 * default, solver-free way to separate clustered labels.
 */
export function stackingSolver(opts: StackingOptions = {}): PlacementSolver {
  const axis = opts.axis ?? "vertical";
  const gap = opts.gap ?? 0.2;
  const align = opts.align ?? "center";
  const solver: PlacementSolver = (problem) => {
    let items = problem.items.filter((i) => i.movable);
    if (opts.order) {
      const rank = new Map(opts.order.map((id, i) => [id, i]));
      items = items.map((it, i) => ({ it, i })).sort((a, b) => (rank.get(a.it.id) ?? Infinity) - (rank.get(b.it.id) ?? Infinity) || a.i - b.i).map((x) => x.it);
    }
    if (items.length === 0) return { ok: true, placements: [] };
    const u = unionRects(items.map((i) => i.rect))!;
    const c = rectCenter(u);
    const placements: Array<{ id: string; rect: Rect }> = [];
    if (axis === "vertical") {
      const total = items.reduce((s, i) => s + i.rect.height, 0) + gap * (items.length - 1);
      let top = c.y + total / 2;
      for (const it of items) {
        const w = it.rect.width, h = it.rect.height;
        const x = align === "start" ? u.x : align === "end" ? u.x + u.width - w : c.x - w / 2;
        placements.push({ id: it.id, rect: { x, y: top - h, width: w, height: h } });
        top -= h + gap;
      }
    } else {
      const total = items.reduce((s, i) => s + i.rect.width, 0) + gap * (items.length - 1);
      let left = c.x - total / 2;
      for (const it of items) {
        const w = it.rect.width, h = it.rect.height;
        const y = align === "start" ? u.y : align === "end" ? u.y + u.height - h : c.y - h / 2;
        placements.push({ id: it.id, rect: { x: left, y, width: w, height: h } });
        left += w + gap;
      }
    }
    return { ok: true, placements };
  };
  solver.fingerprint = JSON.stringify({ stacking: { axis, gap, align, order: opts.order ?? null } });
  return solver;
}

const defaultSolver = (): PlacementSolver => stackingSolver();

// --- plan ----------------------------------------------------------------------

/**
 * Measure the targets, ask the solver, validate, and return the accepted
 * geometry with diagnostics. Never mutates the scene. Deterministic: the same
 * scene state and options give the same plan.
 *
 * A target or obstacle that cannot be measured this frame (fully transparent,
 * a FadeOut at its last frame, an object behind the camera) drops out of the
 * problem with a `note`; it never rejects the others. Failures carry `reason`
 * and `category` (docs/measurement.md has the table).
 */
export function planPlacement(targets: ReadonlyArray<Mobject>, opts: PlacementOptions = {}): PlacementPlan {
  const camera = syncCamera(opts.camera ?? DEFAULT_CAMERA());
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));
  const conv = createSpaceConverter(camera, { sync: false });
  const vis = conv.visible;
  const frame: Rect = { x: -vis.width / 2, y: -vis.height / 2, width: vis.width, height: vis.height };
  const fixed = [...(opts.fixed ?? [])];
  const tList = [...targets];
  const diagnostics: PlacementDiagnostic[] = [];
  const stamp = makeStamp("placement", "camera", { time: opts.time ?? null, frameIndex: opts.frameIndex ?? null });
  const tIds = tList.map(idOf);
  const fIds = fixed.map(idOf);

  // One write per object: no target may sit inside another target's (or an
  // obstacle's) family. Each family is walked once and looked up in a map.
  const nested = new Set<string>();
  {
    const owner = new Map<Mobject, string>();
    tList.forEach((m, i) => owner.set(m, tIds[i]));
    fixed.forEach((m, i) => { if (!owner.has(m)) owner.set(m, fIds[i]); });
    const all: Array<[Mobject, string]> = [...tList.map((m, i) => [m, tIds[i]] as [Mobject, string]), ...fixed.map((m, i) => [m, fIds[i]] as [Mobject, string])];
    for (const [m, id] of all) {
      for (const f of m.getFamily()) {
        if (f === m) continue;
        const other = owner.get(f);
        if (other == null) continue;
        // two obstacles may nest: nothing is written to them
        if (!tList.includes(m) && !tList.includes(f)) continue;
        nested.add(id); nested.add(other);
      }
    }
  }
  if (nested.size) diagnostics.push(diag("error", "nested-targets", [...nested].sort(), { detail: "a target is a descendant of another target or obstacle; placing both would write a grouped child twice" }));

  const items: PlacementItem[] = [];
  const byId = new Map<string, Mobject>();
  const measure = (list: Mobject[], idsList: string[], movable: boolean) => {
    list.forEach((m, k) => {
      const r = measureCameraRect(m, camera, conv, idsList[k], opts.time, opts.frameIndex);
      if (!r.ok) {
        diagnostics.push(diag("note", "unmeasurable", [idsList[k]], { detail: r.reason + (r.detail ? `: ${r.detail}` : ""), message: `${movable ? "target" : "obstacle"} left out of this evaluation: it cannot be measured` }));
        return;
      }
      items.push({ id: idsList[k], name: (m as any).name ?? m.constructor.name, rect: r.rect, movable });
      byId.set(idsList[k], m);
    });
  };
  measure(tList, tIds, true);
  measure(fixed, fIds, false);

  const problem: PlacementProblem = freezeDeep({
    version: 1 as const, stamp, space: camSpace(), frame,
    safe: opts.safeArea ? { ...opts.safeArea } : null,
    items: items.map((i) => ({ ...i, rect: { ...i.rect } })),
  });
  const measuredT = tList.filter((m, k) => byId.get(tIds[k]) === m);
  const measuredF = fixed.filter((m, k) => byId.get(fIds[k]) === m);
  const snap = snapshotFrame([...measuredT, ...measuredF], { camera, time: opts.time, frameIndex: opts.frameIndex, ids: idOf });
  const before = reinspect(snap, []);

  let proposal: PlacementProposal | null = null;
  const accepted: AcceptedPlacement[] = [];
  const layout: Array<{ id: string; rect: Rect }> = [];
  const movableIds = problem.items.filter((i) => i.movable).map((i) => i.id);

  const blocked = diagnostics.some((d) => d.severity === "error");
  if (!blocked) {
    let proposed: unknown;
    let threw = false;
    try {
      proposed = (opts.solver ?? defaultSolver())(problem);
    } catch (e) {
      threw = true;
      diagnostics.push(diag("error", "solver-threw", movableIds, { detail: e instanceof Error ? e.message : String(e) }));
    }
    if (!threw) {
      const pr = proposed as any;
      if (pr == null || typeof pr !== "object") {
        diagnostics.push(diag("error", "malformed-proposal", movableIds, { detail: `the solver returned ${pr === null ? "null" : typeof pr}, not a proposal` }));
      } else if (pr.ok === false) {
        const cat: FailureCategory = (["invalid", "missing", "conflict", "failed"] as const).includes(pr.category) ? pr.category : "conflict";
        diagnostics.push(diag("error", "solver-failed", movableIds, {
          category: cat, solverReason: typeof pr.reason === "string" ? pr.reason : undefined,
          ...(pr.detail !== undefined ? { detail: pr.detail } : {}), ...(pr.message !== undefined ? { message: pr.message } : {}),
        }));
        proposal = cloneProposal(pr, diagnostics, movableIds);
      } else if (pr.ok !== true || !Array.isArray(pr.placements)) {
        diagnostics.push(diag("error", "malformed-proposal", movableIds, { detail: "a proposal is { ok: true, placements: [{ id, rect }] } or { ok: false, reason }" }));
      } else {
        proposal = cloneProposal(pr, diagnostics, movableIds);
        if (proposal) {
          try { validate((proposal as Extract<PlacementProposal, { ok: true }>).placements); }
          catch (e) { diagnostics.push(diag("error", "validation-failed", movableIds, { detail: e instanceof Error ? e.message : String(e) })); }
        }
      }
    }
  }

  function validate(placements: ReadonlyArray<{ id: string; rect: Rect }>): void {
    const byItem = new Map(problem.items.map((i) => [i.id, i]));
    const final = new Map<string, Rect>(problem.items.map((i) => [i.id, i.rect]));
    const seen = new Set<string>();
    const proposed = new Map<string, Rect>();
    for (const pl of placements) {
      const item = pl && typeof pl === "object" ? byItem.get(pl.id) : undefined;
      if (!pl || typeof pl !== "object") { diagnostics.push(diag("error", "malformed-proposal", [], { detail: "a placement must be { id, rect }" })); continue; }
      if (!item) { diagnostics.push(diag("error", "unknown-id", [String(pl.id)])); continue; }
      if (seen.has(pl.id)) { diagnostics.push(diag("error", "duplicate-id", [pl.id])); continue; }
      seen.add(pl.id);
      if (!item.movable) { diagnostics.push(diag("error", "fixed-item-moved", [pl.id])); continue; }
      if (!finiteRect(pl.rect)) { diagnostics.push(diag("error", "non-finite", [pl.id])); continue; }
      const tol = 1e-6 * Math.max(1, item.rect.width, item.rect.height);
      if (Math.abs(pl.rect.width - item.rect.width) > tol || Math.abs(pl.rect.height - item.rect.height) > tol) {
        diagnostics.push(diag("error", "size-changed", [pl.id], { detail: "placement moves objects; it does not resize them" }));
        continue;
      }
      proposed.set(pl.id, pl.rect);
      final.set(pl.id, pl.rect);
    }
    if (diagnostics.some((d) => d.severity === "error")) return;

    const region = problem.safe;
    for (const [id, r] of proposed) {
      if (opts.keepInFrame !== false && !rectContains(frame, r, 1e-9)) diagnostics.push(diag("error", "outside-frame", [id]));
      if (region && !rectContains(region, r, 1e-9)) diagnostics.push(diag("error", "outside-safe-area", [id]));
    }
    const all = problem.items;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        if (!all[i].movable && !all[j].movable) continue;
        const area = overlapArea(final.get(all[i].id)!, final.get(all[j].id)!);
        if (area <= EPS) continue;
        const ok = pairAllowed(opts.allowOverlap, all[i].id, all[j].id);
        diagnostics.push(diag(ok ? "note" : "error", "overlap", [all[i].id, all[j].id], { detail: ok ? "intentional overlap" : `overlap area ${area.toFixed(4)}` }));
      }
    }
    if (diagnostics.some((d) => d.severity === "error")) return;

    for (const it of problem.items) {
      if (!it.movable) continue;
      const to = final.get(it.id)!;
      layout.push({ id: it.id, rect: to });
      if (proposed.has(it.id)) accepted.push({ id: it.id, from: it.rect, to, delta: { dx: to.x - it.rect.x, dy: to.y - it.rect.y } });
    }
  }

  const ok = proposal != null && !diagnostics.some((d) => d.severity === "error");
  let after: InspectReport | null = null;
  if (ok) {
    // Move every member of a target's family in the measurements, so text inside groups is re-checked too.
    const corrections = tList.flatMap((m, k) => {
      const a = accepted.find((x) => x.id === tIds[k]);
      return a ? m.getFamily().map((f) => ({ id: idOf(f), dx: a.delta.dx, dy: a.delta.dy })) : [];
    });
    after = reinspect(snap, corrections);
  }
  const firstError = diagnostics.find((d) => d.severity === "error");
  const failure = ok ? { ok: true as const } : {
    ok: false as const,
    reason: (firstError?.reason ?? "malformed-proposal") as PlacementDiagnosticReason,
    category: firstError?.category ?? ("invalid" as FailureCategory),
    ...(firstError?.detail !== undefined ? { detail: firstError.detail } : {}),
    ...(firstError?.message !== undefined ? { message: firstError.message } : {}),
  };
  const plan = freezeDeep({
    version: 1 as const, ...failure, stamp, space: camSpace(), problem,
    proposal,
    accepted: ok ? accepted : [], layout: ok ? layout : [], diagnostics, before, after,
  }) as PlacementPlan;
  internals.set(plan, { targets: tList, ids: tIds, camera, fixed, byId });
  return plan;
}

/** Deep copy of a proposal so later mutation by the solver cannot change the plan; null (with a diagnostic) when it cannot be cloned. */
function cloneProposal(pr: PlacementProposal, diagnostics: PlacementDiagnostic[], ids: string[]): PlacementProposal | null {
  try {
    return structuredClone(pr);
  } catch (e) {
    diagnostics.push(diag("error", "proposal-uncloneable", ids, { detail: e instanceof Error ? e.message : String(e), message: "the proposal holds something that cannot be copied (a function, a symbol, ...)" }));
    return null;
  }
}

// --- apply ---------------------------------------------------------------------

type Move = { mobject: Mobject; id: string; dx: number; dy: number };
type WorldMove = { mobject: Mobject; id: string; d: [number, number, number] };

interface Geometry { points: number[][]; transform?: number[] }
/** Everything a translation can write on a family member: its points and, for 3D meshes, the 4x4 transform. */
const captureGeometry = (f: any): Geometry => ({
  points: f.points.map((p: number[]) => p.slice()),
  ...(Array.isArray(f.transform) ? { transform: [...f.transform] } : {}),
});
const restoreGeometry = (f: any, g: Geometry): void => {
  f.points = g.points.map((p) => p.slice());
  if (g.transform) f.transform = [...g.transform];
};

/** Translate every mobject by its world vector, all or none: a throw rolls every family member back to its captured geometry. */
function shiftAll(moves: WorldMove[]): { ok: true } | { ok: false; id: string; error: string } {
  const saved = moves.map(({ mobject }) => mobject.getFamily().map((f) => [f, captureGeometry(f)] as const));
  let failedId = moves[0]?.id ?? "";
  try {
    for (const m of moves) { failedId = m.id; m.mobject.shift(m.d); }
  } catch (e) {
    for (const fam of saved) for (const [f, g] of fam) restoreGeometry(f, g);
    return { ok: false, id: failedId, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true };
}

/** Atomically translate by camera-space moves: every move is computed first, applied together, and rolled back if one throws. */
function moveAll(moves: Move[], conv: SpaceConverter, fromRects: Map<string, Rect>):
  { ok: true } | { ok: false; reason: "unprojectable" | "apply-failed"; ids: string[]; detail?: string } {
  const world: WorldMove[] = [];
  for (const m of moves) {
    const r = fromRects.get(m.id)!;
    const c = rectCenter(r);
    const z = (m.mobject as any).getCenter?.()[2] ?? 0;
    const a = conv.cameraToWorld(c, { z });
    const b = conv.cameraToWorld({ x: c.x + m.dx, y: c.y + m.dy }, { z });
    if (!a.ok || !b.ok) return { ok: false, reason: "unprojectable", ids: [m.id], detail: "the camera-space move has no world-space equivalent" };
    world.push({ mobject: m.mobject, id: m.id, d: [b.point[0] - a.point[0], b.point[1] - a.point[1], b.point[2] - a.point[2]] });
  }
  const res = shiftAll(world);
  return res.ok ? { ok: true } : { ok: false, reason: "apply-failed", ids: [res.id], detail: res.error };
}

const sameRect = (a: Rect, b: Rect): boolean => {
  const tol = 1e-6 * Math.max(1, a.width, a.height);
  return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
};

const appFail = (reason: Extract<PlacementApplication, { ok: false }>["reason"], ids: string[], message: string, detail?: unknown): PlacementApplication =>
  ({ ok: false, reason, category: categoryOf(reason), ids, message, ...(detail !== undefined ? { detail } : {}) });

function applyInternal(plan: PlacementPlan, inner: PlanInternals, camera: CameraLike, checkStale: boolean): PlacementApplication {
  const conv = createSpaceConverter(camera, { sync: false });
  const fromRects = new Map<string, Rect>();
  if (checkStale) {
    // Everything the plan measured must still be where it was: the targets AND the obstacles / unmoved items it validated against.
    const stale: string[] = [];
    for (const it of plan.problem.items) {
      const m = inner.byId.get(it.id);
      const now = m ? measureCameraRect(m, camera, conv, it.id, plan.stamp.time, plan.stamp.frameIndex) : null;
      if (!now || !now.ok || !sameRect(now.rect, it.rect)) stale.push(it.id);
    }
    if (stale.length) return appFail("stale-measurement", stale, "an object changed since it was measured: plan again", { stale });
  }
  for (const it of plan.problem.items) fromRects.set(it.id, it.rect);
  const moves: Move[] = plan.accepted.map((a) => ({ mobject: inner.byId.get(a.id)!, id: a.id, dx: a.delta.dx, dy: a.delta.dy }));
  const res = moveAll(moves, conv, fromRects);
  if (res.ok) return { ok: true, ids: moves.map((m) => m.id) };
  return appFail(res.reason, res.ids, res.reason === "unprojectable" ? "a camera-space move has no world-space equivalent" : "a write failed and every move was rolled back", res.detail);
}

/**
 * Apply an accepted plan: all targets move or none do. Refuses a rejected plan,
 * and a stale one (any measured object, target or obstacle, moved since it was
 * measured). The camera used to convert camera-space moves defaults to the one
 * the plan was measured with.
 */
export function applyPlacement(plan: PlacementPlan, opts: { camera?: CameraLike | null } = {}): PlacementApplication {
  const inner = internals.get(plan);
  if (!plan.ok || !inner) {
    return appFail("plan-rejected", plan.diagnostics.filter((d) => d.severity === "error").flatMap((d) => d.ids), "the plan was rejected: nothing was applied",
      plan.ok ? undefined : (plan as { detail?: unknown }).detail);
  }
  const camera = syncCamera(opts.camera ?? inner.camera);
  return applyInternal(plan, inner, camera, true);
}

// --- scene hook ------------------------------------------------------------------

export interface PlacementHookBase {
  time: number;
  frame: number;
  /** `applied` (new placement), `retained` (failed; last valid geometry restored), `unplaced` (failed, nothing valid yet), `empty`. */
  outcome: "applied" | "retained" | "unplaced" | "empty";
  /** IDs of the targets that were in the problem. */
  problemIds: string[];
  /** IDs implicated in the failure (empty when ok). */
  affected: string[];
  diagnostics: PlacementDiagnostic[];
  application?: PlacementApplication;
}

export type PlacementHookResult = PlacementHookBase & (
  | { ok: true }
  | { ok: false; reason: PlacementDiagnosticReason; category: FailureCategory; detail?: unknown; message?: string }
);

export interface PlacementHookOptions extends PlacementOptions {
  /** The objects to place, or a function returning them each frame (supports replace / reparent). */
  targets: ReadonlyArray<Mobject> | (() => ReadonlyArray<Mobject>);
  fixed?: ReadonlyArray<Mobject>;
  /** Called with every result. A throw here is caught and reported as a `failed` result (`on-result-threw`); it never aborts the render. */
  onResult?: (result: PlacementHookResult) => void;
}

export type PlacementHookState = "active" | "paused" | "frozen" | "detached";

export interface PlacementHook {
  readonly state: PlacementHookState;
  /** Number of solves performed (a paused, frozen or detached hook does not count). */
  readonly evaluations: number;
  readonly lastResult: PlacementHookResult | null;
  /** Stop touching the scene; resume with {@link resume}. */
  pause(): void;
  resume(): void;
  /** Stop solving but keep holding the last accepted geometry every frame. */
  freeze(): void;
  unfreeze(): void;
  /** Evaluate now (outside the frame loop). Idempotent for an unchanged scene. */
  evaluate(): PlacementHookResult;
  /** Remove the hook. Safe to call repeatedly; later calls on the handle are no-ops. */
  detach(): void;
}

function sceneFamily(scene: Scene): Set<Mobject> {
  const all = new Set<Mobject>();
  for (const m of scene.mobjects) for (const f of m.getFamily()) all.add(f);
  return all;
}

/** The scene's top-level mobject that contains `m` (null when none does). */
function topLevelOf(scene: Scene, m: Mobject): Mobject | null {
  for (const top of scene.mobjects) if (top === m || top.getFamily().includes(m)) return top;
  return null;
}

/**
 * Attach a placement hook to a scene. Each frame, after updaters, camera
 * effects and function tracks and before the `after-placement` updaters,
 * recorders and drawing, it measures the targets, solves, validates and applies
 * atomically. It settles once more after each play() segment, so the state
 * between segments is placed too. When the plan is rejected it restores the
 * last valid geometry (in WORLD space, so a camera pan does not move it) and
 * reports the affected objects. Targets that left the scene, and targets that
 * cannot be measured this frame, are dropped from that frame's problem.
 *
 * The hook writes absolute geometry each evaluation, so animations that
 * assign state each frame (play, function tracks) are unaffected; an updater
 * that integrates motion incrementally sees the placed position as its input.
 * Nothing the hook, its solver or `onResult` throws can abort the render: it
 * is reported as `ok: false` with category `failed`.
 */
export function attachPlacementHook(scene: Scene, opts: PlacementHookOptions): PlacementHook {
  let state: PlacementHookState = "active";
  let evaluations = 0;
  let last: PlacementHookResult | null = null;
  let evaluating = false;
  let lastValid: Map<string, { mobject: Mobject; center: number[]; top: Mobject | null }> | null = null;
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));

  /**
   * Put the targets back at their last valid WORLD position. Objects that were
   * removed, replaced or reparented since are skipped (and forgotten).
   */
  const restore = (current: ReadonlyArray<Mobject>): { ok: boolean; ids: string[]; detail?: string } => {
    if (!lastValid) return { ok: true, ids: [] };
    const inScene = sceneFamily(scene);
    const moves: WorldMove[] = [];
    for (const [id, v] of [...lastValid]) {
      if (!current.includes(v.mobject) || !inScene.has(v.mobject) || topLevelOf(scene, v.mobject) !== v.top) { lastValid.delete(id); continue; }
      const now = v.mobject.getCenter();
      const d: [number, number, number] = [v.center[0] - now[0], v.center[1] - now[1], v.center[2] - now[2]];
      if (Math.abs(d[0]) < EPS && Math.abs(d[1]) < EPS && Math.abs(d[2]) < EPS) continue;
      moves.push({ mobject: v.mobject, id, d });
    }
    if (!moves.length) return { ok: true, ids: [] };
    const res = shiftAll(moves);
    return res.ok ? { ok: true, ids: [] } : { ok: false, ids: [res.id], detail: res.error };
  };

  const failed = (time: number, frame: number, reason: PlacementDiagnosticReason, problemIds: string[], affected: string[], diagnostics: PlacementDiagnostic[], extra: { detail?: unknown; message?: string; category?: FailureCategory; application?: PlacementApplication } = {}): PlacementHookResult => ({
    ok: false, time, frame, outcome: lastValid ? "retained" : "unplaced", problemIds, affected, diagnostics,
    reason, category: extra.category ?? categoryOf(reason),
    ...(extra.detail !== undefined ? { detail: extra.detail } : {}), ...(extra.message !== undefined ? { message: extra.message } : {}),
    ...(extra.application ? { application: extra.application } : {}),
  });

  const solve = (time: number, frame: number): PlacementHookResult => {
    evaluations++;
    const inScene = sceneFamily(scene);
    const wanted = typeof opts.targets === "function" ? opts.targets() : opts.targets;
    const extra: PlacementDiagnostic[] = [];
    const targets: Mobject[] = [];
    for (const t of wanted) {
      if (inScene.has(t)) targets.push(t);
      else extra.push(diag("note", "target-not-in-scene", [idOf(t)]));
    }
    const fixed = (opts.fixed ?? []).filter((f) => inScene.has(f));
    const camera = opts.camera ?? (scene.camera as unknown as CameraLike) ?? null;
    if (targets.length === 0) return { ok: true, time, frame, outcome: "empty", problemIds: [], affected: [], diagnostics: extra };
    const plan = planPlacement(targets, { ...opts, camera, fixed, time, frameIndex: frame });
    const diagnostics = [...extra, ...plan.diagnostics];
    const problemIds = plan.problem.items.filter((i) => i.movable).map((i) => i.id);
    const fail = (reason: PlacementDiagnosticReason, affected: string[], ex: Parameters<typeof failed>[6]): PlacementHookResult => {
      const r = restore(targets);
      if (!r.ok) diagnostics.push(diag("error", "restore-failed", r.ids, { detail: r.detail, message: "the last valid geometry could not be restored" }));
      return failed(time, frame, reason, problemIds, affected, diagnostics, ex);
    };
    if (plan.ok) {
      // The plan was made a moment ago from this very scene, so the staleness re-measure is skipped here.
      const application = applyInternal(plan, internals.get(plan)!, syncCamera(camera ?? DEFAULT_CAMERA()), false);
      if (application.ok) {
        lastValid = new Map();
        const byId = new Map(targets.map((m) => [idOf(m), m]));
        for (const l of plan.layout) {
          const m = byId.get(l.id)!;
          lastValid.set(l.id, { mobject: m, center: m.getCenter().slice(), top: topLevelOf(scene, m) });
        }
        return { ok: true, time, frame, outcome: "applied", problemIds, affected: [], diagnostics, application };
      }
      return fail(application.reason, application.ids, { application, category: application.category, detail: application.detail, message: application.message });
    }
    const affected = [...new Set(diagnostics.filter((d) => d.severity === "error").flatMap((d) => d.ids))];
    return fail(plan.reason, affected.length ? affected : problemIds, { category: plan.category, detail: plan.detail, message: plan.message });
  };

  const run = (time: number, frame: number): PlacementHookResult => {
    if (evaluating) {
      return last ?? failed(time, frame, "reentrant", [], [], [diag("warning", "reentrant", [])], { message: "an evaluation was already running" });
    }
    evaluating = true;
    try {
      let r: PlacementHookResult;
      try {
        r = solve(time, frame);
      } catch (e) {
        r = failed(time, frame, "hook-threw", [], [], [diag("error", "hook-threw", [], { detail: e instanceof Error ? e.message : String(e) })], { detail: e instanceof Error ? e.message : String(e), message: "the placement hook threw; the frame is rendered as it is" });
      }
      last = r;
      try {
        opts.onResult?.(r);
      } catch (e) {
        r = failed(time, frame, "on-result-threw", r.problemIds, r.affected, [...r.diagnostics, diag("error", "on-result-threw", [], { detail: e instanceof Error ? e.message : String(e) })], { detail: e instanceof Error ? e.message : String(e), message: "onResult threw" });
        last = r;
      }
      return r;
    } finally { evaluating = false; }
  };

  const hold = (): void => {
    // Frozen: keep the last accepted geometry; a restore that fails is reported.
    const wanted = typeof opts.targets === "function" ? opts.targets() : opts.targets;
    let res: ReturnType<typeof restore>;
    try { res = restore([...wanted]); } catch (e) { res = { ok: false, ids: [], detail: e instanceof Error ? e.message : String(e) }; }
    if (!res.ok) {
      const r = failed(scene.time, scene.frameCount, "restore-failed", [], res.ids, [diag("error", "restore-failed", res.ids, { detail: res.detail })], { detail: res.detail });
      last = r;
      try { opts.onResult?.(r); } catch { /* reported through lastResult only */ }
    }
  };

  const off = scene.observe({
    priority: -100,
    editsGeometry: true,
    fingerprint: () => JSON.stringify({
      placement: true, state,
      solver: solverFingerprint(opts.solver),
      keepInFrame: opts.keepInFrame !== false, safeArea: opts.safeArea ?? null,
      allowOverlap: opts.allowOverlap ?? false, ids: opts.ids ? String(opts.ids) : null,
    }),
    frame(info) {
      if (state === "active") run(info.time, info.frame);
      else if (state === "frozen") hold();
    },
    settled(info) {
      if (state === "active") run(info.time, info.frame);
      else if (state === "frozen") hold();
    },
  });

  const hook: PlacementHook = {
    get state() { return state; },
    get evaluations() { return evaluations; },
    get lastResult() { return last; },
    pause() { if (state !== "detached") state = "paused"; },
    resume() { if (state !== "detached") state = "active"; },
    freeze() { if (state !== "detached") state = "frozen"; },
    unfreeze() { if (state !== "detached") state = "active"; },
    evaluate() { return run(scene.time, scene.frameCount); },
    detach() { if (state === "detached") return; state = "detached"; off(); },
  };
  return hook;
}
