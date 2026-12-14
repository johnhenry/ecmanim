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
//   updaters -> camera effects -> function tracks -> [placement hook] -> other
//   observers / recorders -> drawing.
// The hook measures a detached, synced copy of the camera, so the live camera
// is never written, and it writes each target exactly once per evaluation.

import type { Mobject } from "../mobject/Mobject.ts";
import { Camera } from "../renderer/CanvasRenderer.ts";
import type { Scene } from "../scene/Scene.ts";
import type { CoordinateSpace, Rect, Stamp } from "./geometry.ts";
import { SPACES, freezeDeep, makeStamp, mobjectId, overlapArea, rectContains, rectCenter, unionRects } from "./geometry.ts";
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
  | { ok: false; reason: string; detail?: string; message?: string };

/** A placement solver: a plain, synchronous function over the structural Rect contract. */
export type PlacementSolver = (problem: PlacementProblem) => PlacementProposal;

export type PlacementDiagnosticReason =
  | "unmeasurable" | "nested-targets" | "unprojectable"
  | "solver-failed" | "solver-threw" | "malformed-proposal" | "unknown-id" | "duplicate-id"
  | "fixed-item-moved" | "size-changed" | "non-finite"
  | "outside-frame" | "outside-safe-area" | "overlap" | "target-not-in-scene" | (string & {});

