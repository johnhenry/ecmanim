// Graph-theory mobjects: a port of ManimCommunity manim/mobject/graph.py.
//
// A Graph is a VMobject holding a set of vertex mobjects (one per hashable id)
// and a set of edge mobjects (one per [u, v] pair) connecting vertex centers.
// Vertex ids may be any hashable value; internally we key maps on String(id).
// DiGraph is the directed variant whose edges are Arrows.

import { VMobject } from "./VMobject.ts";
import { Dot, Line, Arrow } from "./geometry.ts";
import { Text } from "./text/Text.ts";
import { LabeledDot } from "./arcs.ts";
import { Mobject } from "./Mobject.ts";
import { wayOut } from "./outermost_point.ts";
import * as V from "../core/math/vector.ts";
import { mulberry32 } from "../core/noise.ts";
import { Animation, Create, Uncreate } from "../animation/Animation.ts";
import { AnimationGroup } from "../animation/composition.ts";

/** Default PRNG seed for layouts; override via layout_config.seed. */
const DEFAULT_LAYOUT_SEED = 0x5eed;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VertexId = any;
export type EdgeTuple = [VertexId, VertexId];
/** Places for new vertices, by their ids. */
interface NewPlaces { positions?: Record<string, number[]> }

/** The options at the end of a list of vertices or edges, and the rest. A vertex can be an object or a pair itself. */
function withPlaces(args: any[]): [any[], Record<string, number[]>] {
  const last = args.at(-1), proto = last !== null && typeof last === "object" ? Object.getPrototypeOf(last) : undefined;
  const options = (proto === null || proto === Object.prototype) && "positions" in last && !Object.hasOwn(last, "toString");
  return options ? [args.slice(0, -1), last.positions ?? {}] : [args, {}];
}

const LAYOUTS = ["spring", "circular", "random", "planar", "shell", "spiral", "partite", "tree", "spectral", "kamada_kawai"] as const;
export type LayoutName = "spring" | "circular" | "random" | "planar" | "shell" | "spiral" | "partite" | "tree" | "spectral" | "kamada_kawai";

/** A layout of your own. It returns where each vertex goes, by its id, with `scale` applied already. */
export type LayoutFunction = (
  vertices: VertexId[],
  edges: EdgeTuple[],
  scale: number | number[],
  config: Record<string, any>,
) => Record<string, number[]> | Map<VertexId, number[]>;

/** What `Graph.from()` reads: the form that d3 and the node-link form of networkx have. */
export interface GraphData {
  nodes: Array<{ id: VertexId } | string | number>;
  edges?: Array<EdgeTuple | { source: VertexId; target: VertexId }>;
  /** d3's name for `edges`. */
  links?: Array<EdgeTuple | { source: VertexId; target: VertexId }>;
}

export interface GraphConfig {
  /**
   * Layout algorithm name, an explicit { id: [x, y, z] } position dict, or a function.
   * `"planar"` is an alias of `"spring"` (no planar embedding is computed) and
   * `"shell"` without `layout_config.nlist` is `"circular"`.
   */
  layout?: LayoutName | Record<string, number[]> | LayoutFunction;
  /** Scale applied to the computed layout, one number or one for each axis. Default 2. */
  layout_scale?: number | number[];
  /**
   * Extra parameters forwarded to the layout function: `seed` (spring, random),
   * `iterations` and `k` (spring), and for `"shell"` `nlist` (an array of
   * arrays of vertex ids, one per ring, innermost first) with an optional
   * `rotate` (radians each ring is turned from the one inside it; default
   * pi / number of rings). Without `nlist`, `"shell"` is the circular layout.
   * `"tree"`: `root_vertex`, `vertex_spacing` ([x, y], in place of the scale) and
   * `orientation` ("down" or "up"). `"partite"`: `partitions` and `align`
   * ("vertical" or "horizontal"). `"spiral"`: `resolution` and `equidistant`.
   * `"kamada_kawai"`: `dist`, the wanted distances, as { u: { v: number } }.
   */
  layout_config?: Record<string, any>;
  /** Constructor used for each vertex mobject. Default Dot. */
  vertex_type?: new (...args: any[]) => Mobject;
  /** Per-vertex or global config passed to the vertex constructor. */
  vertex_config?: Record<string, any>;
  /** Constructor used for each edge mobject. Default Line / Arrow. */
  edge_type?: new (...args: any[]) => any;
  /** Per-edge or global config passed to the edge constructor. */
  edge_config?: Record<string, any>;
  /**
   * `true` for the names of the vertices, or `{ id: string | Mobject }`. A vertex with a text is a `LabeledDot`, big
   * enough to hold it, unless there is a `vertex_type` or a `radius` in `vertex_config`. A mobject stays on its dot as it is,
   * and with `vertex_type: LabeledDot` its dot holds it too.
   */
  labels?: boolean | Record<string, string | Mobject>;
}

// ---------------------------------------------------------------------------
// Layout functions. Each returns a { id: [x, y, z] } dict at unit-ish scale;
// the caller scales by layout_scale afterwards.
// ---------------------------------------------------------------------------

