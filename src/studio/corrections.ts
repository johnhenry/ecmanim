// Studio: preview and accept placement corrections without losing authored
// geometry (#208, epic #200). Headless and DOM-free, so it is testable and a
// panel of any kind can sit on top (see `renderCorrectionPanel`, and
// `mountCorrectionPanel` for the Studio harness).
//
// The session never writes the scene except through `accept`,
// `acceptAllCompatible`, `undo`, `redo` and `reset`, each an explicit call.
// Authored positions are recorded the first time an object is touched and are
// never overwritten: `reset` returns every accepted object to them, keeping any
// hand edit made since (a nudge is carried over, not thrown away), and is itself
// one undoable step. Proposals are computed with `planPlacement`, which is
// side-effect free, so previewing (and drawing the proposed-versus-authored
// overlay) cannot change the scene or consume mobject IDs. A proposal is tied to
// the measurements it was made from: after an edit, a font or style change, or
// any change to a shape's geometry, `stale` is true and `accept` refuses until
// `refresh()`. `undo`, `redo` and `reset` refuse (`stale-history`) when the
// objects they would restore were replaced, detached or edited since. Inspection
// works with no provider installed: `proposals` is then empty with
// `provider: false`, and nothing else changes.

import type { Mobject } from "../mobject/Mobject.ts";
import { preserveMobjectIds } from "../mobject/Mobject.ts";
import { VGroup } from "../mobject/VMobject.ts";
import { Arrow } from "../mobject/geometry.ts";
import { Text } from "../mobject/text/Text.ts";
import { DecimalNumber } from "../mobject/value_tracker.ts";
import {
  applyPlacement, categoryOf, inspectFrame, measureAnchors, mobjectId, planPlacement, rectCenter, textMeasurementKey,
} from "../measure/index.ts";
import type {
  AcceptedPlacement, CameraLike, FailureCategory, InspectOptions, InspectProblem, InspectReport, PlacementPlan,
  PlacementSolver, Rect,
} from "../measure/index.ts";
import { cameraPointToWorld, outlineRect } from "../measure/overlay_util.ts";
import type { EditHistory } from "./history.ts";

export interface CorrectionOptions {
  /** The scene's top-level mobjects, or a function returning them (read at every refresh). */
  mobjects: ReadonlyArray<Mobject> | (() => ReadonlyArray<Mobject>);
  /** The camera the frame is drawn with. Used to measure, and to place the overlay where that camera draws it. */
  camera?: CameraLike | null;
  time?: number | null;
  frameIndex?: number | null;
  /** The optional correction provider: any placement solver (Constrain-style adapters included). Omit it and only inspection runs. */
  provider?: PlacementSolver | null;
  safeArea?: Rect;
  /** Passed to every inspection (thresholds, suppressions, intentional overlaps). */
  inspect?: InspectOptions;
  /** One list of steps for all that changes the picture, so that an undo takes back the last one, whoever made it (#158). */
  history?: EditHistory;
  /** Override object IDs. */
  ids?: (m: Mobject) => string;
}

export type Fail = { ok: false; reason: string; category: FailureCategory; detail?: unknown; message?: string };
/** A failure whose category comes from the shared reason table (`REASON_CATEGORY`), so `categoryOf(reason)` always agrees. */
const fail = (reason: string, message?: string, detail?: unknown): Fail => ({ ok: false, reason, category: categoryOf(reason), ...(message ? { message } : {}), ...(detail !== undefined ? { detail } : {}) });
const solverFail = (p: any): Fail => ({ ok: false, reason: p.reason, category: p.category ?? categoryOf(p.reason), ...(p.message ? { message: p.message } : {}), ...(p.detail !== undefined ? { detail: p.detail } : {}) });

export interface DiagnosticView {
  key: string;
  check: InspectProblem["check"];
  severity: InspectProblem["severity"];
  message: string;
  objects: Array<{ id: string; name: string; source: string | null; pinned: boolean; excluded: boolean; movable: boolean }>;
  bounds: Rect[];
  time: number | null;
  frame: number | null;
  threshold: number;
  evidence: InspectProblem["evidence"];
  dismissed: boolean;
}

export interface DiagnosticDetail extends DiagnosticView {
  /** Camera-space anchors of each object (center, edges, corners), so a reader sees what a proposal is relative to. */
  anchors: Record<string, Record<string, { x: number; y: number }>>;
  /** The policies in force: thresholds, safe area, suppressions, whether a provider is installed. */
  policies: { threshold: number; safeArea: Rect | null; suppressions: number; provider: boolean };
  /** The proposal that would move these objects, when there is one. */
  proposals: ProposalView[];
}

export interface ProposalView {
  id: string;
  name: string;
  from: Rect;
  to: Rect;
  delta: { dx: number; dy: number };
}

export type CorrectionState = "idle" | "proposed" | "unavailable";

export type PointSnapshot = Array<{ mobject: Mobject; points: number[][] }>;

export interface HistoryEntry {
  /** `accept` (also accept-all) or `reset`; every one is a single undoable step. */
  kind: "accept" | "reset";
  ids: string[];
  /** World-space centers before and after, by id. */
  before: Record<string, number[]>;
  after: Record<string, number[]>;
  /** Exact point snapshots (undo and redo restore these bit for bit, not by moving back). */
  beforePoints: PointSnapshot;
  afterPoints: PointSnapshot;
  /** The session's authored centers before and after this step, so undo and redo put them back too. */
  authoredBefore: Record<string, number[]>;
  authoredAfter: Record<string, number[]>;
}

