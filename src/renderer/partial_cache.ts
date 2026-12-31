// Pruning of the partial-movie cache (#146): `<output dir>/partial` holds one
// file per play()/wait segment and grows without limit. `max_files_cached`
// (off by default) caps it, least recently used first.
//
// "Used" is the file's mtime: a render that has a limit set refreshes the
// mtime of every partial it concatenates, then prunes. The files of the
// current concat list are never deleted, so a scene with more segments than
// the limit still renders and keeps all of its own partials.

/// <reference types="node" />
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync, utimesSync } from "node:fs";
import { join, resolve } from "node:path";
import { fnv1a } from "../scene/fingerprint.ts";

// The names that partialNames() below makes, such as `0ef71d78-c786f6a8-vceaadee9.mp4` and
// `after3-c786f6a8-enc-veryfast-28-vceaadee9-1b2c3d4e.mp4`: only these files are ever deleted.
// Not the ones being written, `<stem>.tmp-<suffix>.<ext>` (ffmpeg.ts tempPathFor), and not
// those of ecmanim before 0.21, which had no `-v` part.
const PARTIAL_RE = /^(?:(?:\d+-)?[0-9a-f]{8}|after(?:-1|\d+))-[0-9a-f]{8}(?:-[\w.-]+)?-v[0-9a-f]{8}(?:-[0-9a-f]{8})?\.(?:mp4|webm|mov)$/;

/**
 * Resolve a `max_files_cached` value: `undefined`, `null`, `-1` (Manim CE's
 * spelling) and `Infinity` mean no limit and return `null`; a non-negative
 * integer is the limit. Anything else throws.
 */
export function resolveMaxFilesCached(value: unknown): number | null {
  if (value === undefined || value === null || value === -1 || value === Infinity) return null;
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (n === -1) return null;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) {
    throw new Error(`max_files_cached must be a non-negative integer, or -1 for no limit (got ${String(value)})`);
  }
  return n;
}

/**
 * The partial files in `cacheDir`, least recently used first: only files with a name
 * that a render gives them, not the files being written. None when it does not exist.
 */
export function partialFiles(cacheDir: string): Array<{ path: string; mtime: number; size: number }> {
  if (!existsSync(cacheDir)) return [];
  const files: Array<{ path: string; mtime: number; size: number }> = [];
  for (const name of readdirSync(cacheDir)) {
    if (!PARTIAL_RE.test(name)) continue;
    const path = resolve(join(cacheDir, name));
    try {
      const st = statSync(path);
      if (st.isFile()) files.push({ path, mtime: st.mtimeMs, size: st.size });
    } catch { /* removed meanwhile */ }
  }
  // The name breaks ties so the order is stable.
  return files.sort((a, b) => a.mtime - b.mtime || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export interface PrunePartialCacheResult {
  /** Partial files found before pruning. */
  total: number;
  /** Paths deleted, least recently used first. */
  removed: string[];
}

/**
 * Mark `keep` as used now, then delete the least recently used partial files
 * in `cacheDir` until at most `maxFiles` remain. Files in `keep` (the current
 * render's concat list) are never deleted, even when there are more of them
 * than `maxFiles`. Files being written and files with any other name than a
 * render gives its partials are left alone. A missing directory is not an error.
 */
export function prunePartialCache(cacheDir: string, maxFiles: number, keep: Iterable<string> = []): PrunePartialCacheResult {
  if (!Number.isInteger(maxFiles) || maxFiles < 0) throw new Error(`prunePartialCache: maxFiles must be a non-negative integer (got ${String(maxFiles)})`);
  const kept = new Set<string>();
  const now = new Date();
  for (const p of keep) {
    const abs = resolve(p);
    kept.add(abs);
    try { utimesSync(abs, now, now); } catch { /* gone or not ours: nothing to refresh */ }
  }
  const files = partialFiles(cacheDir);
  const total = files.length;
  const removed: string[] = [];
  let remaining = total;
  for (const f of files) {
    if (remaining <= maxFiles) break;
    if (kept.has(f.path)) continue;
    try { unlinkSync(f.path); removed.push(f.path); remaining--; } catch { /* another process removed it */ }
  }
  return { total, removed };
}

let version: string | undefined;
/** The version of ecmanim, or undefined when its package.json is not beside it (in a script made by a bundler). */
export function packageVersion(): string | undefined {
  if (version === undefined) {
    version = "";
    try {
      const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
      // Next to a bundle there can be the package.json of another project.
      if (pkg.name === "@johnhenry/ecmanim" && typeof pkg.version === "string") version = pkg.version as string;
    } catch { /* not there */ }
  }
  return version || undefined;
}

/**
 * Where a render keeps its partial files. A cached segment is named by its key,
 * shared by every output in the directory. A segment that is drawn every time,
 * and the frames drawn outside any segment, are named by the output as well.
 * With `everySegment` no two segments of a render share a file, whatever their keys.
 * `PARTIAL_RE` above has to match every name made here.
 */
export function partialNames(cacheDir: string, config: string, ext: string, outPath: string, everySegment = false) {
  // A release can draw the same scene in another way.
  const configHash = `${config}-v${fnv1a(packageVersion() ?? "unknown")}`;
  const own = fnv1a(resolve(outPath));
  const segment = (rec: { index: number; hash: string; uncached?: boolean }) =>
    join(cacheDir, `${everySegment ? `${rec.index}-` : ""}${rec.hash}-${configHash}${rec.uncached ? `-${own}` : ""}.${ext}`);
  /** The frames drawn after segment `index` and before the next one (-1: before the first). */
  const loose = (index: number) => join(cacheDir, `after${index}-${configHash}-${own}.${ext}`);
  return {
    segment,
    loose,
    /**
     * The files that make up the output, in order; `hasLoose` leaves out ones of an earlier render.
     * A segment that has frames must have its file: without it the video would be shorter (#483).
     * A file of loose frames can be missing only when nobody said that there is one.
     */
    inOrder(records: Array<{ index: number; hash: string; startFrame: number; endFrame: number; uncached?: boolean }>, hasLoose?: (index: number) => boolean): string[] {
      const files: string[] = [];
      const add = (file: string, needed: boolean, what: string) => {
        if (existsSync(file)) files.push(file);
        else if (needed) throw new Error(`cannot join the video: ${what} is missing (${file}). Something removed it from the cache during the render, such as another render with --flush_cache or --max_files_cached. Render again.`);
      };
      const addLoose = (index: number) => {
        if (hasLoose?.(index) ?? true) add(loose(index), hasLoose !== undefined, index < 0 ? "the part before the first segment" : `the part after segment ${index}`);
      };
      addLoose(-1);
      for (const r of records) {
        add(segment(r), r.endFrame > r.startFrame, `segment ${r.index}`);
        addLoose(r.index);
      }
      return files;
    },
  };
}