function circularLayout(vertices: VertexId[]): Record<string, number[]> {
  const n = vertices.length;
  const out: Record<string, number[]> = {};
  if (n === 0) return out;
  const [verts] = V.regularVertices(n, 1, Math.PI / 2);
  for (let i = 0; i < n; i++) out[String(vertices[i])] = verts[i];
  return out;
}

// networkx `shell_layout(G, nlist, rotate)`: one ring per entry of `nlist`.
// Ring radii step by 1 / nlist.length; the first ring sits at radius 0 when it
// holds a single vertex. Each ring starts `rotate` (default pi / nlist.length)
// further round than the one inside it, as networkx does. Used only when
// layout_config.nlist is given: without it "shell" is the circular layout.
function shellLayout(
  vertices: VertexId[],
  nlist: VertexId[][],
  config: Record<string, any> = {},
): Record<string, number[]> {
  if (!Array.isArray(nlist) || nlist.some((shell) => !Array.isArray(shell))) {
    throw new TypeError("Graph: layout_config.nlist must be an array of arrays of vertex ids (one array per shell)");
  }
  const known = new Set(vertices.map((v) => String(v)));
  const out: Record<string, number[]> = {};
  const shells = nlist.filter((shell) => shell.length > 0);
  if (shells.length > 0) {
    const bump = 1 / shells.length;
    let radius = shells[0].length === 1 ? 0 : bump;
    const rotate = config.rotate ?? Math.PI / shells.length;
    let first = rotate;
    for (const shell of shells) {
      for (let i = 0; i < shell.length; i++) {
        const key = String(shell[i]);
        if (!known.has(key)) throw new Error(`Graph: layout_config.nlist names vertex ${key}, which is not in the graph`);
        if (key in out) throw new Error(`Graph: layout_config.nlist names vertex ${key} more than once`);
        const theta = first + (2 * Math.PI * i) / shell.length;
        out[key] = [radius * Math.cos(theta), radius * Math.sin(theta), 0];
      }
      radius += bump;
      first += rotate;
    }
  }
  const missing = vertices.map((v) => String(v)).filter((key) => !(key in out));
  if (missing.length > 0) {
    throw new Error(`Graph: layout_config.nlist does not place ${missing.length === 1 ? "vertex" : "vertices"} ${missing.join(", ")}`);
  }
  return out;
}

function randomLayout(
  vertices: VertexId[],
  config: Record<string, any> = {},
): Record<string, number[]> {
  // Seeded (mulberry32) so the layout is deterministic; pass
  // layout_config.seed to vary it.
  const rand = mulberry32(config.seed ?? DEFAULT_LAYOUT_SEED);
  const out: Record<string, number[]> = {};
  for (const v of vertices) {
    out[String(v)] = [rand() * 2 - 1, rand() * 2 - 1, 0];
  }
  return out;
}

// A small Fruchterman-Reingold force-directed layout. Enough iterations to
// spread vertices out; deterministic seeding via the circular layout so the
// result is stable and never degenerate.
function springLayout(
  vertices: VertexId[],
  edges: EdgeTuple[],
  config: Record<string, any> = {},
): Record<string, number[]> {
  const n = vertices.length;
  if (n === 0) return {};
  if (n === 1) return { [String(vertices[0])]: [0, 0, 0] };

  const iterations = config.iterations ?? 50;
  const k = config.k ?? 1 / Math.sqrt(n); // ideal edge length
  // Seeded (mulberry32) jitter for coincident vertices keeps the whole
  // layout deterministic; pass config.seed (layout_config.seed) to vary it.
  const rand = mulberry32(config.seed ?? DEFAULT_LAYOUT_SEED);
  const keys = vertices.map((v) => String(v));

  // Seed from the circular layout for determinism.
  const pos: Record<string, number[]> = {};
  const seed = circularLayout(vertices);
  for (const key of keys) pos[key] = [seed[key][0], seed[key][1], 0];

  let temp = 0.1;
  const cool = temp / (iterations + 1);

  for (let it = 0; it < iterations; it++) {
    const disp: Record<string, number[]> = {};
    for (const key of keys) disp[key] = [0, 0, 0];

    // Repulsive forces between every pair.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = keys[i], b = keys[j];
        let delta = V.sub(pos[a], pos[b]);
        let dist = V.length(delta);
        if (dist < 1e-6) {
          delta = [rand() * 1e-3, rand() * 1e-3, 0];
          dist = V.length(delta) || 1e-6;
        }
        const rep = (k * k) / dist;
        const push = V.scale(V.normalize(delta), rep);
        disp[a] = V.add(disp[a], push);
        disp[b] = V.sub(disp[b], push);
      }
    }

    // Attractive forces along edges.
    for (const [u, v] of edges) {
      const a = String(u), b = String(v);
      if (!(a in pos) || !(b in pos)) continue;
      const delta = V.sub(pos[a], pos[b]);
      const dist = V.length(delta) || 1e-6;
      const attr = (dist * dist) / k;
      const pull = V.scale(V.normalize(delta), attr);
      disp[a] = V.sub(disp[a], pull);
      disp[b] = V.add(disp[b], pull);
    }

    // Limit displacement by the temperature and apply.
    for (const key of keys) {
      const d = disp[key];
      const dist = V.length(d) || 1e-6;
      const limited = Math.min(dist, temp);
      pos[key] = V.add(pos[key], V.scale(V.normalize(d), limited));
    }
    temp -= cool;
  }

  // Normalize into the unit box so layout_scale behaves predictably.
  let maxR = 0;
  const center = V.centerOfMass(keys.map((key) => pos[key]));
  for (const key of keys) {
    pos[key] = V.sub(pos[key], center);
    maxR = Math.max(maxR, V.length(pos[key]));
  }
  if (maxR > 1e-6) {
    for (const key of keys) pos[key] = V.scale(pos[key], 1 / maxR);
  }
  return pos;
}