export interface OverlayOptions { authored?: boolean; proposed?: boolean; arrows?: boolean }

export type ActionResult = { ok: true } | Fail;

export interface CorrectionSession {
  /** Re-measure and recompute the diagnostics and proposals. Pins, exclusions, dismissals and history are kept. */
  refresh(): void;
  readonly report: InspectReport;
  readonly diagnostics: ReadonlyArray<DiagnosticView>;
  readonly provider: boolean;
  /** True once the scene, a text's font/content/style, or a shape's geometry/style has changed since the last refresh. Proposals are then not accepted. */
  readonly stale: boolean;
  readonly selected: string | null;
  select(key: string | null): DiagnosticDetail | null;
  /** The selected diagnostic's detail (bounds, anchors, source, policies, proposals), or null. */
  readonly detail: DiagnosticDetail | null;
  /** Move the selection (keyboard navigation). Wraps around. */
  next(): string | null;
  prev(): string | null;
  /** The current proposal: side-effect free; `null` when no provider is installed. */
  readonly plan: PlacementPlan | null;
  readonly proposals: ReadonlyArray<ProposalView>;
  /** The reason the provider's plan was rejected, when it was. */
  readonly planFailure: Fail | null;
  /** Diagnostics that would remain after applying every proposal (the provider's own `after` check). */
  readonly unresolvedAfter: ReadonlyArray<string>;
  /** Pin: the object stays where it is and the others are placed around it. `unknown-target` for an ID that is not in the scene. */
  pin(id: string): ActionResult;
  unpin(id: string): ActionResult;
  /** Exclude: the object is never moved and is not an obstacle the provider is told about. */
  exclude(id: string): ActionResult;
  reinclude(id: string): ActionResult;
  dismiss(key: string): void;
  undismiss(key: string): void;
  isPinned(id: string): boolean;
  isExcluded(id: string): boolean;
  /** Apply the proposals for these object IDs (default: the selected diagnostic's). Re-plans for just those, validated. */
  accept(ids?: ReadonlyArray<string>): { ok: true; ids: string[]; remaining: string[] } | Fail;
  /**
   * Apply as many proposals as are compatible with each other. Greedy, in report order: if applying every proposal
   * together is rejected, each object is tried in the order the diagnostics list them and kept when the set so far
   * plus that object still yields a valid plan; the rest are returned as `skipped`. It is not a maximum set: a
   * different order can keep a different (even larger) one.
   */
  acceptAllCompatible(): { ok: true; ids: string[]; skipped: string[]; remaining: string[] } | Fail;
  /** Return every accepted object to its authored position, keeping hand edits made since. One undoable step. */
  reset(): { ok: true; ids: string[] } | Fail;
  undo(): { ok: true; ids: string[] } | Fail;
  redo(): { ok: true; ids: string[] } | Fail;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Authored world-space center of every object accepted and not yet reset. Never overwritten until `reset`. */
  readonly authored: Readonly<Record<string, number[]>>;
  /** After `accept`: diagnostics that are still open, for highlighting. */
  readonly unresolved: ReadonlyArray<string>;
  /**
   * A VGroup of authored (grey) versus proposed (green) outlines with arrows. It is separate from the scene: add it
   * yourself, to the scene or (in Studio) via `player.rerenderCurrentFrame([overlay])`. The rectangles are measured
   * in camera space and are converted to world space through the session's camera, so they land on the right pixels
   * under a panned, zoomed or rolled camera. Building it consumes no mobject IDs (its objects carry negative IDs).
   */
  overlay(opts?: OverlayOptions): VGroup;
  /**
   * Author-readable code for the accepted moves. An object with a unique, valid-identifier `name` becomes
   * `name.shift([dx, dy, dz]);`; any other (no name, a duplicate, not an identifier) becomes a comment with its ID
   * and the shift, never a statement that could move the wrong thing.
   */
  exportCode(): string;
  /** A unified-style text patch of authored versus current centers. */
  exportPatch(): string;
  /** Map a key press to an action; returns the action taken or null. Chords with Ctrl/Meta/Alt other than undo and redo are ignored. */
  handleKey(key: string, mods?: { shift?: boolean; ctrl?: boolean; meta?: boolean; alt?: boolean }): string | null;
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Cheap, order-sensitive 32-bit hash of a point list (rounded to 1e-6), with its length. */
function hashPoints(pts: ReadonlyArray<ReadonlyArray<number>> | undefined): string {
  if (!pts || !pts.length) return "0";
  let h = 2166136261 >>> 0;
  for (const p of pts) {
    for (let i = 0; i < 3; i++) {
      const v = Math.round((p[i] || 0) * 1e6);
      h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
      h = Math.imul(h ^ ((v / 4294967296) | 0), 16777619) >>> 0;
    }
  }
  return `${pts.length}:${h.toString(36)}`;
}
const samePoints = (a: ReadonlyArray<ReadonlyArray<number>> | undefined, b: ReadonlyArray<ReadonlyArray<number>> | undefined): boolean => {
  const x = a ?? [], y = b ?? [];
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) for (let k = 0; k < 3; k++) if ((x[i][k] || 0) !== (y[i][k] || 0)) return false;
  return true;
};
const isText = (m: any): boolean => !!m && (m._isText === true || m instanceof Text || m instanceof DecimalNumber);

