// Studio: preview and accept placement corrections without losing authored
// geometry (#208, epic #200). Headless and DOM-free, so it is testable and a
// panel of any kind can sit on top (see `renderCorrectionPanel`).
//
// The session never writes the scene except through `accept`, `undo`, `redo`
// and `reset`, each an explicit call. Authored positions are recorded the first
// time an object is touched and are never overwritten: `reset` returns every
// accepted object to them. Proposals are computed with `planPlacement`, which is
// side-effect free, so previewing (and drawing the proposed-versus-authored
// overlay) cannot change the scene. A proposal is tied to the measurements it was
// made from; after any edit or font change `stale` is true and `accept` refuses
// until `refresh()`. Inspection works with no provider installed: `proposals`
// is then empty with `provider: false`, and nothing else changes.

import type { Mobject } from "../mobject/Mobject.ts";
import { VGroup } from "../mobject/VMobject.ts";
import { Rectangle } from "../mobject/geometry.ts";
import { Arrow } from "../mobject/geometry.ts";
import {
  applyPlacement, inspectFrame, measureAnchors, mobjectId, planPlacement, rectCenter, textMeasurementKey,
} from "../measure/index.ts";
import type {
  AcceptedPlacement, CameraLike, FailureCategory, InspectOptions, InspectProblem, InspectReport, PlacementPlan,
  PlacementSolver, Rect,
} from "../measure/index.ts";

export interface CorrectionOptions {
  /** The scene's top-level mobjects, or a function returning them (read at every refresh). */
  mobjects: ReadonlyArray<Mobject> | (() => ReadonlyArray<Mobject>);
  camera?: CameraLike | null;
  time?: number | null;
  frameIndex?: number | null;
  /** The optional correction provider: any placement solver (Constrain-style adapters included). Omit it and only inspection runs. */
  provider?: PlacementSolver | null;
  safeArea?: Rect;
  /** Passed to every inspection (thresholds, suppressions, intentional overlaps). */
  inspect?: InspectOptions;
  /** Override object IDs. */
  ids?: (m: Mobject) => string;
}

export type Fail = { ok: false; reason: string; category: FailureCategory; detail?: unknown; message?: string };
const fail = (reason: string, category: FailureCategory, message?: string, detail?: unknown): Fail => ({ ok: false, reason, category, ...(message ? { message } : {}), ...(detail !== undefined ? { detail } : {}) });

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

export interface HistoryEntry {
  kind: "accept";
  ids: string[];
  /** World-space centers before and after, by id. */
  before: Record<string, number[]>;
  after: Record<string, number[]>;
  /** Exact point snapshots (undo and redo restore these bit for bit, not by moving back). */
  beforePoints?: PointSnapshot;
  afterPoints?: PointSnapshot;
}
export type PointSnapshot = Array<{ mobject: Mobject; points: number[][] }>;

export interface OverlayOptions { authored?: boolean; proposed?: boolean; arrows?: boolean }