/** As networkx' `rescale_layout()`: around the origin, and the largest coordinate is 1. */
function rescaled(keys: string[], points: number[][]): Record<string, number[]> {
  const mid = [0, 1].map((axis) => points.reduce((sum, p) => sum + p[axis], 0) / (points.length || 1));
  const at = points.map((p) => [p[0] - mid[0], p[1] - mid[1]]), most = Math.max(0, ...at.flat().map(Math.abs)) || 1;
  return Object.fromEntries(keys.map((key, i) => [key, [at[i][0] / most, at[i][1] / most, 0]]));
}

/** networkx `spiral_layout()`. */
function spiralLayout(keys: string[], config: Record<string, any>): Record<string, number[]> {
  const resolution = config.resolution ?? 0.35, step = 0.5;
  let theta = resolution + 1 / (step * resolution);
  return rescaled(keys, keys.map((_, i) => {
    const r = config.equidistant ? step * theta : i, angle = config.equidistant ? (theta += 1 / r) : resolution * i;
    return [r * Math.cos(angle), r * Math.sin(angle)];
  }));
}

/** Each partition is a column, or a row with `align: "horizontal"`. Vertices that are in none are the last one. */
function partiteLayout(keys: string[], config: Record<string, any>): Record<string, number[]> {
  const given = config.partitions;
  if (!Array.isArray(given) || !given.length || given.some((part) => !Array.isArray(part))) {
    throw new Error('Graph: the "partite" layout needs layout_config.partitions, an array of arrays of vertex ids');
  }
  const parts: string[][] = given.map((part: VertexId[]) => part.map(String)), placed = new Set<string>();
  for (const key of parts.flat()) {
    if (!keys.includes(key)) throw new Error(`Graph: layout_config.partitions names vertex ${key}, which is not in the graph`);
    if (placed.has(key)) throw new Error(`Graph: layout_config.partitions names vertex ${key} more than once`);
    placed.add(key);
  }
  const others = keys.filter((key) => !placed.has(key));
  if (others.length) parts.push(others);
  const across = config.align === "horizontal";
  return rescaled(parts.flat(), parts.flatMap((part, i) => part.map((_, j) => {
    const x = i - (parts.length - 1) / 2, y = j - (part.length - 1) / 2;
    return across ? [y, x] : [x, y];
  })));
}

function neighborsOf(keys: string[], edges: EdgeTuple[]): Map<string, string[]> {
  const near = new Map<string, string[]>(keys.map((key) => [key, []]));
  for (const [u, v] of edges) {
    near.get(String(u))?.push(String(v));
    near.get(String(v))?.push(String(u));
  }
  return near;
}

/** A parent is in the middle above its children, and subtrees stand as close together as they can. In steps of 1, around the origin. */
function treeLayout(keys: string[], edges: EdgeTuple[], config: Record<string, any>): number[][] {
  if (config.root_vertex == null) throw new Error('Graph: the "tree" layout needs layout_config.root_vertex');
  const root = String(config.root_vertex), near = neighborsOf(keys, edges);
  for (const e of edges) for (const key of e.map(String)) if (!keys.includes(key)) throw new Error(`Graph: the edge ${e.map(String).join(" - ")} names vertex ${key}, which is not in the graph`);
  if (!near.has(root)) throw new Error(`Graph: layout_config.root_vertex ${root} is not in the graph`);
  // From the root down; an array and not recursion, as a tree can be one long chain.
  const order = [root], depth = new Map([[root, 0]]), children = new Map<string, string[]>();
  for (const key of order) {
    const own = near.get(key)!.filter((other) => !depth.has(other));
    for (const child of own) depth.set(child, depth.get(key)! + 1);
    children.set(key, own);
    order.push(...own);
  }
  if (order.length !== keys.length || edges.length !== keys.length - 1) throw new Error('Graph: the "tree" layout is only for trees: all vertices connected, and no cycles');
  // `x` is where a vertex is from its parent. `ends` has the leftmost and rightmost place at each level of a subtree, from its own vertex.
  const x = new Map<string, number>(), ends = new Map<string, number[][]>();
  for (const key of [...order].reverse()) {
    const own = children.get(key)!, all: number[][] = [], at: number[] = [];
    for (const child of own) {
      const levels = ends.get(child)!;
      const move = all.length ? Math.max(...levels.slice(0, all.length).map(([left], i) => all[i][1] + 1 - left)) : 0;
      at.push(move);
      levels.forEach(([left, right], i) => { all[i] = [all[i]?.[0] ?? left + move, right + move]; });
      ends.delete(child);
    }
    const mid = at.reduce((sum, value) => sum + value, 0) / (own.length || 1);
    own.forEach((child, i) => x.set(child, at[i] - mid));
    ends.set(key, [[0, 0], ...all.map(([left, right]) => [left - mid, right - mid])]);
  }
  const up = config.orientation === "up" ? 1 : -1, places = new Map<string, number[]>([[root, [0, 0, 0]]]);
  for (const key of order) for (const child of children.get(key)!) places.set(child, [places.get(key)![0] + x.get(child)!, up * depth.get(child)!, 0]);
  const points = keys.map((key) => places.get(key)!);
  const mid = [0, 1].map((axis) => (Math.min(...points.map((p) => p[axis])) + Math.max(...points.map((p) => p[axis]))) / 2);
  return points.map((p) => [p[0] - mid[0], p[1] - mid[1], 0]);
}

