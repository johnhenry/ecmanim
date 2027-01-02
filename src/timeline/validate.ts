/**
 * Validates timeline documents against the motion timeline JSON Schema.
 *
 * This mirrors packages/timeline-schema/index.mjs (the standalone package)
 * line for line; test/timeline-schema.test.ts runs both over the same
 * fixtures and fails if their answers differ.
 */
import { TIMELINE_JSON_SCHEMA as schema } from "./schema.generated.ts";
import { TIMELINE_SCHEMA_VERSION } from "./recorder.ts";

export interface TimelineValidationError {
  /** JSON Pointer to the offending value ("" is the document root). */
  path: string;
  message: string;
}

export interface TimelineValidationResult {
  valid: boolean;
  errors: TimelineValidationError[];
}

type Node = any;

const typeOf = (v: unknown): string => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
};

const matchesType = (v: unknown, t: string): boolean => {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
};

const resolveRef = (ref: string): Node => {
  if (!ref.startsWith("#/")) throw new Error(`unsupported $ref ${ref}`);
  return ref.slice(2).split("/").reduce((node: Node, key) => node[key], schema);
};

const regexCache = new Map<string, RegExp>();
const re = (src: string): RegExp => {
  let r = regexCache.get(src);
  if (!r) { r = new RegExp(src, "u"); regexCache.set(src, r); }
  return r;
};