export interface PlacementDiagnostic {
  severity: "error" | "warning" | "note";
  reason: PlacementDiagnosticReason;
  ids: string[];
  detail?: string;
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

export interface PlacementPlan {
  version: 1;
  /** True when nothing was rejected: `accepted` may be applied. */
  ok: boolean;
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

export type PlacementApplication =
  | { ok: true; ids: string[] }
  | { ok: false; reason: "plan-rejected" | "stale-measurement" | "unprojectable" | "apply-failed"; ids: string[]; detail?: string };

// --- internals ---------------------------------------------------------------

interface PlanInternals { targets: Mobject[]; ids: string[]; camera: CameraLike; fixed: Mobject[] }
const internals = new WeakMap<object, PlanInternals>();

const EPS = 1e-9;
const DEFAULT_CAMERA = (): CameraLike => new Camera() as unknown as CameraLike;
const camSpace = (): CoordinateSpace => {
  const c = SPACES.camera;
  return { name: c.name, units: c.units, origin: c.origin, yAxis: c.yAxis };
};
const finiteRect = (r: any): r is Rect => !!r && [r.x, r.y, r.width, r.height].every((v) => typeof v === "number" && Number.isFinite(v));

type Measure = { ok: true; rect: Rect } | { ok: false; reason: string; detail?: string };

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
  return (problem) => {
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
}

// --- plan ----------------------------------------------------------------------

/**
 * Measure the targets, ask the solver, validate, and return the accepted
 * geometry with diagnostics. Never mutates the scene. Deterministic: the same
 * scene state and options give the same plan.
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

  // One write per object: no target may sit inside another target's family.
  const nested = new Set<string>();
  for (const [i, a] of tList.entries()) {
    const fam = new Set(a.getFamily());
    for (const [j, b] of [...tList, ...fixed].entries()) {
      if (b === a || (j < tList.length && j <= i)) continue;
      if (fam.has(b) || new Set(b.getFamily()).has(a)) { nested.add(tIds[i]); nested.add((j < tList.length ? tIds : fIds)[j < tList.length ? j : j - tList.length]); }
    }
  }
  if (nested.size) diagnostics.push({ severity: "error", reason: "nested-targets", ids: [...nested].sort(), detail: "a target is a descendant of another target or obstacle; placing both would write a grouped child twice" });

  const items: PlacementItem[] = [];
  const measure = (list: Mobject[], idsList: string[], movable: boolean) => {
    list.forEach((m, k) => {
      const r = measureCameraRect(m, camera, conv, idsList[k], opts.time, opts.frameIndex);
      if (!r.ok) {
        diagnostics.push({ severity: "error", reason: "unmeasurable", ids: [idsList[k]], detail: r.reason + (r.detail ? `: ${r.detail}` : "") });
        return;
      }
      items.push({ id: idsList[k], name: (m as any).name ?? m.constructor.name, rect: r.rect, movable });
    });
  };
  measure(tList, tIds, true);
  measure(fixed, fIds, false);

  const problem: PlacementProblem = freezeDeep({
    version: 1 as const, stamp, space: camSpace(), frame,
    safe: opts.safeArea ? { ...opts.safeArea } : null,
    items: items.map((i) => ({ ...i, rect: { ...i.rect } })),
  });
  const snap = snapshotFrame([...tList, ...fixed], { camera, time: opts.time, frameIndex: opts.frameIndex, ids: idOf });
  const before = reinspect(snap, []);

  let proposal: PlacementProposal | null = null;
  const accepted: AcceptedPlacement[] = [];
  const layout: Array<{ id: string; rect: Rect }> = [];
  const movableIds = problem.items.filter((i) => i.movable).map((i) => i.id);

  const blocked = diagnostics.some((d) => d.severity === "error");
  if (!blocked) {
    try {
      proposal = (opts.solver ?? stackingSolver())(problem);
    } catch (e) {
      diagnostics.push({ severity: "error", reason: "solver-threw", ids: movableIds, detail: e instanceof Error ? e.message : String(e) });
    }
    if (proposal && !(proposal as any).ok && (proposal as any).ok !== true) {
      const p = proposal as Extract<PlacementProposal, { ok: false }>;
      diagnostics.push({ severity: "error", reason: "solver-failed", ids: movableIds, detail: [p.reason, p.detail ?? p.message].filter(Boolean).join(": ") });
    } else if (proposal && !Array.isArray((proposal as any).placements)) {
      diagnostics.push({ severity: "error", reason: "malformed-proposal", ids: movableIds, detail: "`placements` must be an array of { id, rect }" });
    } else if (proposal) {
      validate((proposal as Extract<PlacementProposal, { ok: true }>).placements);
    }
  }

  function validate(placements: ReadonlyArray<{ id: string; rect: Rect }>): void {
    const byId = new Map(problem.items.map((i) => [i.id, i]));
    const final = new Map<string, Rect>(problem.items.map((i) => [i.id, i.rect]));
    const seen = new Set<string>();
    const proposed = new Map<string, Rect>();
    for (const pl of placements) {
      const item = byId.get(pl?.id);
      if (!item) { diagnostics.push({ severity: "error", reason: "unknown-id", ids: [String(pl?.id)] }); continue; }
      if (seen.has(pl.id)) { diagnostics.push({ severity: "error", reason: "duplicate-id", ids: [pl.id] }); continue; }
      seen.add(pl.id);
      if (!item.movable) { diagnostics.push({ severity: "error", reason: "fixed-item-moved", ids: [pl.id] }); continue; }
      if (!finiteRect(pl.rect)) { diagnostics.push({ severity: "error", reason: "non-finite", ids: [pl.id] }); continue; }
      const tol = 1e-6 * Math.max(1, item.rect.width, item.rect.height);
      if (Math.abs(pl.rect.width - item.rect.width) > tol || Math.abs(pl.rect.height - item.rect.height) > tol) {
        diagnostics.push({ severity: "error", reason: "size-changed", ids: [pl.id], detail: "placement moves objects; it does not resize them" });
        continue;
      }
      proposed.set(pl.id, pl.rect);
      final.set(pl.id, pl.rect);
    }
    if (diagnostics.some((d) => d.severity === "error")) return;

    const region = problem.safe;
    for (const [id, r] of proposed) {
      if (opts.keepInFrame !== false && !rectContains(frame, r, 1e-9)) diagnostics.push({ severity: "error", reason: "outside-frame", ids: [id] });
      if (region && !rectContains(region, r, 1e-9)) diagnostics.push({ severity: "error", reason: "outside-safe-area", ids: [id] });
    }
    const all = problem.items;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        if (!all[i].movable && !all[j].movable) continue;
        const area = overlapArea(final.get(all[i].id)!, final.get(all[j].id)!);
        if (area <= EPS) continue;
        const ok = pairAllowed(opts.allowOverlap, all[i].id, all[j].id);
        diagnostics.push({ severity: ok ? "note" : "error", reason: "overlap", ids: [all[i].id, all[j].id], detail: ok ? "intentional overlap" : `overlap area ${area.toFixed(4)}` });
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
  const plan: PlacementPlan = freezeDeep({
    version: 1 as const, ok, stamp, space: camSpace(), problem,
    proposal: proposal ? JSON.parse(JSON.stringify(proposal)) : null,
    accepted: ok ? accepted : [], layout: ok ? layout : [], diagnostics, before, after,
  });
  internals.set(plan, { targets: tList, ids: tIds, camera, fixed });
  return plan;
}

// --- apply ---------------------------------------------------------------------

type Move = { mobject: Mobject; id: string; dx: number; dy: number };

/** Atomically translate: every move is computed first, applied together, and rolled back if one throws. */
function moveAll(moves: Move[], conv: SpaceConverter, camera: CameraLike, fromRects: Map<string, Rect>):
  { ok: true } | { ok: false; reason: "unprojectable" | "apply-failed"; ids: string[]; detail?: string } {
  const world: Array<{ m: Move; d: [number, number, number] }> = [];
  for (const m of moves) {
    const r = fromRects.get(m.id)!;
    const c = rectCenter(r);
    const z = (m.mobject as any).getCenter?.()[2] ?? 0;
    const a = conv.cameraToWorld(c, { z });
    const b = conv.cameraToWorld({ x: c.x + m.dx, y: c.y + m.dy }, { z });
    if (!a.ok || !b.ok) return { ok: false, reason: "unprojectable", ids: [m.id], detail: "the camera-space move has no world-space equivalent" };
    world.push({ m, d: [b.point[0] - a.point[0], b.point[1] - a.point[1], b.point[2] - a.point[2]] });
  }
  void camera;
  const saved = world.map(({ m }) => m.mobject.getFamily().map((f) => [f, (f as any).points.map((p: number[]) => p.slice())] as const));
  let failedId = moves[0]?.id ?? "";
  try {
    for (const { m, d } of world) { failedId = m.id; m.mobject.shift(d); }
  } catch (e) {
    for (const fam of saved) for (const [f, p] of fam) (f as any).points = p;
    return { ok: false, reason: "apply-failed", ids: [failedId], detail: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true };
}

/**
 * Apply an accepted plan: all targets move or none do. Refuses a rejected plan,
 * and a stale one (an object moved since it was measured). The camera used to
 * convert camera-space moves defaults to the one the plan was measured with.
 */
export function applyPlacement(plan: PlacementPlan, opts: { camera?: CameraLike | null } = {}): PlacementApplication {
  const inner = internals.get(plan);
  if (!plan.ok || !inner) return { ok: false, reason: "plan-rejected", ids: plan.diagnostics.filter((d) => d.severity === "error").flatMap((d) => d.ids) };
  const camera = syncCamera(opts.camera ?? inner.camera);
  const conv = createSpaceConverter(camera, { sync: false });
  const byId = new Map(inner.targets.map((m, k) => [inner.ids[k], m]));
  const stale: string[] = [];
  const fromRects = new Map<string, Rect>();
  for (const a of plan.accepted) {
    const m = byId.get(a.id)!;
    const now = measureCameraRect(m, camera, conv, a.id, plan.stamp.time, plan.stamp.frameIndex);
    const tol = 1e-6 * Math.max(1, a.from.width, a.from.height);
    if (!now.ok || Math.abs(now.rect.x - a.from.x) > tol || Math.abs(now.rect.y - a.from.y) > tol ||
        Math.abs(now.rect.width - a.from.width) > tol || Math.abs(now.rect.height - a.from.height) > tol) stale.push(a.id);
    else fromRects.set(a.id, now.rect);
  }
  if (stale.length) return { ok: false, reason: "stale-measurement", ids: stale };
  const moves: Move[] = plan.accepted.map((a) => ({ mobject: byId.get(a.id)!, id: a.id, dx: a.delta.dx, dy: a.delta.dy }));
  const res = moveAll(moves, conv, camera, fromRects);
  return res.ok ? { ok: true, ids: moves.map((m) => m.id) } : res;
}

// --- scene hook ------------------------------------------------------------------

export interface PlacementHookResult {
  ok: boolean;
  time: number;
  frame: number;
  /** `applied` (new placement), `retained` (failed; last valid geometry restored), `unplaced` (failed, nothing valid yet). */
  outcome: "applied" | "retained" | "unplaced" | "empty";
  /** IDs of the targets that were in the problem. */
  problemIds: string[];
  /** IDs implicated in the failure (empty when ok). */
  affected: string[];
  diagnostics: PlacementDiagnostic[];
  application?: PlacementApplication;
}

export interface PlacementHookOptions extends PlacementOptions {
  /** The objects to place, or a function returning them each frame (supports replace / reparent). */
  targets: ReadonlyArray<Mobject> | (() => ReadonlyArray<Mobject>);
  fixed?: ReadonlyArray<Mobject>;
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

/**
 * Attach a placement hook to a scene. Each frame, after updaters, camera
 * effects and function tracks and before recorders and drawing, it measures
 * the targets, solves, validates and applies atomically. When the plan is
 * rejected it restores the last valid geometry and reports the affected
 * objects. Targets that left the scene are dropped from that frame's problem.
 *
 * The hook writes absolute geometry each evaluation, so animations that
 * assign state each frame (play, function tracks) are unaffected; an updater
 * that integrates motion incrementally sees the placed position as its input.
 */
export function attachPlacementHook(scene: Scene, opts: PlacementHookOptions): PlacementHook {
  let state: PlacementHookState = "active";
  let evaluations = 0;
  let last: PlacementHookResult | null = null;
  let evaluating = false;
  let lastValid: Map<string, { mobject: Mobject; rect: Rect }> | null = null;
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));

  const restore = (time: number, frame: number): void => {
    if (!lastValid) return;
    const camera = syncCamera(opts.camera ?? (scene.camera as unknown as CameraLike) ?? DEFAULT_CAMERA());
    const conv = createSpaceConverter(camera, { sync: false });
    const moves: Move[] = [];
    const from = new Map<string, Rect>();
    for (const [id, v] of lastValid) {
      const now = measureCameraRect(v.mobject, camera, conv, id, time, frame);
      if (!now.ok) continue;
      const dx = v.rect.x - now.rect.x, dy = v.rect.y - now.rect.y;
      if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) continue;
      moves.push({ mobject: v.mobject, id, dx, dy });
      from.set(id, now.rect);
    }
    if (moves.length) moveAll(moves, conv, camera, from);
  };