function treePlaces(keys: string[], edges: EdgeTuple[], config: Record<string, any>, scale: number | number[]): Record<string, number[]> {
  const points = treeLayout(keys, edges, config), size = [0, 1].map((axis) => 2 * Math.max(0, ...points.map((p) => p[axis])));
  const by: number[] = config.vertex_spacing
    ?? (Array.isArray(scale) ? scale.map((s, axis) => (size[axis] > 0 ? (2 * s) / size[axis] : 1)) : [0, 1].map(() => (2 * scale) / (Math.max(...size) || 1)));
  return Object.fromEntries(keys.map((key, i) => [key, [points[i][0] * by[0], points[i][1] * by[1], 0]]));
}

/** networkx `spectral_layout()`: the eigenvectors of the second and third smallest eigenvalue of the graph's Laplacian. */
function spectralLayout(keys: string[], edges: EdgeTuple[]): Record<string, number[]> {
  const n = keys.length, at = new Map(keys.map((key, i) => [key, i]));
  if (n < 3) return rescaled(keys, keys.map((_, i) => [i, 0]));
  const A = keys.map(() => new Float64Array(n)), vectors = keys.map((_, i) => new Float64Array(n).fill(1, i, i + 1)); // one vector a row
  for (const [u, v] of edges) {
    const i = at.get(String(u)), j = at.get(String(v));
    if (i === undefined || j === undefined || i === j) continue;
    A[i][j] = A[j][i] = -1;
  }
  A.forEach((row, i) => { row[i] = -row.reduce((sum, value) => sum + value, 0); });
  // Jacobi: turn two axes at a time until the matrix is diagonal. It is symmetric, so each column is written from its row.
  const turn = (a: Float64Array, b: Float64Array, c: number, s: number): void => {
    for (let k = 0; k < n; k++) { const x = a[k], y = b[k]; a[k] = c * x - s * y; b[k] = s * x + c * y; }
  };
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += A[p][q] ** 2;
    if (off < 1e-20) break;
    const least = sweep < 4 ? Math.sqrt(off) / (5 * n) : 1e-14; // the large ones first
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const P = A[p], Q = A[q], pq = P[q];
      if (Math.abs(pq) < least) continue;
      const theta = (Q[q] - P[p]) / (2 * pq), t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.hypot(theta, 1)), c = 1 / Math.hypot(t, 1), s = t * c;
      const pp = P[p] - t * pq, qq = Q[q] + t * pq;
      turn(P, Q, c, s);
      P[p] = pp; Q[q] = qq; P[q] = Q[p] = 0;
      for (let k = 0; k < n; k++) { A[k][p] = P[k]; A[k][q] = Q[k]; }
      turn(vectors[p], vectors[q], c, s);
    }
  }
  const [, x, y] = keys.map((_, i) => i).sort((i, j) => A[i][i] - A[j][j]);
  return rescaled(keys, keys.map((_, i) => [vectors[x][i], vectors[y][i]]));
}

/** Kamada and Kawai: the distance of two vertices is as near as it can be to the one that is wanted, by default the number of edges between them. */
function kamadaKawaiLayout(keys: string[], edges: EdgeTuple[], config: Record<string, any>): Record<string, number[]> {
  const n = keys.length, at = new Map(keys.map((key, i) => [key, i])), far = keys.map((_, i) => keys.map((_, j) => (i === j ? 0 : Infinity)));
  const set = (u: unknown, v: unknown, d: number): void => {
    const i = at.get(String(u)), j = at.get(String(v));
    if (i !== undefined && j !== undefined && i !== j) far[i][j] = far[j][i] = Math.min(far[i][j], d);
  };
  const entries = (o: any): Array<[unknown, any]> => (o instanceof Map ? [...o] : Object.entries(o));
  if (config.dist) {
    for (const [u, row] of entries(config.dist)) for (const [v, d] of entries(row)) {
      if (!(u === v || d > 0)) throw new Error(`Graph: layout_config.dist has to be greater than 0, not ${d} (from ${u} to ${v})`);
      set(u, v, d);
    }
  } else for (const [u, v] of edges) set(u, v, 1);
  // A distance that was not given is the shortest way there.
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) far[i][j] = Math.min(far[i][j], far[i][k] + far[k][j]);
  let most = 1;
  for (const row of far) for (const d of row) if (d > most && d < Infinity) most = d;
  for (const row of far) row.forEach((d, j) => { if (d === Infinity) row[j] = most + 1; });
  // Each vertex in turn goes to where the others want it on average, a near one counting more (stress majorization).
  const start = circularLayout(keys), points = keys.map((key) => [start[key][0] * most / 2, start[key][1] * most / 2]);
  for (let round = 0; round < 1000; round++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      let x = 0, y = 0, sum = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const w = 1 / far[i][j] ** 2, dx = points[i][0] - points[j][0], dy = points[i][1] - points[j][1], ratio = far[i][j] / (Math.hypot(dx, dy) || 1e-9);
        x += w * (points[j][0] + dx * ratio); y += w * (points[j][1] + dy * ratio); sum += w;
      }
      if (!sum) continue;
      moved = Math.max(moved, Math.hypot(x / sum - points[i][0], y / sum - points[i][1]));
      points[i] = [x / sum, y / sum];
    }
    if (moved < 1e-7 * most) break;
  }
  return rescaled(keys, points);
}