const ptr = (path: string, key: string | number) =>
  `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;

const check = (value: any, s: Node, path: string, out: TimelineValidationError[]): void => {
  if (s === true || s === undefined) return;
  if (s === false) { out.push({ path, message: "is not allowed here" }); return; }
  if (s.$ref) check(value, resolveRef(s.$ref), path, out);

  if (s.type !== undefined) {
    const types: string[] = Array.isArray(s.type) ? s.type : [s.type];
    if (!types.some((t) => matchesType(value, t))) {
      out.push({ path, message: `must be ${types.join(" or ")}, got ${typeOf(value)}` });
      return;
    }
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    out.push({ path, message: "must be a finite number" });
    return;
  }
  if ("const" in s && value !== s.const) out.push({ path, message: `must be ${JSON.stringify(s.const)}` });
  if (s.enum && !s.enum.some((e: unknown) => e === value)) {
    out.push({ path, message: `must be one of ${s.enum.map((e: unknown) => JSON.stringify(e)).join(", ")}` });
  }
  if (typeof value === "number") {
    if (s.minimum !== undefined && value < s.minimum) out.push({ path, message: `must be >= ${s.minimum}` });
    if (s.exclusiveMinimum !== undefined && value <= s.exclusiveMinimum) out.push({ path, message: `must be > ${s.exclusiveMinimum}` });
  }
  if (typeof value === "string") {
    if (s.minLength !== undefined && value.length < s.minLength) out.push({ path, message: `must have at least ${s.minLength} character(s)` });
    if (s.pattern && !re(s.pattern).test(value)) out.push({ path, message: `must match ${s.pattern}` });
  }
  if (Array.isArray(value)) {
    if (s.minItems !== undefined && value.length < s.minItems) out.push({ path, message: `must have at least ${s.minItems} item(s)` });
    const prefix: Node[] = s.prefixItems ?? [];
    prefix.forEach((ps, i) => { if (i < value.length) check(value[i], ps, ptr(path, i), out); });
    if (s.items !== undefined) {
      for (let i = prefix.length; i < value.length; i++) check(value[i], s.items, ptr(path, i), out);
    }
  }
  if (typeOf(value) === "object") {
    for (const key of s.required ?? []) {
      if (!Object.hasOwn(value, key)) out.push({ path, message: `missing required property "${key}"` });
    }
    for (const key of Object.keys(value)) {
      const p = ptr(path, key);
      if (s.propertyNames) check(key, s.propertyNames, p, out);
      let matched = false;
      if (s.properties && Object.hasOwn(s.properties, key)) { matched = true; check(value[key], s.properties[key], p, out); }
      for (const [pat, ps] of Object.entries(s.patternProperties ?? {})) {
        if (re(pat).test(key)) { matched = true; check(value[key], ps, p, out); }
      }
      if (!matched && s.additionalProperties !== undefined) {
        if (s.additionalProperties === false) out.push({ path: p, message: "is not a known property" });
        else check(value[key], s.additionalProperties, p, out);
      }
    }
  }
  if (s.oneOf) {
    const results = (s.oneOf as Node[]).map((sub) => { const e: TimelineValidationError[] = []; check(value, sub, path, e); return e; });
    const passing = results.filter((e) => e.length === 0).length;
    if (passing !== 1) {
      if (passing > 1) out.push({ path, message: "matches more than one allowed form" });
      else out.push(...results.reduce((a, b) => (b.length < a.length ? b : a)));
    }
  }
};

const MARKER_ID = /^[a-z][a-z0-9-]*:[^\s]+$/u;

const refMarker = (ref: any): string | null => {
  if (typeof ref === "string") return ref;
  if (ref && typeof ref === "object" && typeof ref.marker === "string") return ref.marker;
  return null;
};

const semantic = (doc: any, out: TimelineValidationError[]): void => {
  const markerIds = new Set<string>();
  doc.markers.forEach((m: any, i: number) => {
    if (markerIds.has(m.id)) out.push({ path: `/markers/${i}/id`, message: `duplicate marker id "${m.id}"` });
    markerIds.add(m.id);
  });
  const needMarker = (ref: any, path: string) => {
    const id = refMarker(ref);
    if (id != null && MARKER_ID.test(id) && !markerIds.has(id)) {
      out.push({ path, message: `refers to unknown marker "${id}"` });
    }
  };
  const layerIds = new Set<string>();
  doc.layers.forEach((layer: any, i: number) => {
    const lp = `/layers/${i}`;
    if (layerIds.has(layer.id)) out.push({ path: `${lp}/id`, message: `duplicate layer id "${layer.id}"` });
    layerIds.add(layer.id);
    layer.timeRange.forEach((ref: any, j: number) => needMarker(ref, `${lp}/timeRange/${j}`));
    if (layer.source?.start !== undefined) needMarker(layer.source.start, `${lp}/source/start`);
    if (layer.source && layer.source.in !== undefined && layer.source.out !== undefined && layer.source.out < layer.source.in) {
      out.push({ path: `${lp}/source/out`, message: "must not be before source.in" });
    }
    for (const [channel, track] of Object.entries<any>(layer.tracks)) {
      let prev = -Infinity;
      track.keys.forEach((key: any, k: number) => {
        if (key.t < prev) out.push({ path: ptr(`${lp}/tracks`, channel) + `/keys/${k}/t`, message: "keys must be in time order" });
        prev = key.t;
      });
    }
  });
  doc.layers.forEach((layer: any, i: number) => {
    if (layer.mask && !layerIds.has(layer.mask.layer)) {
      out.push({ path: `/layers/${i}/mask/layer`, message: `refers to unknown layer "${layer.mask.layer}"` });
    }
  });
  (doc.segments ?? []).forEach((seg: any, i: number) => {
    if (seg.end < seg.start) out.push({ path: `/segments/${i}/end`, message: "must not be before start" });
    if (seg.at !== undefined) needMarker(seg.at, `/segments/${i}/at`);
    if (seg.until !== undefined) needMarker(seg.until, `/segments/${i}/until`);
  });
};

/**
 * Validate a parsed timeline document (schema plus checks a schema can't
 * express: unique ids, marker references that exist, keys in time order).
 *
 * @example
 * const { valid, errors } = validateTimeline(JSON.parse(text));
 */
export const validateTimeline = (doc: unknown): TimelineValidationResult => {
  const errors: TimelineValidationError[] = [];
  check(doc, schema, "", errors);
  if (errors.length === 0) semantic(doc, errors);
  return { valid: errors.length === 0, errors };
};

const parseVersion = (v: string) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
};

/**
 * Whether this build reads documents written at `version` (same major and,
 * while 0.x, same minor).
 *
 * @example
 * timelineVersionSatisfies("0.1.4"); // true
 */
export const timelineVersionSatisfies = (version: string): boolean => {
  const a = parseVersion(version);
  const b = parseVersion(TIMELINE_SCHEMA_VERSION);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return false;
  return b[0] !== 0 || a[1] === b[1];
};

/**
 * Validate and throw an Error that lists the first 20 problems and says how many more there are.
 *
 * @example
 * assertValidTimeline(doc);
 */
export const assertValidTimeline = (doc: unknown): void => {
  const { valid, errors } = validateTimeline(doc);
  if (!valid) {
    const lines = errors.slice(0, 20).map((e) => `  ${e.path || "(root)"}: ${e.message}`);
    if (errors.length > 20) lines.push(`  ... and ${errors.length - 20} more`);
    throw new Error(`invalid timeline:\n${lines.join("\n")}`);
  }
};
