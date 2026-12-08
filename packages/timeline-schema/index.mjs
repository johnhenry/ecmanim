/**
 * Zero-dependency validator for the motion timeline JSON Schema (v0.1.x).
 *
 * It interprets the subset of JSON Schema 2020-12 that timeline.schema.json
 * uses, then runs checks a schema alone can't express (unique ids, marker
 * references that exist, keys in time order).
 *
 * @example
 * import { validate } from "@johnhenry/ecmanim-timeline-schema";
 * const { valid, errors } = validate(JSON.parse(text));
 * if (!valid) for (const e of errors) console.error(`${e.path}: ${e.message}`);
 */
import { readFileSync } from "node:fs";

const schema = JSON.parse(readFileSync(new URL("./timeline.schema.json", import.meta.url), "utf8"));

/** Version of the schema this package ships. */
export const SCHEMA_VERSION = "0.1.0";
/** Schema $id. */
export const SCHEMA_ID = schema.$id;
/** The schema itself, as a plain object. */
export { schema };

const typeOf = (v) => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
};

const matchesType = (v, t) => {
  const actual = typeOf(v);
  if (t === "number") return actual === "number" || actual === "integer";
  return actual === t;
};

const resolveRef = (ref) => {
  if (!ref.startsWith("#/")) throw new Error(`unsupported $ref ${ref}`);
  return ref.slice(2).split("/").reduce((node, key) => node[key], schema);
};

const regexCache = new Map();
const re = (src) => {
  let r = regexCache.get(src);
  if (!r) { r = new RegExp(src, "u"); regexCache.set(src, r); }
  return r;
};

const ptr = (path, key) => `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;

/** Validate `value` against schema node `s`; push errors into `out`. */
const check = (value, s, path, out) => {
  if (s === true || s === undefined) return;
  if (s === false) { out.push({ path, message: "is not allowed here" }); return; }
  if (s.$ref) { check(value, resolveRef(s.$ref), path, out); }

  if (s.type !== undefined) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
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
  if (s.enum && !s.enum.some((e) => e === value)) {
    out.push({ path, message: `must be one of ${s.enum.map((e) => JSON.stringify(e)).join(", ")}` });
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
    const prefix = s.prefixItems ?? [];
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
    const results = s.oneOf.map((sub) => { const e = []; check(value, sub, path, e); return e; });
    const passing = results.filter((e) => e.length === 0).length;
    if (passing !== 1) {
      if (passing > 1) out.push({ path, message: "matches more than one allowed form" });
      else {
        // Report the branch that got furthest (fewest errors) to keep messages useful.
        const best = results.reduce((a, b) => (b.length < a.length ? b : a));
        out.push(...best);
      }
    }
  }
};

const MARKER_ID = /^[a-z][a-z0-9-]*:[^\s]+$/u;

const refMarker = (ref) => {
  if (typeof ref === "string") return ref;
  if (ref && typeof ref === "object" && typeof ref.marker === "string") return ref.marker;
  return null;
};

/** Checks JSON Schema can't express. Only runs on a schema-valid document. */
const semantic = (doc, out) => {
  const markerIds = new Set();
  doc.markers.forEach((m, i) => {
    if (markerIds.has(m.id)) out.push({ path: `/markers/${i}/id`, message: `duplicate marker id "${m.id}"` });
    markerIds.add(m.id);
  });
  const needMarker = (ref, path) => {
    const id = refMarker(ref);
    if (id != null && MARKER_ID.test(id) && !markerIds.has(id)) {
      out.push({ path, message: `refers to unknown marker "${id}"` });
    }
  };
  const layerIds = new Set();
  doc.layers.forEach((layer, i) => {
    const lp = `/layers/${i}`;
    if (layerIds.has(layer.id)) out.push({ path: `${lp}/id`, message: `duplicate layer id "${layer.id}"` });
    layerIds.add(layer.id);
    layer.timeRange.forEach((ref, j) => needMarker(ref, `${lp}/timeRange/${j}`));
    if (layer.source?.start !== undefined) needMarker(layer.source.start, `${lp}/source/start`);
    if (layer.source && layer.source.in !== undefined && layer.source.out !== undefined && layer.source.out < layer.source.in) {
      out.push({ path: `${lp}/source/out`, message: "must not be before source.in" });
    }
    for (const [channel, track] of Object.entries(layer.tracks)) {
      let prev = -Infinity;
      track.keys.forEach((key, k) => {
        if (key.t < prev) out.push({ path: ptr(`${lp}/tracks`, channel) + `/keys/${k}/t`, message: "keys must be in time order" });
        prev = key.t;
      });
    }
  });
  doc.layers.forEach((layer, i) => {
    if (layer.mask && !layerIds.has(layer.mask.layer)) {
      out.push({ path: `/layers/${i}/mask/layer`, message: `refers to unknown layer "${layer.mask.layer}"` });
    }
  });
  (doc.segments ?? []).forEach((seg, i) => {
    if (seg.end < seg.start) out.push({ path: `/segments/${i}/end`, message: "must not be before start" });
    if (seg.at !== undefined) needMarker(seg.at, `/segments/${i}/at`);
    if (seg.until !== undefined) needMarker(seg.until, `/segments/${i}/until`);
  });
};

/**
 * Validate a parsed timeline document.
 * @param {unknown} doc
 * @returns {{ valid: boolean, errors: { path: string, message: string }[] }}
 * @example
 * validate({ schemaVersion: "0.1.0", fps: 30, duration: 0, markers: [], layers: [] });
 * // => { valid: true, errors: [] }
 */
export const validate = (doc) => {
  const errors = [];
  check(doc, schema, "", errors);
  if (errors.length === 0) semantic(doc, errors);
  return { valid: errors.length === 0, errors };
};

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? m.slice(1).map(Number) : null;
};

/**
 * Whether a document's schemaVersion can be read by this package: same major
 * and, while 0.x, same minor; patch may differ.
 * @param {string} version
 * @returns {boolean}
 * @example
 * satisfies("0.1.3"); // => true
 * satisfies("0.2.0"); // => false
 */
export const satisfies = (version) => {
  const a = parse(version);
  const b = parse(SCHEMA_VERSION);
  if (!a || !b) return false;
  if (a[0] !== b[0]) return false;
  return b[0] !== 0 || a[1] === b[1];
};

/**
 * Throws if `doc.schemaVersion` isn't one this package reads.
 * @param {{ schemaVersion?: unknown }} doc
 * @example
 * checkVersion({ schemaVersion: "0.1.0" }); // ok
 */
export const checkVersion = (doc) => {
  const v = doc?.schemaVersion;
  if (typeof v !== "string" || !satisfies(v)) {
    throw new Error(`timeline schemaVersion ${JSON.stringify(v)} is not supported (this validator reads ${SCHEMA_VERSION.replace(/\.\d+$/, ".x")})`);
  }
};

/**
 * Validate and throw a readable error listing every problem.
 * @param {unknown} doc
 * @example
 * assertValid(JSON.parse(text));
 */
export const assertValid = (doc) => {
  const { valid, errors } = validate(doc);
  if (!valid) {
    const lines = errors.slice(0, 20).map((e) => `  ${e.path || "(root)"}: ${e.message}`);
    if (errors.length > 20) lines.push(`  ... and ${errors.length - 20} more`);
    throw new Error(`invalid timeline:\n${lines.join("\n")}`);
  }
};