function computeLayout(
  vertices: VertexId[],
  edges: EdgeTuple[],
  layout: NonNullable<GraphConfig["layout"]>,
  layoutConfig: Record<string, any>,
  scale: number | number[],
): Record<string, number[]> {
  const keys = vertices.map(String);
  if (typeof layout === "function") {
    const places = layout([...vertices], edges.map((e) => [...e] as EdgeTuple), scale, layoutConfig);
    const at = new Map([...(places instanceof Map ? places : Object.entries(places))].map(([id, p]) => [String(id), p as number[]]));
    return Object.fromEntries(keys.map((key) => {
      const p = at.get(key);
      if (!p) throw new Error(`Graph: the layout function gives no place for vertex ${key}`);
      return [key, [p[0], p[1], p[2] ?? 0]];
    }));
  }
  if (layout === "tree") return treePlaces(keys, edges, layoutConfig, scale);
  const unit = unitLayout(vertices, edges, layout, layoutConfig);
  for (const key of Object.keys(unit)) unit[key] = Array.isArray(scale) ? unit[key].map((x, axis) => x * (scale[axis] ?? 1)) : V.scale(unit[key], scale);
  return unit;
}

function unitLayout(
  vertices: VertexId[],
  edges: EdgeTuple[],
  layout: LayoutName | Record<string, number[]>,
  layoutConfig: Record<string, any>,
): Record<string, number[]> {
  // Explicit position dict.
  if (layout && typeof layout === "object") {
    const out: Record<string, number[]> = {};
    for (const v of vertices) {
      const p = (layout as Record<string, number[]>)[String(v)];
      out[String(v)] = p ? [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0] : [0, 0, 0];
    }
    return out;
  }
  switch (layout) {
    case "shell":
      // One shell is the circular layout (and stays byte-identical to it);
      // layout_config.nlist opts into the multi-ring layout.
      if (layoutConfig?.nlist != null) return shellLayout(vertices, layoutConfig.nlist, layoutConfig);
      return circularLayout(vertices);
    case "circular":
      return circularLayout(vertices);
    case "random":
      return randomLayout(vertices, layoutConfig);
    case "spiral":
      return spiralLayout(vertices.map(String), layoutConfig);
    case "partite":
      return partiteLayout(vertices.map(String), layoutConfig);
    case "spectral":
      return spectralLayout(vertices.map(String), edges);
    case "kamada_kawai":
      return kamadaKawaiLayout(vertices.map(String), edges, layoutConfig);
    // "planar" is an alias of "spring": there is no planar embedding, so the
    // result may have crossing edges even for a planar graph (README, "Honest
    // divergences").
    case "spring":
    case "planar":
      return springLayout(vertices, edges, layoutConfig);
    default:
      throw new Error(`Graph: there is no layout ${JSON.stringify(layout)}. There are ${LAYOUTS.join(", ")}, an object with the places, and a function`);
  }
}

// ---------------------------------------------------------------------------
// GenericGraph base class
// ---------------------------------------------------------------------------

export class GenericGraph extends VMobject {
  /** Map of String(id) -> vertex mobject. */
  vertices: Map<string, Mobject>;
  /** Map of "u,v" (String) -> edge mobject. */
  edges: Map<string, any>;

  _vertexIds: VertexId[];
  _edgeTuples: EdgeTuple[];
  _layout: Record<string, number[]>;
  _layoutScale: number | number[];
  /** How large each vertex was when it was made. */
  private _sizes = new WeakMap<Mobject, number>();
  private _usedLayout: NonNullable<GraphConfig["layout"]>;
  _config: GraphConfig;
  _directed: boolean;
  _labelsById: Map<string, Mobject>;

  constructor(
    vertices: VertexId[] = [],
    edges: EdgeTuple[] = [],
    config: GraphConfig = {},
    directed = false,
  ) {
    super();
    this.vertices = new Map();
    this.edges = new Map();
    this._labelsById = new Map();
    this._vertexIds = [...vertices];
    this._edgeTuples = edges.map((e) => [e[0], e[1]] as EdgeTuple);
    this._config = config;
    this._directed = directed;
    this._layoutScale = config.layout_scale ?? 2;

    const layout = this._usedLayout = config.layout ?? "spring";
    this._layout = computeLayout(
      this._vertexIds,
      this._edgeTuples,
      layout,
      config.layout_config ?? {},
      this._layoutScale,
    );

    // Build vertices first (edges need their centers), then edges.
    for (const id of this._vertexIds) this._buildVertex(id);
    for (const e of this._edgeTuples) this._buildEdge(e[0], e[1]);
  }

