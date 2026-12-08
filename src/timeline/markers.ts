// Namespaced timing markers: the named points in time that play() anchors to.
//
// A marker id is `namespace:name`, e.g. `beat:12`, `bar:4`, `section:chorus`,
// `word:37`, `cue:door-slam`. Markers usually come from audio analysis (beats,
// bars, sections, word timings) or are placed by hand (cues). Scene code refers
// to them by id (`play(anim, { at: "beat:12" })`), never by frame number, so a
// retimed song or re-recorded voice moves the animation with it.
//
// Isomorphic, dependency-free.

/** A named point in time, in seconds of scene clock. */
export interface Marker {
  id: string;
  t: number;
  /** Optional human label (e.g. the word text for `word:N`). */
  label?: string;
}

/** The namespaces the pipeline uses by convention; any lowercase namespace is accepted. */
export const MARKER_NAMESPACES = ["beat", "bar", "section", "word", "cue"] as const;

/** `namespace:name`: lowercase namespace, then any non-space name. */
export const MARKER_ID_PATTERN = /^[a-z][a-z0-9-]*:[^\s]+$/;

/**
 * A time reference: seconds, a marker id, or a marker id plus an offset in
 * seconds. Used by play()'s `at` / `until` and by timeline.json time ranges.
 */
export type TimeRef = number | string | { marker: string; offset?: number };

export function isMarkerId(id: unknown): id is string {
  return typeof id === "string" && MARKER_ID_PATTERN.test(id);
}

function checkMarker(m: Marker, where: string): Marker {
  if (!isMarkerId(m?.id)) {
    throw new TypeError(`${where}: marker id ${JSON.stringify(m?.id)} must look like "namespace:name" (e.g. "beat:12", "section:chorus")`);
  }
  if (typeof m.t !== "number" || !Number.isFinite(m.t) || m.t < 0) {
    throw new TypeError(`${where}: marker "${m.id}" needs a finite time t >= 0 in seconds (got ${m.t})`);
  }
  const out: Marker = { id: m.id, t: m.t };
  if (m.label != null) out.label = String(m.label);
  return out;
}

/**
 * A marker sidecar, as written by an audio-analysis step. Every field is
 * optional; the shorthand lists are numbered from 1 in time order.
 *
 * ```json
 * { "beats": [0.48, 0.98, 1.47], "bars": [0.48, 2.45],
 *   "sections": [{ "name": "verse", "t": 0.48 }],
 *   "words": [{ "t": 1.02, "text": "hello" }],
 *   "cues": [{ "name": "door-slam", "t": 3.2 }],
 *   "markers": [{ "id": "cue:flash", "t": 4.0 }] }
 * ```
 */
export interface MarkerSidecar {
  markers?: Marker[];
  beats?: number[];
  bars?: number[];
  sections?: Array<{ name: string; t: number }>;
  words?: Array<{ t: number; text?: string }>;
  cues?: Array<{ name: string; t: number }>;
}

/** Expand a sidecar (or a plain marker list) into markers. */
export function markersFromSidecar(input: MarkerSidecar | Marker[]): Marker[] {
  if (Array.isArray(input)) return input.map((m) => checkMarker(m, "markersFromSidecar"));
  const out: Marker[] = [];
  const numbered = (ns: string, times: number[] | undefined) => {
    if (!times) return;
    [...times].sort((a, b) => a - b).forEach((t, i) => out.push({ id: `${ns}:${i + 1}`, t }));
  };
  numbered("beat", input.beats);
  numbered("bar", input.bars);
  for (const s of input.sections ?? []) out.push({ id: `section:${s.name}`, t: s.t });
  [...(input.words ?? [])].sort((a, b) => a.t - b.t).forEach((w, i) => {
    out.push(w.text != null ? { id: `word:${i + 1}`, t: w.t, label: w.text } : { id: `word:${i + 1}`, t: w.t });
  });
  for (const c of input.cues ?? []) out.push({ id: `cue:${c.name}`, t: c.t });
  for (const m of input.markers ?? []) out.push(m);
  return out.map((m) => checkMarker(m, "markersFromSidecar"));
}

/** An ordered, id-unique set of markers with time resolution. */
export class MarkerTable {
  private _byId = new Map<string, Marker>();

  constructor(markers: Marker[] = []) {
    for (const m of markers) this.add(m.id, m.t, m.label);
  }

  /** Add (or move) a marker. Returns the table. */
  add(id: string, t: number, label?: string): this {
    const m = checkMarker(label != null ? { id, t, label } : { id, t }, "addMarker");
    this._byId.set(m.id, m);
    return this;
  }

  /** Add many markers from a list or a sidecar object. */
  addAll(input: MarkerSidecar | Marker[]): this {
    for (const m of markersFromSidecar(input)) this._byId.set(m.id, m);
    return this;
  }

  has(id: string): boolean {
    return this._byId.has(id);
  }

  get(id: string): Marker | undefined {
    return this._byId.get(id);
  }

  get size(): number {
    return this._byId.size;
  }

  /** All markers, sorted by time (then id). */
  list(): Marker[] {
    return [...this._byId.values()].sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Time of marker `id` in seconds; throws a clear error for an unknown id. */
  time(id: string): number {
    const m = this._byId.get(id);
    if (!m) {
      const ns = id.includes(":") ? id.slice(0, id.indexOf(":")) : "";
      const same = this.list().filter((x) => x.id.startsWith(ns + ":")).slice(0, 5).map((x) => x.id);
      throw new Error(
        `Unknown marker "${id}"` + (same.length ? ` (known ${ns} markers include: ${same.join(", ")})` : " (no markers in that namespace; add them with scene.addMarkers())"),
      );
    }
    return m.t;
  }

  /** Resolve a time reference (seconds, marker id, or {marker, offset}) to seconds. */
  resolve(ref: TimeRef): number {
    if (typeof ref === "number") {
      if (!Number.isFinite(ref)) throw new TypeError(`time reference must be finite (got ${ref})`);
      return ref;
    }
    if (typeof ref === "string") return this.time(ref);
    if (ref && typeof ref === "object" && typeof ref.marker === "string") return this.time(ref.marker) + (ref.offset ?? 0);
    throw new TypeError(`Not a time reference: ${JSON.stringify(ref)} (use seconds, "namespace:name", or { marker, offset })`);
  }
}
