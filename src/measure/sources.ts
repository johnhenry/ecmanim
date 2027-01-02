// Authoring-site capture for inspection reports (#172): which `file:line` in the
// author's own script was running when an object first appeared.
//
// `captureSources(scene)` attaches a read-only observer. When a play() or wait()
// segment starts it reads `new Error().stack` (play() has not yet awaited
// anything on the usual path, so the author's `await this.play(...)` line is
// still on the stack), drops ecmanim's own frames, and records the first
// remaining frame as the segment's source. Objects visible when a segment
// starts or ends (and those its animations target) are credited to the first
// segment that showed them. That is the PLAY that put the object on screen, not
// necessarily the line that constructed it, and objects reached only through an
// awaited helper may be credited to the helper's call site. When a stack
// cannot be read (no `Error().stack`, a minified bundle), sources are `null`;
// nothing is invented.

import type { Mobject } from "../mobject/Mobject.ts";
import type { Scene, SceneMoveStart } from "../scene/Scene.ts";
import { mobjectId } from "./geometry.ts";

const OWN_DIR = (() => {
  // Percent-decoded, so a checkout under a path with spaces or non-ASCII characters still matches stack paths.
  const p = new URL(".", import.meta.url).pathname;
  try { return decodeURIComponent(p).replace(/measure\/$/, ""); } catch { return p.replace(/measure\/$/, ""); }
})();

const INTERNAL = (path: string): boolean =>
  path.startsWith(OWN_DIR) ||
  /\/node_modules\/(@johnhenry\/)?ecmanim\//.test(path) ||
  path.startsWith("node:") || path.includes("node:internal");

/** The first stack frame that is not ecmanim's own, as `path:line` (relative to `cwd` when inside it). */
export function callerLocation(stack: string | undefined | null, cwd?: string): string | null {
  if (!stack) return null;
  for (const line of String(stack).split("\n")) {
    const m = /\(?((?:file:\/\/)?[^()\s]+?):(\d+):(\d+)\)?\s*$/.exec(line.trim());
    if (!m) continue;
    let path = m[1];
    if (path.startsWith("file://")) {
      try { path = decodeURIComponent(path.slice("file://".length)); } catch { path = path.slice("file://".length); }
    }
    if (INTERNAL(path)) continue;
    const base = cwd ?? (typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "");
    if (base && path.startsWith(base + "/")) path = path.slice(base.length + 1);
    return `${path}:${m[2]}`;
  }
  return null;
}

export interface CapturedSegment {
  /** The number of the play() or wait(), as `-n` counts them. A `move`, a moveCamera(), has no such number: it has its own among the moves. */
  index: number;
  kind: "play" | "wait" | "move";
  startFrame: number;
  time: number;
  /** `file:line` of the author's call, or null when it could not be read. */
  source: string | null;
  /** Short descriptions of the segment's animations, e.g. `Create(Circle#3)` (empty for a wait). */
  animations: string[];
}

export interface SourceCapture {
  /** Object id -> `file:line` of the first play/wait that showed it. Live: grows as the scene runs. */
  readonly locations: Map<string, string>;
  readonly segments: CapturedSegment[];
  detach(): void;
}

/** `Create(Circle#3)`: the animation class and the id of the object it targets, where known. */
export function describeAnimation(a: any, idOf: (m: Mobject) => string = mobjectId): string {
  const name = a?.constructor?.name ?? "Animation";
  const target = a?.mobject;
  let id = "";
  try { if (target && typeof target === "object") id = idOf(target); } catch { id = ""; }
  return id ? `${name}(${id})` : name;
}

export function captureSources(scene: Scene, opts: { ids?: (m: Mobject) => string; cwd?: string } = {}): SourceCapture {
  const idOf = opts.ids ?? mobjectId;
  const locations = new Map<string, string>();
  const segments: CapturedSegment[] = [];
  let current: string | null = null;
  const credit = (roots: Iterable<Mobject>): void => {
    if (!current) return;
    for (const r of roots) {
      const fam = typeof (r as any)?.getFamily === "function" ? (r as any).getFamily() : [r];
      for (const m of fam) {
        const id = idOf(m);
        if (!locations.has(id)) locations.set(id, current);
      }
    }
  };
  const start = (info: SceneMoveStart, kind: CapturedSegment["kind"]): void => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 64;
    let stack: string | undefined;
    try { stack = new Error().stack; } finally { Error.stackTraceLimit = limit; }
    current = callerLocation(stack, opts.cwd);
    segments.push({
      index: info.index, kind, startFrame: info.startFrame, time: info.time, source: current,
      animations: (info.animations ?? []).map((a) => describeAnimation(a, idOf)),
    });
    credit(scene.mobjects);
    credit((info.animations ?? []).map((a: any) => a?.mobject).filter(Boolean));
  };
  const detach = scene.observe({
    priority: 900,
    segmentStart(info) { start(info, info.kind); },
    segmentEnd() { credit(scene.mobjects); },
    moveStart(info) { start(info, "move"); },
    moveEnd() { credit(scene.mobjects); },
  });
  return { locations, segments, detach };
}