  // -- helpers -------------------------------------------------------------

  static edgeKey(u: VertexId, v: VertexId): string {
    return `${String(u)},${String(v)}`;
  }

  _position(id: VertexId): number[] {
    const p = this._layout[String(id)];
    return p ? [p[0], p[1], p[2]] : [0, 0, 0];
  }

  _buildVertex(id: VertexId, place = this._position(id)): Mobject {
    const key = String(id);
    const cfg = this._config.vertex_config ?? {};
    const perVertex = (cfg as any)[key] ?? cfg;
    const labels = this._config.labels, entry = labels === true ? String(id) : labels ? labels[key] : undefined;
    const label = entry == null || entry instanceof Mobject ? entry : new Text(String(entry), { fontSize: 0.3, color: "#000000" });
    // A name or a number is black, so the dot is made big enough to hold it, as in Manim.
    const Type = this._config.vertex_type, holds = Type === LabeledDot || Type?.prototype instanceof LabeledDot;
    const around = holds || (label && !Type && !(entry instanceof Mobject));
    const mob: Mobject = around ? new (holds ? Type! : LabeledDot)(label ?? (perVertex as any).label ?? "", { ...perVertex }) : new (Type ?? Dot)({ ...perVertex });
    mob.moveTo(place);
    this.vertices.set(key, mob);
    this._sizes.set(mob, reach(mob));
    this.add(mob);
    if (label) {
      label.moveTo(place);
      this._labelsById.set(key, label);
      if (!around) mob.add(label);
    }
    return mob;
  }

  _makeEdge(u: VertexId, v: VertexId): any {
    const [start, end] = this._edgeEnds(String(u), String(v));
    const EdgeType = this._config.edge_type ?? (this._directed ? Arrow : Line);
    return new EdgeType(start, end, this._edgeConfig(GenericGraph.edgeKey(u, v)));
  }

  private _edgeConfig(key: string): Record<string, any> {
    const cfg: Record<string, any> = this._config.edge_config ?? {}, own = cfg[key] ?? cfg;
    return this._directed ? { buff: 0, ...own } : { ...own };
  }

  /**
   * Where an edge starts and ends: in the middle of the vertices. In a directed graph where the line between the
   * middles leaves the one vertex and comes to the other, labels included, since an arrow's tip would be below the
   * vertex otherwise. `buff` is cut off there, if there is room for it.
   */
  private _edgeEnds(u: string, v: string, buff = 0): [number[], number[]] {
    const start = this._centerOfKey(u), end = this._centerOfKey(v), from = this.vertices.get(u), to = this.vertices.get(v);
    if (!this._directed || !from || !to || from === to) return [start, end];
    const way = V.normalize(V.sub(end, start)), back = V.scale(way, -1);
    let a: number[] = V.add(start, V.scale(way, wayOut(from, start, way))), b: number[] = V.add(end, V.scale(back, wayOut(to, end, back)));
    if (V.dot(V.sub(b, a), way) <= 1e-6) [a, b] = [start, end]; // one vertex covers the other
    return buff > 0 && V.distance(a, b) > 2 * buff ? [V.add(a, V.scale(way, buff)), V.add(b, V.scale(back, buff))] : [a, b];
  }

  _buildEdge(u: VertexId, v: VertexId): any {
    const key = GenericGraph.edgeKey(u, v);
    const edge = this._makeEdge(u, v);
    edge._graphEndpoints = [String(u), String(v)];
    if (String(u) === String(v) && typeof edge.getStart === "function") edge._loopStart = V.sub(edge.getStart(), this._centerOfKey(String(u)));
    const vertices = new Set(this.vertices.values());
    // The edges come before the vertices, so a line does not cross a vertex and its label. Manim gives them a lower
    // z-index for that, which also puts them below what is behind the whole graph.
    const first = this.submobjects.findIndex((m) => vertices.has(m));
    this.insert(first < 0 ? this.submobjects.length : first, edge);
    this.edges.set(key, edge);
    return edge;
  }

  // -- public API ----------------------------------------------------------

  /**
   * Move the vertices to another layout, and the edges with them: Manim's
   * `change_layout()`. Animated with `graph.animate.changeLayout("circular")`.
   * `layout_scale` is 2 unless it is given, as for a new graph.
   */
  changeLayout(layout: NonNullable<GraphConfig["layout"]> = "spring", config: Pick<GraphConfig, "layout_scale" | "layout_config"> = {}): this {
    this._layoutScale = config.layout_scale ?? 2;
    this._usedLayout = layout;
    this._layout = computeLayout(this._vertexIds, this._edgeTuples, layout, config.layout_config ?? {}, this._layoutScale);
    for (const [key, vertex] of this.vertices) vertex.moveTo(this._layout[key]);
    return this.updateEdges();
  }