export interface CorrectionSession {
  /** Re-measure and recompute the diagnostics and proposals. Pins, exclusions, dismissals and history are kept. */
  refresh(): void;
  readonly report: InspectReport;
  readonly diagnostics: ReadonlyArray<DiagnosticView>;
  readonly provider: boolean;
  /** True once the scene or a text's font/content/style has changed since the last refresh. Proposals are then not accepted. */
  readonly stale: boolean;
  readonly selected: string | null;
  select(key: string | null): DiagnosticDetail | null;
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
  pin(id: string): void;
  unpin(id: string): void;
  exclude(id: string): void;
  reinclude(id: string): void;
  dismiss(key: string): void;
  undismiss(key: string): void;
  isPinned(id: string): boolean;
  isExcluded(id: string): boolean;
  /** Apply the proposals for these object IDs (default: the selected diagnostic's). Re-plans for just those, validated. */
  accept(ids?: ReadonlyArray<string>): { ok: true; ids: string[]; remaining: string[] } | Fail;
  /** Apply the largest set of proposals that are compatible with each other, one object at a time. */
  acceptAllCompatible(): { ok: true; ids: string[]; skipped: string[]; remaining: string[] } | Fail;
  /** Return every accepted object to its authored position. */
  reset(): { ok: true; ids: string[] } | Fail;
  undo(): { ok: true; ids: string[] } | Fail;
  redo(): { ok: true; ids: string[] } | Fail;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Authored world-space center of every object ever accepted. Never overwritten until `reset`. */
  readonly authored: Readonly<Record<string, number[]>>;
  /** After `accept`: diagnostics that are still open, for highlighting. */
  readonly unresolved: ReadonlyArray<string>;
  /** A VGroup of authored (grey) versus proposed (accent) outlines with arrows. Separate from the scene: add it yourself. */
  overlay(opts?: OverlayOptions): VGroup;
  /** Author-readable code for the accepted moves, e.g. `alpha.shift([0.5, -0.2, 0]);`. */
  exportCode(): string;
  /** A unified-style text patch of authored versus current centers. */
  exportPatch(): string;
  /** Map a key press to an action; returns the action taken or null. */
  handleKey(key: string, mods?: { shift?: boolean; ctrl?: boolean }): string | null;
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function createCorrectionSession(opts: CorrectionOptions): CorrectionSession {
  const idOf = opts.ids ?? ((m: Mobject) => mobjectId(m));
  const roots = (): ReadonlyArray<Mobject> => typeof opts.mobjects === "function" ? opts.mobjects() : opts.mobjects;
  const inspectOpts = (): InspectOptions => ({ camera: opts.camera, time: opts.time, frameIndex: opts.frameIndex, ids: idOf, ...(opts.inspect ?? {}) });

  const pinned = new Set<string>();
  const excluded = new Set<string>();
  const dismissed = new Set<string>();
  const authored: Record<string, number[]> = {};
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
  /** A cheap identity of what proposals depend on: each top-level object's position and every text's measurement key. */
  const fingerprint = (): string => {
    const parts: string[] = [];
    const walk = (x: any) => {
      let k = "";
      if (x && (x._isText || x.constructor?.name === "Text")) { try { k = textMeasurementKey(x); } catch { k = "?"; } }
      const c = typeof x.getCenter === "function" ? x.getCenter().map(r6).join(",") : "";
      parts.push(`${idOf(x)}|${c}|${k}`);
      for (const s of x.submobjects) walk(s);
    };
    for (const r of roots()) walk(r);
    return parts.join(";");
  };

  const movableIds = (p: InspectProblem): string[] => {
    // A text is what gets moved; shapes named in crossing/covered stay put (they are authored geometry).
    const map = byId();
    return p.objects.map((o) => o.id).filter((id) => {
      const m: any = map.get(id);
      return !!m && (m._isText || m.constructor?.name === "Text" || m.constructor?.name === "MarkupText" || m.constructor?.name === "Paragraph");
    });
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

  const compute = (): void => {
    report = inspectFrame(roots(), inspectOpts());
    baseFingerprint = fingerprint();
    plan = makePlan(selectedKey ? movableIds(report.problems.find((p) => p.key === selectedKey) ?? ({ objects: [] } as any)) : allMovable());
    if (selectedKey && !report.problems.some((p) => p.key === selectedKey)) selectedKey = null;
    planFailure = plan && !plan.ok ? fail((plan as any).reason, (plan as any).category, (plan as any).message, (plan as any).detail) : null;
    unresolved = [];
  };

  const view = (p: InspectProblem): DiagnosticView => ({
    key: p.key, check: p.check, severity: p.severity, message: p.message,
    objects: p.objects.map((o) => ({ ...o, pinned: pinned.has(o.id), excluded: excluded.has(o.id), movable: movableIds(p).includes(o.id) })),
    bounds: [...p.bounds], time: p.time, frame: p.frame, threshold: p.threshold, evidence: p.evidence, dismissed: dismissed.has(p.key),
  });
  const proposalView = (a: AcceptedPlacement, name: string): ProposalView => ({ id: a.id, name, from: a.from, to: a.to, delta: a.delta });
  const nameOf = (id: string) => (byId().get(id) as any)?.name ?? byId().get(id)?.constructor.name ?? id;

  const proposalsNow = (): ProposalView[] => plan && plan.ok ? plan.accepted.map((a) => proposalView(a, nameOf(a.id))) : [];

  const snapshotPoints = (ids: string[]): PointSnapshot => {
    const map = byId();
    const out: PointSnapshot = [];
    const seen = new Set<Mobject>();
    for (const id of ids) for (const f of map.get(id)?.getFamily() ?? []) {
      if (seen.has(f)) continue;
      seen.add(f);
      out.push({ mobject: f, points: (f as any).points.map((p: number[]) => p.slice()) });
    }
    return out;
  };
  const restorePoints = (snap: PointSnapshot): void => {
    for (const { mobject, points } of snap) (mobject as any).points = points.map((p) => p.slice());
  };
  const record = (ids: string[], before: Record<string, number[]>, beforePoints: PointSnapshot): void => {
    const map = byId();
    const after: Record<string, number[]> = {};
    for (const id of ids) {
      if (!(id in authored)) authored[id] = before[id].slice();
      after[id] = map.get(id)!.getCenter().slice();
    }
    undoStack.push({ kind: "accept", ids, before, after, beforePoints, afterPoints: snapshotPoints(ids) });
    redoStack.length = 0;
  };
  const centers = (ids: string[]): Record<string, number[]> => {
    const map = byId();
    return Object.fromEntries(ids.map((id) => [id, map.get(id)!.getCenter().slice()]));
  };
  const moveTo = (c: Record<string, number[]>): void => {
    const map = byId();
    for (const [id, v] of Object.entries(c)) map.get(id)?.moveTo(v);
  };

  const finish = (): string[] => {
    const before = new Set(report.problems.map((p) => p.key));
    compute();
    unresolved = report.problems.filter((p) => before.has(p.key) && !dismissed.has(p.key)).map((p) => p.key);
    return unresolved;
  };

  const session: CorrectionSession = {
    refresh() { compute(); },
    get report() { return report; },
    get diagnostics() { return report.problems.map(view); },
    get provider() { return !!opts.provider; },
    get stale() { return fingerprint() !== baseFingerprint; },
    get selected() { return selectedKey; },
    select(key) {
      selectedKey = key;
      if (key === null) { plan = makePlan(allMovable()); planFailure = plan && !plan.ok ? fail((plan as any).reason, (plan as any).category, (plan as any).message, (plan as any).detail) : null; return null; }
      const p = report.problems.find((x) => x.key === key);
      if (!p) { selectedKey = null; return null; }
      plan = makePlan(movableIds(p));
      planFailure = plan && !plan.ok ? fail((plan as any).reason, (plan as any).category, (plan as any).message, (plan as any).detail) : null;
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
    },
    next() { const o = openProblems(); if (!o.length) return null; const i = o.findIndex((p) => p.key === selectedKey); const k = o[(i + 1) % o.length].key; session.select(k); return k; },
    prev() { const o = openProblems(); if (!o.length) return null; const i = o.findIndex((p) => p.key === selectedKey); const k = o[(i <= 0 ? o.length : i) - 1].key; session.select(k); return k; },
    get plan() { return plan; },
    get proposals() { return proposalsNow(); },
    get planFailure() { return planFailure; },
    get unresolvedAfter() { return plan && plan.ok && plan.after ? plan.after.problems.map((p) => p.key) : []; },
    pin(id) { pinned.add(id); excluded.delete(id); session.select(selectedKey); },
    unpin(id) { pinned.delete(id); session.select(selectedKey); },
    exclude(id) { excluded.add(id); pinned.delete(id); session.select(selectedKey); },
    reinclude(id) { excluded.delete(id); session.select(selectedKey); },
    dismiss(key) { dismissed.add(key); if (selectedKey === key) selectedKey = null; },
    undismiss(key) { dismissed.delete(key); },
    isPinned: (id) => pinned.has(id),
    isExcluded: (id) => excluded.has(id),
    accept(ids) {
      if (!opts.provider) return fail("no-provider", "missing", "no correction provider is installed; inspection still works");
      if (session.stale) return fail("stale-proposal", "conflict", "the scene or a font changed since these proposals were made; call refresh()");
      const wanted = ids ? [...ids] : selectedKey ? movableIds(report.problems.find((p) => p.key === selectedKey)!) : allMovable();
      const p = makePlan(wanted);
      if (!p) return fail("nothing-to-accept", "missing", "no movable object is selected (pinned and excluded objects are never moved)");
      if (!p.ok) return fail((p as any).reason, (p as any).category, (p as any).message, (p as any).detail);
      const moving = p.accepted.map((a) => a.id);
      const before = centers(moving), bp = snapshotPoints(moving);
      const res = applyPlacement(p, { camera: opts.camera });
      if (!res.ok) return fail(res.reason, res.category, res.message, res.detail);
      record(moving, before, bp);
      return { ok: true, ids: moving, remaining: finish() };
    },
    acceptAllCompatible() {
      if (!opts.provider) return fail("no-provider", "missing", "no correction provider is installed; inspection still works");
      if (session.stale) return fail("stale-proposal", "conflict", "the scene or a font changed since these proposals were made; call refresh()");
      const all = allMovable().filter((id) => !pinned.has(id) && !excluded.has(id));
      const full = makePlan(all);
      let chosen: string[] = [];
      const skipped: string[] = [];
      if (full && full.ok) chosen = all;
      else {
        // greedy: keep each object whose addition still yields a valid plan
        for (const id of all) {
          const trial = makePlan([...chosen, id]);
          if (trial && trial.ok) chosen.push(id); else skipped.push(id);
        }
      }
      if (!chosen.length) return fail("nothing-to-accept", "conflict", "no proposal is compatible", { skipped });
      const p = makePlan(chosen)!;
      const moving = (p as any).accepted.map((a: AcceptedPlacement) => a.id) as string[];
      const before = centers(moving), bp = snapshotPoints(moving);
      const res = applyPlacement(p, { camera: opts.camera });
      if (!res.ok) return fail(res.reason, res.category, res.message, res.detail);
      record(moving, before, bp);
      return { ok: true, ids: moving, skipped, remaining: finish() };
    },
    reset() {
      const ids = Object.keys(authored);
      if (!ids.length) return fail("nothing-to-reset", "missing", "nothing was accepted");
      // Unwind the history newest first: each step restores exact points, so the authored geometry comes back bit for bit.
      for (let i = undoStack.length - 1; i >= 0; i--) { const e = undoStack[i]; if (e.beforePoints) restorePoints(e.beforePoints); }
      moveTo(Object.fromEntries(ids.filter((id) => !undoStack.some((e) => e.beforePoints?.length)).map((id) => [id, authored[id]])));
      for (const id of ids) delete authored[id];
      undoStack.length = 0; redoStack.length = 0;
      finish();
      return { ok: true, ids };
    },
    undo() {
      const e = undoStack.pop();
      if (!e) return fail("nothing-to-undo", "missing");
      if (e.beforePoints) restorePoints(e.beforePoints); else moveTo(e.before);
      redoStack.push(e);
      // an object with no earlier accept is back at its authored position
      for (const id of e.ids) if (!undoStack.some((x) => x.ids.includes(id))) delete authored[id];
      finish();
      return { ok: true, ids: e.ids };
    },
    redo() {
      const e = redoStack.pop();
      if (!e) return fail("nothing-to-redo", "missing");
      for (const id of e.ids) if (!(id in authored)) authored[id] = e.before[id].slice();
      if (e.afterPoints) restorePoints(e.afterPoints); else moveTo(e.after);
      undoStack.push(e);
      finish();
      return { ok: true, ids: e.ids };
    },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },
    get authored() { return authored; },
    get unresolved() { return unresolved; },
    overlay(o = {}) {
      const g = new VGroup();
      const showAuthored = o.authored ?? true, showProposed = o.proposed ?? true, showArrows = o.arrows ?? true;
      const box = (r: Rect, color: string, op: number) => {
        const rect = new Rectangle({ width: r.width, height: r.height, color, strokeWidth: 2, fillOpacity: 0 });
        rect.setOpacity?.(op);
        rect.moveTo([r.x + r.width / 2, r.y + r.height / 2, 0]);
        return rect;
      };
      for (const p of proposalsNow()) {
        if (showAuthored) g.add(box(p.from, "#9AA0A6", 0.8));
        if (showProposed) g.add(box(p.to, "#34C759", 1));
        if (showArrows) {
          const a = rectCenter(p.from), b = rectCenter(p.to);
          if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-6) g.add(new Arrow([a.x, a.y, 0], [b.x, b.y, 0], { color: "#34C759", strokeWidth: 3 }));
        }
      }
      return g;
    },
    exportCode() {
      const map = byId();
      const lines: string[] = ["// Placement corrections accepted in Studio. Authored positions are the 'was' values."];
      for (const [id, was] of Object.entries(authored)) {
        const m = map.get(id);
        if (!m) continue;
        const now = m.getCenter();
        const d = [now[0] - was[0], now[1] - was[1], now[2] - was[2]].map(r6);
        const name = ((m as any).name as string | undefined)?.replace(/[^A-Za-z0-9_$]/g, "_") || id.replace(/[^A-Za-z0-9_$]/g, "_");
        lines.push(`// ${id}: was [${was.map(r6).join(", ")}]`);
        lines.push(`${name}.shift([${d.join(", ")}]);`);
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
      const k = mods.shift && key.length === 1 ? key.toUpperCase() : key;
      if (mods.ctrl && (k === "z" || k === "Z")) { if (mods.shift) { session.redo(); return "redo"; } session.undo(); return "undo"; }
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

/**
 * A minimal DOM panel over a session: diagnostics list, proposed-versus-
 * authored text, and buttons for every action. Pass any `document`. Keyboard
 * handling is `session.handleKey`. Returns the root element and a `render()`.
 */
export function renderCorrectionPanel(session: CorrectionSession, doc: any): { root: any; render(): void } {
  const root = doc.createElement("div");
  root.setAttribute("data-ecmanim", "correction-panel");
  root.tabIndex = 0;
  const render = () => {
    root.textContent = "";
    const head = doc.createElement("div");
    head.textContent = session.provider ? `${session.diagnostics.length} diagnostics` : `${session.diagnostics.length} diagnostics (no correction provider installed)`;
    root.appendChild(head);
    if (session.stale) { const s = doc.createElement("div"); s.setAttribute("data-stale", ""); s.textContent = "Scene changed: proposals are stale."; root.appendChild(s); }
    const list = doc.createElement("ul");
    for (const d of session.diagnostics) {
      const li = doc.createElement("li");
      li.setAttribute("data-key", d.key);
      if (d.key === session.selected) li.setAttribute("data-selected", "");
      if (session.unresolved.includes(d.key)) li.setAttribute("data-unresolved", "");
      li.textContent = `${d.severity} ${d.check}: ${d.message}${d.dismissed ? " (dismissed)" : ""}`;
      li.onclick = () => { session.select(d.key); render(); };
      list.appendChild(li);
    }
    root.appendChild(list);
    for (const p of session.proposals) {
      const row = doc.createElement("div");
      row.setAttribute("data-proposal", p.id);
      row.textContent = `${p.name}: (${p.from.x.toFixed(2)}, ${p.from.y.toFixed(2)}) -> (${p.to.x.toFixed(2)}, ${p.to.y.toFixed(2)})`;
      root.appendChild(row);
    }
    const btn = (label: string, fn: () => void) => { const b = doc.createElement("button"); b.textContent = label; b.onclick = () => { fn(); render(); }; root.appendChild(b); return b; };
    btn("Accept", () => { session.accept(); });
    btn("Accept all compatible", () => { session.acceptAllCompatible(); });
    btn("Dismiss", () => { if (session.selected) session.dismiss(session.selected); });
    btn("Undo", () => { session.undo(); });
    btn("Redo", () => { session.redo(); });
    btn("Reset", () => { session.reset(); });
    btn("Refresh", () => { session.refresh(); });
  };
  root.addEventListener?.("keydown", (e: any) => { if (session.handleKey(e.key, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })) { e.preventDefault?.(); render(); } });
  render();
  return { root, render };
}
