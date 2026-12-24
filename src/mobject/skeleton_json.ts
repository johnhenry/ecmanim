// Rig JSON (#94, slice 1): save a `Skeleton` (bones, placement, drawing style
// and rig constraints) as plain JSON and build it back. Pure and browser-safe;
// the Studio rig editor imports this format, it does not own it.
//
// WHAT IS SAVED: the rig, not the animation. Bones are the build-time (rest)
// specs from `SkeletonModel.specOf`, so a loaded rig starts in its rest pose
// at the saved placement. Poses are saved separately (`skeleton.poses.toJSON()`
// or `getPose()`); IK chains are objects of their own and are not part of a
// `Skeleton`, so they are not saved either.
//
// FUNCTIONS: JSON cannot hold a function. A connector's `slide` may be one, so
// by default `rigToJSON` refuses such a rig and names the constraint. Pass
// `{ functions: "snapshot" }` to store the value the function returns now; the
// loaded rig then holds a fixed number where the original was live.

import { Skeleton } from "./skeleton.ts";
import type { SkeletonConfig, HeadSpec, FillSpec } from "./skeleton.ts";
import type { BoneSpec } from "./skeleton_model.ts";
import type { BoundConstraint } from "./skeleton_constraints.ts";
import type { ColorLike } from "../core/types.ts";

/** The current rig JSON format version. */
export const RIG_JSON_VERSION = 1;

export interface RigStyleJSON {
  color?: ColorLike;
  strokeWidth: number;
  joints: boolean;
  jointRadius?: number;
  jointColor?: ColorLike;
  heads: HeadSpec[];
  fills: FillSpec[];
}

/** A constraint as stored in rig JSON: every value is a plain number (no functions). */
export type RigConstraintJSON = Omit<BoundConstraint, "slide" | "max"> & {
  slide?: number;
  /** A stretch constraint's explicit `max: Infinity` is stored as `null`. */
  max?: number | null;
};

export interface RigJSON {
  version: 1;
  bones: BoneSpec[];
  placement: { root: [number, number]; rotation: number; scale: number };
  style: RigStyleJSON;
  constraints: RigConstraintJSON[];
  constraintOptions: { iterations: number; tolerance: number };
}

export interface RigToJSONOptions {
  /**
   * What to do with function-valued fields (a connector's `slide` callback).
   * `"error"` (default) throws and names the constraint; `"snapshot"` stores
   * the value the function returns at the time of the call.
   */
  functions?: "error" | "snapshot";
}

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * Serialise a rig to a plain object that survives `JSON.stringify`. Throws
 * when the rig has a function-valued field unless `functions: "snapshot"`.
 */
export function rigToJSON(skeleton: Skeleton, options: RigToJSONOptions = {}): RigJSON {
  if (!(skeleton instanceof Skeleton)) throw new TypeError("rigToJSON: expected a Skeleton");
  const mode = options.functions ?? "error";
  if (mode !== "error" && mode !== "snapshot") throw new Error(`rigToJSON: functions must be "error" or "snapshot" (got ${String(mode)})`);
  const m = skeleton.model;
  const bones = m.ids.map((id) => {
    const s = m.specOf(id);
    const out: BoneSpec = { id: s.id, parent: s.parent ?? null, length: s.length, angle: s.angle ?? 0, bend: s.bend ?? 0 };
    if (s.width !== undefined) out.width = s.width;
    if (s.zIndex !== undefined) out.zIndex = s.zIndex;
    if (s.limits) out.limits = { ...s.limits };
    return out;
  });

  const cfg = skeleton._styleConfig();
  const style: RigStyleJSON = {
    strokeWidth: cfg.strokeWidth ?? 4,
    joints: cfg.joints ?? false,
    heads: clone(cfg.heads ?? []),
    fills: clone(cfg.fills ?? []),
  };
  if (cfg.color !== undefined) style.color = clone(cfg.color);
  if (cfg.jointRadius !== undefined) style.jointRadius = cfg.jointRadius;
  if (cfg.jointColor !== undefined) style.jointColor = clone(cfg.jointColor);

  const cs = skeleton.constraints;
  const constraints: RigConstraintJSON[] = [];
  if (cs) {
    for (const id of cs.ids()) {
      const { _targets, ...c } = cs.get(id) as any;
      void _targets;
      for (const [key, value] of Object.entries(c)) {
        if (typeof value !== "function") continue;
        if (mode === "error") {
          throw new Error(
            `rigToJSON: constraint "${id}" has a function for "${key}", which JSON cannot hold. ` +
            `Pass { functions: "snapshot" } to save its current value, or set a number.`,
          );
        }
        const now = (value as () => unknown)();
        if (typeof now !== "number" || !Number.isFinite(now)) {
          throw new TypeError(`rigToJSON: constraint "${id}" ${key}() must return a finite number (got ${String(now)})`);
        }
        c[key] = now;
      }
      // Infinity is not JSON (JSON.stringify writes null), so an explicit
      // `max: Infinity` is stored as `max: null` and read back as Infinity.
      if (c.max === Infinity) c.max = null;
      constraints.push(clone(c));
    }
  }

  return {
    version: RIG_JSON_VERSION,
    bones,
    placement: { root: m.root, rotation: m.rotation, scale: m.scale },
    style,
    constraints,
    constraintOptions: { iterations: cs?.iterations ?? 1, tolerance: cs?.tolerance ?? 1e-9 },
  };
}

/**
 * Build a `Skeleton` from rig JSON (an object or its JSON text). The rig is in
 * its rest pose at the saved placement, with its constraints applied. Throws
 * on an unknown `version` or a malformed document.
 */
export function rigFromJSON(json: RigJSON | string): Skeleton {
  const doc: any = typeof json === "string" ? JSON.parse(json) : json;
  if (doc === null || typeof doc !== "object") throw new TypeError("rigFromJSON: expected a rig JSON object or string");
  if (doc.version !== RIG_JSON_VERSION) {
    throw new Error(`rigFromJSON: unsupported rig JSON version ${JSON.stringify(doc.version)} (this build reads version ${RIG_JSON_VERSION})`);
  }
  if (!Array.isArray(doc.bones)) throw new TypeError("rigFromJSON: `bones` must be an array");
  const style: Partial<RigStyleJSON> = doc.style ?? {};
  const placement = doc.placement ?? {};
  const config: SkeletonConfig = {
    root: placement.root, rotation: placement.rotation, scale: placement.scale,
    strokeWidth: style.strokeWidth, joints: style.joints, jointRadius: style.jointRadius,
  };
  if (style.color !== undefined) config.color = style.color;
  if (style.jointColor !== undefined) config.jointColor = style.jointColor;
  if (style.heads?.length) config.heads = clone(style.heads);
  if (style.fills?.length) config.fills = clone(style.fills);

  const skeleton = new Skeleton(clone(doc.bones as BoneSpec[]), config);
  const list: RigConstraintJSON[] = Array.isArray(doc.constraints) ? doc.constraints : [];
  const opts = doc.constraintOptions;
  if (list.length > 0 || (opts && (opts.iterations !== 1 || opts.tolerance !== 1e-9))) {
    const cs = skeleton.ensureConstraints(opts ? { iterations: opts.iterations, tolerance: opts.tolerance } : undefined);
    for (const c of list) {
      for (const [key, value] of Object.entries(c)) {
        if (typeof value === "function") throw new TypeError(`rigFromJSON: constraint "${String((c as any).id)}" has a function for "${key}"`);
      }
      const spec: any = clone(c);
      if (spec.max === null) spec.max = Infinity;
      cs.add(spec);
    }
    skeleton.refresh();
  }
  return skeleton;
}