  /** Lay every edge again between its vertices: from middle to middle, and an arrow from outline to outline. */
  updateEdges(): this {
    for (const [key, edge] of this.edges) {
      const [uk, vk] = edge._graphEndpoints as [string, string];
      if (edge._loopStart) {
        // From a vertex to itself: it keeps its shape.
        edge.shift(V.sub(V.add(this._centerOfKey(uk), edge._loopStart), edge.getStart()));
        continue;
      }
      const [start, end] = this._edgeEnds(uk, vk, this._directed ? this._edgeConfig(key).buff : 0);
      // Most vertices do not move in a frame.
      if (edge instanceof Arrow && edge.tipLength === edge._builtTipLength && V.distance(edge.getStart(), start) < 1e-9 && V.distance(edge.getEnd(), end) < 1e-9) continue;
      if (typeof edge.putStartAndEndOn === "function") {
        const move = (): void => {
          edge.putStartAndEndOn(start, end);
          // The arrow moves its tip along at the same size. An edge of a directed
          // graph gets a new one, sized for the edge's new length.
          if (this._directed && typeof edge.buildTip === "function") edge.buildTip();
        };
        if (edge instanceof Arrow) edge._fitStroke(move);
        else move();
      }
    }
    return this;
  }

  _centerOfKey(key: string): number[] {
    const mob = this.vertices.get(key);
    return mob ? mob.getCenter() : (this._layout[key] ?? [0, 0, 0]);
  }

  /**
   * From a place in the layout to one in the graph as it is now, moved, scaled and turned in the plane, and back.
   * When its vertices were moved one by one there is no such way, and a place stays what it is.
   */
  private _fromLayout(): { to: (p: number[]) => number[]; back: (p: number[]) => number[] } {
    const pairs = [...this.vertices].map(([key, m]) => [this._layout[key], m.getCenter()]), same = (p: number[]): number[] => [p[0], p[1], p[2] ?? 0];
    if (!pairs.length) return { to: same, back: same };
    const [a, b] = [0, 1].map((k) => V.centerOfMass(pairs.map((pair) => pair[k])));
    let re = 0, im = 0, sum = 0;
    for (const [from, now] of pairs) {
      const [x, y] = V.sub(from, a), [X, Y] = V.sub(now, b);
      re += x * X + y * Y; im += x * Y - y * X; sum += x * x + y * y;
    }
    [re, im] = sum > 1e-12 ? [re / sum, im / sum] : [1, 0];
    const size = re * re + im * im;
    const turn = ([x, y, z = 0]: number[], c: number, s: number): number[] => [x * c - y * s, x * s + y * c, z];
    const to = (p: number[]): number[] => V.add(b, turn(V.sub(same(p), a), re, im));
    // Two vertices fit every time. When one was moved by hand, they are farther apart but not larger.
    const [first] = this.vertices.values(), was = this._sizes.get(first) ?? 0;
    if (pairs.length === 2 && was > 0 && Math.abs(reach(first) / was - Math.sqrt(size)) > 0.01 * Math.sqrt(size)) return { to: same, back: same };
    if (size < 1e-12 || pairs.some(([from, now]) => V.distance(to(from), now) > 1e-6)) return { to: same, back: same };
    return { to, back: (p) => V.add(a, turn(V.sub(same(p), b), re / size, -im / size)) };
  }

  /**
   * Add one or more vertices. One goes to its place in `positions`, in the last argument, or to the one that it had
   * or that the `layout` of the graph has for it, and otherwise to the middle of the graph, as in Manim:
   * `graph.addVertices(4, 5, { positions: { 4: [1, 2, 0] } })`.
   */
  addVertices(...args: Array<VertexId | NewPlaces>): Mobject[] {
    const [ids, positions] = withPlaces(args);
    return this._addVertices(ids, positions);
  }

  private _addVertices(ids: VertexId[], positions: Record<string, number[]>): Mobject[] {
    const added: Mobject[] = [], layout = this._usedLayout, { to, back } = this._fromLayout(), middle = back(this.vertices.size ? this.getCenter() : [0, 0, 0]);
    for (const id of ids) {
      const key = String(id);
      if (this.vertices.has(key)) continue;
      if (Object.hasOwn(positions, key)) this._layout[key] = back(positions[key]);
      else if (!Object.hasOwn(this._layout, key)) {
        this._layout[key] = typeof layout === "object" && Object.hasOwn(layout, key) ? computeLayout([id], [], layout, {}, this._layoutScale)[key] : middle;
      }
      this._vertexIds.push(id);
      added.push(this._buildVertex(id, to(this._layout[key])));
    }
    return added;
  }

  /** Remove vertices and any incident edges. */
  removeVertices(...ids: VertexId[]): this {
    for (const id of ids) {
      const key = String(id);
      const mob = this.vertices.get(key);
      if (mob) this.remove(mob);
      this.vertices.delete(key);
      this._vertexIds = this._vertexIds.filter((v) => String(v) !== key);
      // Drop incident edges.
      for (const [ek, edge] of [...this.edges]) {
        const [uk, vk] = edge._graphEndpoints as [string, string];
        if (uk === key || vk === key) {
          this.remove(edge);
          this.edges.delete(ek);
        }
      }
      this._edgeTuples = this._edgeTuples.filter(
        (e) => String(e[0]) !== key && String(e[1]) !== key,
      );
    }
    return this;
  }