  const solve = (time: number, frame: number): PlacementHookResult => {
    evaluations++;
    const inScene = sceneFamily(scene);
    const wanted = typeof opts.targets === "function" ? opts.targets() : opts.targets;
    const extra: PlacementDiagnostic[] = [];
    const targets: Mobject[] = [];
    for (const t of wanted) {
      if (inScene.has(t)) targets.push(t);
      else extra.push({ severity: "note", reason: "target-not-in-scene", ids: [idOf(t)] });
    }
    const fixed = (opts.fixed ?? []).filter((f) => inScene.has(f));
    const camera = opts.camera ?? (scene.camera as unknown as CameraLike) ?? null;
    if (targets.length === 0) return { ok: true, time, frame, outcome: "empty", problemIds: [], affected: [], diagnostics: extra };
    const plan = planPlacement(targets, { ...opts, camera, fixed, time, frameIndex: frame });
    const diagnostics = [...extra, ...plan.diagnostics];
    const problemIds = plan.problem.items.filter((i) => i.movable).map((i) => i.id);
    if (plan.ok) {
      const application = applyPlacement(plan, { camera });
      if (application.ok) {
        lastValid = new Map();
        const byId = new Map(targets.map((m) => [idOf(m), m]));
        for (const l of plan.layout) lastValid.set(l.id, { mobject: byId.get(l.id)!, rect: l.rect });
        return { ok: true, time, frame, outcome: "applied", problemIds, affected: [], diagnostics, application };
      }
      restore(time, frame);
      return { ok: false, time, frame, outcome: lastValid ? "retained" : "unplaced", problemIds, affected: application.ids, diagnostics, application };
    }
    restore(time, frame);
    const affected = [...new Set(diagnostics.filter((d) => d.severity === "error").flatMap((d) => d.ids))];
    return { ok: false, time, frame, outcome: lastValid ? "retained" : "unplaced", problemIds, affected: affected.length ? affected : problemIds, diagnostics };
  };

  const run = (time: number, frame: number): PlacementHookResult => {
    if (evaluating) return last ?? { ok: false, time, frame, outcome: "unplaced", problemIds: [], affected: [], diagnostics: [{ severity: "warning", reason: "reentrant", ids: [] }] };
    evaluating = true;
    try {
      const r = solve(time, frame);
      last = r;
      opts.onResult?.(r);
      return r;
    } finally { evaluating = false; }
  };

  const off = scene.observe({
    priority: -100,
    frame(info) {
      if (state === "active") run(info.time, info.frame);
      else if (state === "frozen") restore(info.time, info.frame);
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