const RESERVED = new Set("break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await async implements interface package private protected public arguments eval undefined NaN Infinity".split(" "));

let overlaySeq = 0;

export function createCorrectionSession(opts: CorrectionOptions): CorrectionSession {
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));
  const roots = (): ReadonlyArray<Mobject> => typeof opts.mobjects === "function" ? opts.mobjects() : opts.mobjects;
  const inspectOpts = (): InspectOptions => ({ camera: opts.camera, time: opts.time, frameIndex: opts.frameIndex, ids: idOf, ...(opts.inspect ?? {}) });

  const pinned = new Set<string>();
  const excluded = new Set<string>();
  const dismissed = new Set<string>();
  let authored: Record<string, number[]> = {};
  /** The points of every accepted family member as first found (the authored geometry), by mobject. */
  let authoredPts = new Map<Mobject, number[][]>();
  const undoStack: HistoryEntry[] = [];
  const redoStack: HistoryEntry[] = [];
  let report!: InspectReport;
  let selectedKey: string | null = null;
  let plan: PlacementPlan | null = null;
  let planFailure: Fail | null = null;
  let baseFingerprint = "";
  let unresolved: string[] = [];

  const byId = (): Map<string, Mobject> => {
    const m = new Map<string, Mobject>();
    const walk = (x: Mobject) => { m.set(idOf(x), x); for (const c of x.submobjects) walk(c); };
    for (const r of roots()) walk(r);
    return m;
  };
  const liveSet = (): Set<Mobject> => {
    const s = new Set<Mobject>();
    const walk = (x: Mobject) => { s.add(x); for (const c of x.submobjects) walk(c); };
    for (const r of roots()) walk(r);
    return s;
  };
  /**
   * What proposals depend on: every object's identity, position, geometry (a hash of its points: a shape that was
   * reshaped or restyled changes it too) and style, and every text's measurement key (content, font, size).
   */
  const fingerprint = (): string => {
    const parts: string[] = [];
    const walk = (x: any) => {
      let k = "";
      if (isText(x)) { try { k = textMeasurementKey(x); } catch { k = "?"; } }
      const c = typeof x.getCenter === "function" ? x.getCenter().map(r6).join(",") : "";
      const style = [x.opacity, x.fillOpacity, x.strokeOpacity, x.strokeWidth, x.zIndex, x.fillColor?.toHex?.(), x.strokeColor?.toHex?.()].join(",");
      parts.push(`${idOf(x)}|${c}|${hashPoints(x.points)}|${style}|${k}`);
      for (const s of x.submobjects) walk(s);
    };
    for (const r of roots()) walk(r);
    return parts.join(";");
  };

  const movableIds = (p: InspectProblem): string[] => {
    // A text is what gets moved; shapes named in crossing/covered stay put (they are authored geometry).
    const map = byId();
    return p.objects.map((o) => o.id).filter((id) => isText(map.get(id)));
  };

  const openProblems = (): InspectProblem[] => report.problems.filter((p) => !dismissed.has(p.key));

  const targetsFor = (ids: ReadonlyArray<string>): { targets: Mobject[]; fixed: Mobject[] } => {
    const map = byId();
    const targets = ids.filter((id) => !pinned.has(id) && !excluded.has(id)).map((id) => map.get(id)).filter((m): m is Mobject => !!m);
    const fixed = [...pinned].map((id) => map.get(id)).filter((m): m is Mobject => !!m && !targets.includes(m));
    return { targets, fixed };
  };

  const makePlan = (ids: ReadonlyArray<string>): PlacementPlan | null => {
    if (!opts.provider) return null;
    const { targets, fixed } = targetsFor(ids);
    if (targets.length === 0) return null;
    return planPlacement(targets, {
      solver: opts.provider, fixed, camera: opts.camera, time: opts.time, frameIndex: opts.frameIndex,
      safeArea: opts.safeArea, ids: idOf,
    });
  };

  const allMovable = (): string[] => [...new Set(openProblems().flatMap(movableIds))];
  const failureOf = (p: PlacementPlan | null): Fail | null => p && !p.ok ? solverFail(p) : null;

  const compute = (): void => {
    report = inspectFrame(roots(), inspectOpts());
    baseFingerprint = fingerprint();
    if (selectedKey && !report.problems.some((p) => p.key === selectedKey)) selectedKey = null;
    plan = makePlan(selectedKey ? movableIds(report.problems.find((p) => p.key === selectedKey)!) : allMovable());
    planFailure = failureOf(plan);
    unresolved = [];
  };

  const view = (p: InspectProblem): DiagnosticView => {
    const movable = movableIds(p);
    return {
      key: p.key, check: p.check, severity: p.severity, message: p.message,
      objects: p.objects.map((o) => ({ ...o, pinned: pinned.has(o.id), excluded: excluded.has(o.id), movable: movable.includes(o.id) })),
      bounds: [...p.bounds], time: p.time, frame: p.frame, threshold: p.threshold, evidence: p.evidence, dismissed: dismissed.has(p.key),
    };
  };
  const proposalView = (a: AcceptedPlacement, name: string): ProposalView => ({ id: a.id, name, from: a.from, to: a.to, delta: a.delta });
  const nameOf = (id: string) => { const m = byId().get(id); return (m as any)?.name ?? m?.constructor.name ?? id; };

  const proposalsNow = (): ProposalView[] => plan && plan.ok ? plan.accepted.map((a) => proposalView(a, nameOf(a.id))) : [];

  const buildDetail = (p: InspectProblem): DiagnosticDetail => {
    const anchors: DiagnosticDetail["anchors"] = {};
    const map = byId();
    for (const o of p.objects) {
      const m = map.get(o.id);
      if (!m) continue;
      const a = measureAnchors(m, { id: o.id });
      anchors[o.id] = Object.fromEntries(Object.entries(a.anchors).map(([k, v]) => [k, { x: (v as any).x, y: (v as any).y }]));
    }
    return {
      ...view(p), anchors,
      policies: { threshold: p.threshold, safeArea: opts.safeArea ?? null, suppressions: report.suppressed.length, provider: !!opts.provider },
      proposals: proposalsNow().filter((x) => p.objects.some((o) => o.id === x.id)),
    };
  };

  const family = (ids: string[]): Mobject[] => {
    const map = byId();
    const out: Mobject[] = [];
    const seen = new Set<Mobject>();
    for (const id of ids) for (const f of map.get(id)?.getFamily() ?? []) if (!seen.has(f)) { seen.add(f); out.push(f); }
    return out;
  };
  const snapshotPoints = (ids: string[]): PointSnapshot =>
    family(ids).map((f) => ({ mobject: f, points: ((f as any).points as number[][]).map((p) => p.slice()) }));
  const restorePoints = (snap: PointSnapshot): void => {
    for (const { mobject, points } of snap) (mobject as any).points = points.map((p) => p.slice());
  };
  const centers = (ids: string[]): Record<string, number[]> => {
    const map = byId();
    return Object.fromEntries(ids.map((id) => [id, map.get(id)!.getCenter().slice()]));
  };
  const cloneAuthored = () => ({ authored: Object.fromEntries(Object.entries(authored).map(([k, v]) => [k, v.slice()])), pts: new Map([...authoredPts].map(([m, p]) => [m, p.map((q) => q.slice())] as [Mobject, number[][]])) });

  /** Refuse to restore a snapshot whose objects were replaced, detached or edited since the step was taken. */
  const checkSnapshot = (snap: PointSnapshot, what: string): Fail | null => {
    const live = liveSet();
    for (const { mobject, points } of snap) {
      if (!live.has(mobject)) return fail("stale-history", `${what}: ${idOf(mobject)} was replaced or removed from the scene since`, { id: idOf(mobject), why: "detached" });
      if (!samePoints((mobject as any).points, points)) return fail("stale-history", `${what}: ${idOf(mobject)} was edited since; undoing would discard that edit (reset keeps edits)`, { id: idOf(mobject), why: "modified" });
    }
    return null;
  };

  const record = (kind: HistoryEntry["kind"], ids: string[], before: Record<string, number[]>, beforePoints: PointSnapshot, prior: ReturnType<typeof cloneAuthored>): void => {
    const after = centers(ids);
    undoStack.push({
      kind, ids, before, after, beforePoints, afterPoints: snapshotPoints(ids),
      authoredBefore: prior.authored, authoredAfter: Object.fromEntries(Object.entries(authored).map(([k, v]) => [k, v.slice()])),
    });
    // The authored point map travels with the entry through a side table (it holds Mobject keys).
    pointsBefore.set(undoStack[undoStack.length - 1], prior.pts);
    pointsAfter.set(undoStack[undoStack.length - 1], new Map([...authoredPts]));
    redoStack.length = 0;
    opts.history?.record({ label: kind, undo: undoOwn, redo: redoOwn });
  };
  const pointsBefore = new WeakMap<HistoryEntry, Map<Mobject, number[][]>>();
  const pointsAfter = new WeakMap<HistoryEntry, Map<Mobject, number[][]>>();
  /** Remember each moving object's authored geometry the first time it is touched. */
  const rememberAuthored = (ids: string[], before: Record<string, number[]>, beforePoints: PointSnapshot): void => {
    for (const id of ids) if (!(id in authored)) authored[id] = before[id].slice();
    for (const { mobject, points } of beforePoints) if (!authoredPts.has(mobject)) authoredPts.set(mobject, points.map((p) => p.slice()));
  };

  const finish = (): string[] => {
    const before = new Set(report.problems.map((p) => p.key));
    compute();
    unresolved = report.problems.filter((p) => before.has(p.key) && !dismissed.has(p.key)).map((p) => p.key);
    return unresolved;
  };

  function undoOwn(): { ok: true; ids: string[] } | Fail {
    const e = undoStack[undoStack.length - 1];
    if (!e) return fail("nothing-to-undo");
    const bad = checkSnapshot(e.afterPoints, "undo");
    if (bad) return bad;
    undoStack.pop();
    // A reset step's snapshot covers the whole authored family; an accept step's covers what it moved.
    restorePoints(e.beforePoints);
    authored = Object.fromEntries(Object.entries(e.authoredBefore).map(([k, v]) => [k, v.slice()]));
    authoredPts = new Map(pointsBefore.get(e) ?? []);
    redoStack.push(e);
    finish();
    return { ok: true, ids: e.ids };
  }
  function redoOwn(): { ok: true; ids: string[] } | Fail {
    const e = redoStack[redoStack.length - 1];
    if (!e) return fail("nothing-to-redo");
    const bad = checkSnapshot(e.beforePoints, "redo");
    if (bad) return bad;
    redoStack.pop();
    restorePoints(e.afterPoints);
    authored = Object.fromEntries(Object.entries(e.authoredAfter).map(([k, v]) => [k, v.slice()]));
    authoredPts = new Map(pointsAfter.get(e) ?? []);
    undoStack.push(e);
    finish();
    return { ok: true, ids: e.ids };
  }
  /** With a shared history, the last step is undone, whoever made it. */
  const through = (what: "undo" | "redo"): { ok: true; ids: string[] } | Fail => {
    const r = opts.history![what]();
    if (!r.ok) return "category" in r ? r as Fail : fail(`nothing-to-${what}`);
    finish();
    return r;
  };

  const knownTarget = (id: string): ActionResult => byId().has(id) ? { ok: true } : fail("unknown-target", `no object ${id} in the scene`, { id });
  const reselect = () => { if (selectedKey) session.select(selectedKey); };

  const apply = (p: PlacementPlan & { ok: true }): { moving: string[] } | Fail => {
    const moving = p.accepted.map((a) => a.id);
    const before = centers(moving), bp = snapshotPoints(moving);
    const prior = cloneAuthored();
    const res = applyPlacement(p, { camera: opts.camera });
    if (!res.ok) return solverFail(res);
    rememberAuthored(moving, before, bp);
    record("accept", moving, before, bp, prior);
    return { moving };
  };

  const session: CorrectionSession = {
    refresh() { compute(); },
    get report() { return report; },
    get diagnostics() { return report.problems.map(view); },
    get provider() { return !!opts.provider; },
    get stale() { return fingerprint() !== baseFingerprint; },
    get selected() { return selectedKey; },
    get detail() { const p = selectedKey ? report.problems.find((x) => x.key === selectedKey) : null; return p ? buildDetail(p) : null; },
    select(key) {
      selectedKey = key;
      if (key === null) { plan = makePlan(allMovable()); planFailure = failureOf(plan); return null; }
      const p = report.problems.find((x) => x.key === key);
      if (!p) { selectedKey = null; return null; }
      plan = makePlan(movableIds(p));
      planFailure = failureOf(plan);
      return buildDetail(p);
    },
    next() { const o = openProblems(); if (!o.length) return null; const i = o.findIndex((p) => p.key === selectedKey); const k = o[(i + 1) % o.length].key; session.select(k); return k; },
    prev() { const o = openProblems(); if (!o.length) return null; const i = o.findIndex((p) => p.key === selectedKey); const k = o[(i <= 0 ? o.length : i) - 1].key; session.select(k); return k; },
    get plan() { return plan; },
    get proposals() { return proposalsNow(); },
    get planFailure() { return planFailure; },
    get unresolvedAfter() { return plan && plan.ok && plan.after ? plan.after.problems.map((p) => p.key) : []; },
    pin(id) { const k = knownTarget(id); if (!k.ok) return k; pinned.add(id); excluded.delete(id); reselect(); return { ok: true }; },
    unpin(id) { const k = knownTarget(id); if (!k.ok) return k; pinned.delete(id); reselect(); return { ok: true }; },
    exclude(id) { const k = knownTarget(id); if (!k.ok) return k; excluded.add(id); pinned.delete(id); reselect(); return { ok: true }; },
    reinclude(id) { const k = knownTarget(id); if (!k.ok) return k; excluded.delete(id); reselect(); return { ok: true }; },
    dismiss(key) { dismissed.add(key); if (selectedKey === key) selectedKey = null; },
    undismiss(key) { dismissed.delete(key); },
    isPinned: (id) => pinned.has(id),
    isExcluded: (id) => excluded.has(id),
    accept(ids) {
      if (!opts.provider) return fail("no-provider", "no correction provider is installed; inspection still works");
      if (session.stale) return fail("stale-proposal", "the scene, a font or a shape changed since these proposals were made; call refresh()");
      if (ids) {
        const map = byId();
        const unknown = ids.filter((id) => !map.has(id));
        if (unknown.length) return fail("unknown-target", `no object ${unknown.join(", ")} in the scene`, { ids: unknown });
      }
      const wanted = ids ? [...ids] : selectedKey ? movableIds(report.problems.find((p) => p.key === selectedKey)!) : allMovable();
      const p = makePlan(wanted);
      if (!p) return fail("nothing-to-accept", "no movable object is selected (pinned and excluded objects are never moved)");
      if (!p.ok) return solverFail(p);
      const r = apply(p);
      if ("ok" in r) return r;
      return { ok: true, ids: r.moving, remaining: finish() };
    },
    acceptAllCompatible() {
      if (!opts.provider) return fail("no-provider", "no correction provider is installed; inspection still works");
      if (session.stale) return fail("stale-proposal", "the scene, a font or a shape changed since these proposals were made; call refresh()");
      const all = allMovable().filter((id) => !pinned.has(id) && !excluded.has(id));
      if (!all.length) return fail("nothing-to-accept", "no movable object has an open diagnostic");
      const full = makePlan(all);
      let chosen: string[] = [];
      const skipped: string[] = [];
      if (full && full.ok) chosen = all;
      else {
        // Greedy, in report order: keep each object whose addition still yields a valid plan.
        for (const id of all) {
          const trial = makePlan([...chosen, id]);
          if (trial && trial.ok) chosen.push(id); else skipped.push(id);
        }
      }
      if (!chosen.length) return fail("no-compatible-proposal", "no proposal is valid on its own", { skipped });
      const p = makePlan(chosen)!;
      if (!p.ok) return solverFail(p);
      const r = apply(p);
      if ("ok" in r) return r;
      return { ok: true, ids: r.moving, skipped, remaining: finish() };
    },
    reset() {
      const ids = Object.keys(authored);
      if (!ids.length) return fail("nothing-to-reset", "nothing was accepted");
      const live = liveSet();
      for (const m of authoredPts.keys()) if (!live.has(m)) return fail("stale-history", `reset: ${idOf(m)} was replaced or removed from the scene since`, { id: idOf(m), why: "detached" });
      const beforePoints: PointSnapshot = [...authoredPts.keys()].map((mobject) => ({ mobject, points: ((mobject as any).points as number[][]).map((p) => p.slice()) }));
      const beforeC = centers(ids);
      const prior = cloneAuthored();
      // What we last left each object at: the newest accept step since the previous reset that touched it.
      const lastApplied = new Map<Mobject, number[][]>();
      for (let i = undoStack.length - 1; i >= 0; i--) {
        const e = undoStack[i];
        if (e.kind === "reset") break;
        for (const { mobject, points } of e.afterPoints) if (!lastApplied.has(mobject)) lastApplied.set(mobject, points);
      }
      for (const [mobject, base] of authoredPts) {
        const cur = (mobject as any).points as number[][];
        const applied = lastApplied.get(mobject);
        if (!applied || samePoints(cur, applied)) (mobject as any).points = base.map((p) => p.slice()); // untouched since: bit-exact
        else {
          // Hand-edited since: carry the edit over by moving the geometry back by the distance we moved it.
          const d = [0, 1, 2].map((k) => (base[0]?.[k] || 0) - (applied[0]?.[k] || 0));
          (mobject as any).points = cur.map((p) => [p[0] + d[0], p[1] + d[1], (p[2] || 0) + d[2]]);
        }
      }
      authored = {};
      authoredPts = new Map();
      record("reset", ids, beforeC, beforePoints, prior);
      finish();
      return { ok: true, ids };
    },
    undo() { return opts.history ? through("undo") : undoOwn(); },
    redo() { return opts.history ? through("redo") : redoOwn(); },
    get canUndo() { return opts.history ? opts.history.canUndo : undoStack.length > 0; },
    get canRedo() { return opts.history ? opts.history.canRedo : redoStack.length > 0; },
    get authored() { return authored; },
    get unresolved() { return unresolved; },
    overlay(o = {}) {
      const showAuthored = o.authored ?? true, showProposed = o.proposed ?? true, showArrows = o.arrows ?? true;
      const proposals = proposalsNow();
      // Scratch geometry: built without consuming IDs from the scene's counter, then given IDs of its own (negative,
      // so they can never equal a scene object's) in case the caller does add it to a scene.
      const g = preserveMobjectIds(() => {
        const group = new VGroup();
        for (const p of proposals) {
          if (showAuthored) { const b = outlineRect(p.from, opts.camera, { color: "#9AA0A6", strokeWidth: 2, opacity: 0.8 }); if (b) group.add(b); }
          if (showProposed) { const b = outlineRect(p.to, opts.camera, { color: "#34C759", strokeWidth: 2 }); if (b) group.add(b); }
          if (showArrows) {
            const a = rectCenter(p.from), b = rectCenter(p.to);
            if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) {
              const wa = cameraPointToWorld(a, opts.camera), wb = cameraPointToWorld(b, opts.camera);
              if (wa && wb) group.add(new Arrow(wa, wb, { color: "#34C759", strokeWidth: 3 }));
            }
          }
        }
        return group;
      });
      for (const m of g.getFamily()) (m as any).id = -(++overlaySeq);
      return g;
    },
    exportCode() {
      const map = byId();
      const nameCount = new Map<string, number>();
      for (const m of map.values()) { const n = (m as any).name; if (typeof n === "string") nameCount.set(n, (nameCount.get(n) ?? 0) + 1); }
      const lines: string[] = ["// Placement corrections accepted in Studio. Authored positions are the 'was' values."];
      for (const [id, was] of Object.entries(authored)) {
        const m = map.get(id);
        if (!m) continue;
        const now = m.getCenter();
        const d = [now[0] - was[0], now[1] - was[1], now[2] - was[2]].map(r6);
        const name = (m as any).name as unknown;
        lines.push(`// ${id}: was [${was.map(r6).join(", ")}]`);
        if (typeof name === "string" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) && !RESERVED.has(name) && nameCount.get(name) === 1) {
          lines.push(`${name}.shift([${d.join(", ")}]);`);
        } else {
          lines.push(`// ${id}${typeof name === "string" && name ? ` (name "${name}")` : ""}: shift([${d.join(", ")}]) -- not exported as code: ${typeof name !== "string" || !name ? "it has no name" : nameCount.get(name)! > 1 ? "its name is shared with another object" : "its name is not a usable identifier"}`);
        }
      }
      return lines.join("\n") + "\n";
    },
    exportPatch() {
      const map = byId();
      const out: string[] = ["--- authored", "+++ corrected"];
      for (const [id, was] of Object.entries(authored)) {
        const m = map.get(id);
        if (!m) continue;
        const now = m.getCenter();
        out.push(`@@ ${id} @@`, `-center [${was.map(r6).join(", ")}]`, `+center [${now.map(r6).join(", ")}]`);
      }
      return out.join("\n") + "\n";
    },
    handleKey(key, mods = {}) {
      const cmd = !!(mods.ctrl || mods.meta);
      const k = mods.shift && key.length === 1 ? key.toUpperCase() : key;
      if (cmd && !mods.alt && (k === "z" || k === "Z")) { if (mods.shift) { session.redo(); return "redo"; } session.undo(); return "undo"; }
      if (cmd || mods.alt) return null; // browser and OS chords (Ctrl+R reload, Cmd+A select all, ...) are not ours
      switch (k) {
        case "ArrowDown": case "j": session.next(); return "next";
        case "ArrowUp": case "k": session.prev(); return "prev";
        case "a": session.accept(); return "accept";
        case "A": session.acceptAllCompatible(); return "accept-all";
        case "d": if (selectedKey) { session.dismiss(selectedKey); return "dismiss"; } return null;
        case "z": session.undo(); return "undo";
        case "Z": case "y": session.redo(); return "redo";
        case "r": session.reset(); return "reset";
        case "p": case "e": {
          const p = selectedKey ? report.problems.find((x) => x.key === selectedKey) : null;
          const id = p ? movableIds(p)[0] : undefined;
          if (!id) return null;
          if (k === "p") { if (pinned.has(id)) session.unpin(id); else session.pin(id); return pinned.has(id) ? "pin" : "unpin"; }
          if (excluded.has(id)) session.reinclude(id); else session.exclude(id);
          return excluded.has(id) ? "exclude" : "reinclude";
        }
        default: return null;
      }
    },
  };
  compute();
  return session;
}