  /** Add one or more edges given as [u, v] pairs. A vertex that is not there is added, as in {@link addVertices}. */
  addEdges(...edges: Array<EdgeTuple | NewPlaces>): any[] {
    const added: any[] = [], [pairs, positions] = withPlaces(edges);
    for (const [u, v] of pairs as EdgeTuple[]) {
      const key = GenericGraph.edgeKey(u, v);
      if (this.edges.has(key)) continue;
      // Ensure endpoints exist.
      if (!this.vertices.has(String(u))) this._addVertices([u], positions);
      if (!this.vertices.has(String(v))) this._addVertices([v], positions);
      this._edgeTuples.push([u, v]);
      added.push(this._buildEdge(u, v));
    }
    return added;
  }

  /** Remove one or more edges given as [u, v] pairs. */
  removeEdges(...edges: EdgeTuple[]): this {
    for (const [u, v] of edges) {
      const key = GenericGraph.edgeKey(u, v);
      const edge = this.edges.get(key);
      if (edge) this.remove(edge);
      this.edges.delete(key);
      this._edgeTuples = this._edgeTuples.filter(
        (e) => GenericGraph.edgeKey(e[0], e[1]) !== key,
      );
    }
    return this;
  }

  /**
   * @internal `graph.animate.addVertices(4)` and the like, as in CE: the new parts are drawn with `Create`, or with
   * the `animation` given in `graph.animate({ animation: FadeIn })`, and removed ones go with `Uncreate`.
   */
  _ownAnimation(name: string): ((args: any[], config: any) => AnimationGroup) | undefined {
    if (!["addVertices", "addEdges", "removeVertices", "removeEdges"].includes(name)) return undefined;
    const adds = name.startsWith("add");
    return (args, { animation = adds ? Create : Uncreate, ...config }) => {
      const before = [...this.submobjects];
      (this as any)[name](...args);
      // The graph is part of it, so the play adds it when it is not there, as for any other animation (CE `group=self`).
      const all = (parts: Animation[]): AnimationGroup => new AnimationGroup([new Animation(this, { runTime: Math.max(0, ...parts.map((a) => a.runTime)) || 1, introducer: true }), ...parts]);
      if (adds) return all(this.submobjects.filter((m) => !before.includes(m)).map((m) => new animation(m, config)));
      // What goes is drawn until the end.
      const gone = before.filter((m) => !this.submobjects.includes(m));
      this.submobjects = before;
      const group = all(gone.map((m) => Object.assign(new animation(m, config), { remover: false }))), finish = group.finish;
      group.finish = () => {
        finish.call(group);
        this.submobjects = this.submobjects.filter((m) => !gone.includes(m));
        return group;
      };
      return group;
    };
  }

  /** All vertex mobjects, in insertion order. */
  getVertexMobjects(): Mobject[] {
    return [...this.vertices.values()];
  }

  /** All edge mobjects, in insertion order. */
  getEdgeMobjects(): any[] {
    return [...this.edges.values()];
  }

  /** The vertex mobject for a given id (manim's Graph.__getitem__). */
  getVertex(id: VertexId): Mobject | undefined {
    return this.vertices.get(String(id));
  }

  /** Convenience alias mirroring Python's `graph[id]`. */
  __getitem__(id: VertexId): Mobject | undefined {
    return this.getVertex(id);
  }

  /** The edge mobject for a given [u, v] pair. */
  getEdge(u: VertexId, v: VertexId): any {
    return this.edges.get(GenericGraph.edgeKey(u, v));
  }

  /** Attach updateEdges as a per-frame updater so edges track moving vertices. */
  addEdgeUpdater(): this {
    this.addUpdater(() => {
      this.updateEdges();
    });
    return this;
  }
}

// ---------------------------------------------------------------------------
// Public classes
// ---------------------------------------------------------------------------

/** The arguments of a graph from `{ nodes, edges }`. */
function readData(data: GraphData): [VertexId[], EdgeTuple[]] {
  const edges = (data.edges ?? data.links ?? []).map((e): EdgeTuple => (Array.isArray(e) ? [e[0], e[1]] : [e.source, e.target]));
  return [data.nodes.map((node) => (node !== null && typeof node === "object" ? node.id : node)), edges];
}

/** How far the points of a mobject are from its first one: a size that stays the same when it is turned. */
function reach(m: Mobject): number {
  const points = [...m.allPoints()];
  return points.reduce((far, p) => Math.max(far, V.distance(points[0], p)), 0);
}

/** Undirected graph (edges are Lines by default). */
export class Graph extends GenericGraph {
  constructor(vertices: VertexId[] = [], edges: EdgeTuple[] = [], config: GraphConfig = {}) {
    super(vertices, edges, config, false);
  }

  /** A graph from data: `{ nodes: [{ id }], links: [{ source, target }] }`, as d3 has it and as networkx writes it. */
  static from(data: GraphData, config: GraphConfig = {}): Graph {
    return new Graph(...readData(data), config);
  }
}

/** Directed graph (edges are Arrows by default). */
export class DiGraph extends GenericGraph {
  constructor(vertices: VertexId[] = [], edges: EdgeTuple[] = [], config: GraphConfig = {}) {
    super(vertices, edges, config, true);
  }

  /** A graph from data: `{ nodes: [{ id }], links: [{ source, target }] }`, as d3 has it and as networkx writes it. */
  static from(data: GraphData, config: GraphConfig = {}): DiGraph {
    return new DiGraph(...readData(data), config);
  }
}

export default Graph;
