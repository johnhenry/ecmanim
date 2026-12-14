// Adapter for solvers that work in a top-left, Y-down container (Constrain-style),
// so they can be injected as a `PlacementSolver` (#209, epic #200).
//
// ecmanim places in camera space (centered, Y-up, min corner). A solver whose
// contract is "container origin top-left, x right, y down, Rect.x/y is the
// top-left corner" must not see those rectangles unconverted. `adaptTopLeftSolver`
// converts the problem with `toTopLeftYDown` before the call and the proposal
// back with `fromTopLeftYDown` after it, using the problem's visible frame as the
// container. Nothing here imports a solver: the caller passes a plain function.
//
// Optional `rules` (gap, pins, anchors) are authored in CAMERA space and converted
// too, so the same fixture reads the same whichever solver receives it. A pin is
// the min corner the item must have; an anchor is the point a label wants to stay
// near. Whether a solver honours a rule is the solver's business: a rule it does
// not know is simply passed along.

import type { FailureCategory, Point, Rect, Size } from "./geometry.ts";
import { categoryOf, fromTopLeftYDown, pointToTopLeftYDown, toTopLeftYDown } from "./geometry.ts";
import type { PlacementProblem, PlacementProposal, PlacementSolver } from "./placement.ts";

export interface TopLeftItem {
  id: string;
  name: string;
  /** Top-left corner, Y-down, in container units. */
  rect: Rect;
  movable: boolean;
}

/** Authoring-side rules, in camera space. */
export interface ConstrainedRules {
  /** Minimum space between neighbouring items. */
  gap?: number;
  /** id -> min corner the item must have (camera space). */
  pins?: Record<string, Point>;
  /** id -> the point (camera space) an item prefers to stay near. */
  anchors?: Record<string, Point>;
  /** Anything else a solver understands; passed through untouched. */
  [extra: string]: unknown;
}

/** The same rules after conversion to the container's top-left, Y-down space. */
export interface TopLeftRules {
  gap?: number;
  /** id -> top-left corner of the pinned item. */
  pins: Record<string, Point>;
  anchors: Record<string, Point>;
  [extra: string]: unknown;
}

export interface TopLeftProblem {
  version: 1;
  /** The container: the visible frame, origin at its top-left. */
  container: Size;
  /** Optional safe region inside the container (top-left, Y-down). */
  safe: Rect | null;
  items: TopLeftItem[];
  rules: TopLeftRules;
}

export type TopLeftSolver = ((problem: TopLeftProblem) => {
  ok: true; placements: ReadonlyArray<{ id: string; rect: Rect }>;
} | { ok: false; reason: string; category?: FailureCategory; detail?: unknown; message?: string }) & {
  /** The solver's identity (and options) for cache keys. Without one the adapter uses the solver's source text. */
  fingerprint?: string | (() => string);
};

export interface AdaptOptions {
  /** Rules, or a function of the camera-space problem (read at every solve, so pins can change between frames). */
  rules?: ConstrainedRules | ((problem: PlacementProblem) => ConstrainedRules);
  /**
   * Names this adapter in cache keys. Default: `top-left-adapter`. The key always includes the wrapped solver's
   * own identity (its `fingerprint`, else its source text) and the rules (their value, or a rules function's
   * source text), so swapping the solver or editing the rules cannot reuse a stale cached plan.
   */
  fingerprint?: string;
}

/** Wrap a top-left, Y-down solver as a `PlacementSolver`. */
export function adaptTopLeftSolver(solve: TopLeftSolver, opts: AdaptOptions = {}): PlacementSolver {
  const rulesFor = (p: PlacementProblem): ConstrainedRules =>
    typeof opts.rules === "function" ? opts.rules(p) : (opts.rules ?? {});
  const solver: PlacementSolver = (problem) => {
    const f = problem.frame;
    const r = rulesFor(problem);
    const { gap, pins, anchors, ...rest } = r;
    const byId = new Map(problem.items.map((i) => [i.id, i]));
    // A rule for an object that is not in the problem is a mistake in the rules, not something to guess around.
    const unknown = [...Object.keys(pins ?? {}), ...Object.keys(anchors ?? {})].filter((id) => !byId.has(id));
    if (unknown.length) {
      return {
        ok: false, reason: "unknown-target", category: categoryOf("unknown-target"), detail: { ids: [...new Set(unknown)] },
        message: `rules name ${[...new Set(unknown)].join(", ")}, which ${unknown.length === 1 ? "is" : "are"} not in the placement problem`,
      } as PlacementProposal;
    }
    const tlPins: Record<string, Point> = {};
    for (const [id, p] of Object.entries(pins ?? {})) {
      const it = byId.get(id);
      // A pin is a min corner in camera space; its top-left needs the item's height.
      const h = it!.rect.height;
      tlPins[id] = pointToTopLeftYDown({ x: p.x, y: p.y + h }, f);
    }
    const tlAnchors: Record<string, Point> = {};
    for (const [id, p] of Object.entries(anchors ?? {})) tlAnchors[id] = pointToTopLeftYDown(p, f);
    const tl: TopLeftProblem = {
      version: 1,
      container: { width: f.width, height: f.height },
      safe: problem.safe ? toTopLeftYDown(problem.safe, f) : null,
      items: problem.items.map((i) => ({ id: i.id, name: i.name, rect: toTopLeftYDown(i.rect, f), movable: i.movable })),
      rules: { ...rest, ...(gap !== undefined ? { gap } : {}), pins: tlPins, anchors: tlAnchors },
    };
    const out = solve(tl);
    if (!out || out.ok !== true) return out as PlacementProposal;
    return { ok: true, placements: out.placements.map((p) => ({ id: p.id, rect: fromTopLeftYDown(p.rect, f) })) };
  };
  const identity = (s: TopLeftSolver): string => {
    const f = s.fingerprint;
    return typeof f === "function" ? f() : typeof f === "string" ? f : `fn:${Function.prototype.toString.call(s)}`;
  };
  solver.fingerprint = () => JSON.stringify({
    adapter: "top-left", id: opts.fingerprint ?? "top-left-adapter", solver: identity(solve),
    rules: opts.rules === undefined ? null : typeof opts.rules === "function" ? `fn:${Function.prototype.toString.call(opts.rules)}` : opts.rules,
  });
  return solver;
}