// --- DOM panel ----------------------------------------------------------------------------------------------------

export interface PanelOptions {
  /** Called after every action and render, so the host can redraw the overlay. */
  onChange?: (state: { overlay: Required<OverlayOptions> }) => void;
}

export interface CorrectionPanel {
  root: any;
  render(): void;
  /** The overlay toggles as the panel has them set (authored outlines, proposed outlines, arrows). */
  readonly overlayOptions: Required<OverlayOptions>;
}

/**
 * A DOM panel over a session: diagnostics list, a detail view of the selected one (bounds, anchors, source,
 * time, policies), proposed-versus-authored rows, pin and exclude toggles per movable object, overlay toggles,
 * and buttons for every action. Pass any `document`. Keyboard handling is `session.handleKey`. Failed actions
 * show their reason and category in `[data-error]`.
 */
export function renderCorrectionPanel(session: CorrectionSession, doc: any, popts: PanelOptions = {}): CorrectionPanel {
  const root = doc.createElement("div");
  root.setAttribute("data-ecmanim", "correction-panel");
  root.tabIndex = 0;
  const overlayOptions: Required<OverlayOptions> = { authored: true, proposed: true, arrows: true };
  let lastError: Fail | null = null;
  const el = (tag: string, attrs: Record<string, string> = {}, text?: string) => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const note = (r: any) => { lastError = r && r.ok === false ? r : null; };
  const f2 = (n: number) => n.toFixed(2);
  const rectText = (r: Rect) => `(${f2(r.x)}, ${f2(r.y)}) ${f2(r.width)} x ${f2(r.height)}`;
  const render = () => {
    root.textContent = "";
    const head = el("div", {}, session.provider ? `${session.diagnostics.length} diagnostics` : `${session.diagnostics.length} diagnostics (no correction provider installed)`);
    root.appendChild(head);
    if (session.stale) root.appendChild(el("div", { "data-stale": "" }, "Scene changed: proposals are stale."));
    if (lastError) root.appendChild(el("div", { "data-error": lastError.reason, "data-category": lastError.category }, `${lastError.reason} (${lastError.category})${lastError.message ? `: ${lastError.message}` : ""}`));
    const list = el("ul");
    for (const d of session.diagnostics) {
      const li = el("li", { "data-key": d.key }, `${d.severity} ${d.check}: ${d.message}${d.dismissed ? " (dismissed)" : ""}`);
      if (d.key === session.selected) li.setAttribute("data-selected", "");
      if (session.unresolved.includes(d.key)) li.setAttribute("data-unresolved", "");
      li.onclick = () => { session.select(d.key); lastError = null; render(); };
      list.appendChild(li);
    }
    root.appendChild(list);

    const detail = session.detail;
    if (detail) {
      const box = el("div", { "data-detail": detail.key });
      box.appendChild(el("div", {}, `${detail.check} (${detail.severity})${detail.time != null ? ` at ${f2(detail.time)} s` : ""}${detail.frame != null ? `, frame ${detail.frame}` : ""}; threshold ${detail.threshold}`));
      detail.bounds.forEach((b, i) => box.appendChild(el("div", { "data-bounds": String(i) }, `bounds ${i + 1}: ${rectText(b)}`)));
      for (const o of detail.objects) {
        const row = el("div", { "data-object": o.id });
        row.appendChild(el("span", {}, `${o.name} [${o.id}]${o.source ? ` at ${o.source}` : ""}${o.movable ? "" : " (fixed: authored geometry)"}`));
        const a = detail.anchors[o.id];
        if (a?.center) row.appendChild(el("span", { "data-anchor": "center" }, ` center (${f2(a.center.x)}, ${f2(a.center.y)})`));
        if (o.movable) {
          const pin = el("button", { "data-action": "pin", "data-id": o.id }, o.pinned ? "Unpin" : "Pin");
          pin.onclick = () => { note(o.pinned ? session.unpin(o.id) : session.pin(o.id)); render(); };
          const ex = el("button", { "data-action": "exclude", "data-id": o.id }, o.excluded ? "Reinclude" : "Exclude");
          ex.onclick = () => { note(o.excluded ? session.reinclude(o.id) : session.exclude(o.id)); render(); };
          row.appendChild(pin); row.appendChild(ex);
        }
        box.appendChild(row);
      }
      const pol = detail.policies;
      box.appendChild(el("div", { "data-policies": "" }, `policies: threshold ${pol.threshold}, safe area ${pol.safeArea ? rectText(pol.safeArea) : "none"}, ${pol.suppressions} suppressed, ${pol.provider ? "provider installed" : "no provider"}`));
      root.appendChild(box);
    }
    if (session.planFailure) root.appendChild(el("div", { "data-plan-failure": session.planFailure.reason }, `no proposal: ${session.planFailure.reason} (${session.planFailure.category})`));
    for (const p of session.proposals) {
      root.appendChild(el("div", { "data-proposal": p.id }, `${p.name}: (${f2(p.from.x)}, ${f2(p.from.y)}) -> (${f2(p.to.x)}, ${f2(p.to.y)})`));
    }

    const toggles = el("div", { "data-overlay-toggles": "" });
    for (const k of ["authored", "proposed", "arrows"] as const) {
      const label = el("label");
      const box = el("input", { type: "checkbox", "data-toggle": k });
      box.checked = overlayOptions[k];
      box.onchange = () => { overlayOptions[k] = !!box.checked; popts.onChange?.({ overlay: overlayOptions }); };
      label.appendChild(box); label.appendChild(doc.createTextNode(` ${k} `));
      toggles.appendChild(label);
    }
    root.appendChild(toggles);

    const btn = (label: string, fn: () => unknown) => { const b = el("button", { "data-action": label.toLowerCase().replace(/ /g, "-") }, label); b.onclick = () => { note(fn()); render(); }; root.appendChild(b); return b; };
    btn("Accept", () => session.accept());
    btn("Accept all compatible", () => session.acceptAllCompatible());
    btn("Dismiss", () => { if (session.selected) session.dismiss(session.selected); });
    btn("Undo", () => session.undo());
    btn("Redo", () => session.redo());
    btn("Reset", () => session.reset());
    btn("Refresh", () => { session.refresh(); });
    popts.onChange?.({ overlay: overlayOptions });
  };
  root.addEventListener?.("keydown", (e: any) => {
    const tag = String(e.target?.tagName ?? "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (session.handleKey(e.key, { shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey })) { e.preventDefault?.(); render(); }
  });
  render();
  return { root, render, overlayOptions };
}

// --- Studio mount -------------------------------------------------------------------------------------------------

/** What `mountCorrectionPanel` needs from a Player (`<manim-player>.player`). */
export interface CorrectionPlayerLike {
  readonly camera: CameraLike | null;
  /** The live mobjects of the displayed (final) frame. */
  readonly liveMobjects: Mobject[] | null;
  /** Re-draw the live frame, with extra mobjects (the overlay) drawn on top. */
  rerenderCurrentFrame(extra?: Mobject[]): void;
}

export interface MountOptions {
  player: CorrectionPlayerLike;
  /** Element to append the panel to. */
  container: any;
  doc?: any;
  provider?: PlacementSolver | null;
  safeArea?: Rect;
  inspect?: InspectOptions;
  /** See `CorrectionOptions.history`. */
  history?: EditHistory;
}

export interface MountedCorrections {
  session: CorrectionSession;
  panel: CorrectionPanel;
  /** Redraw the live frame and the overlay (the panel calls it after every action). */
  redraw(): void;
  dispose(): void;
}

/**
 * Mount the correction panel on a Studio player: a session over the player's live mobjects and camera, the DOM
 * panel appended to `container`, and the overlay drawn on top of the frame through the player's own camera (so it
 * is right under a panned or zoomed one). Corrections edit the live frame the player is showing; the recorded
 * frames are not rewritten, so use `exportCode()` to carry an accepted move back into the scene source.
 */
export function mountCorrectionPanel(o: MountOptions): MountedCorrections {
  const doc = o.doc ?? (globalThis as any).document;
  const session = createCorrectionSession({
    mobjects: () => o.player.liveMobjects ?? [], camera: o.player.camera, provider: o.provider ?? null, safeArea: o.safeArea, inspect: o.inspect, history: o.history,
  });
  let panel!: CorrectionPanel;
  const redraw = () => { o.player.rerenderCurrentFrame([session.overlay(panel ? panel.overlayOptions : undefined)]); };
  panel = renderCorrectionPanel(session, doc, { onChange: redraw });
  o.container.appendChild(panel.root);
  return { session, panel, redraw, dispose: () => { try { o.container.removeChild(panel.root); } catch { /* already gone */ } } };
}
