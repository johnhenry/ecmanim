// Project-root confinement for the MCP server. Every path an agent supplies goes through resolveInRoot():
// it must be relative, free of `..`, and its REAL location (symlinks resolved) must be inside the root.
// Node-only. Imports nothing from the MCP SDK, so it loads without the optional peers.
import { realpathSync, statSync, lstatSync, mkdirSync, openSync, fstatSync, readSync, closeSync, constants } from "node:fs";
import { rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve, sep, relative, join, dirname, basename } from "node:path";

/** A refused path or root. The message is safe to show to an agent: it never contains an absolute path. */
export class ConfinementError extends Error {
  override name = "ConfinementError";
}

const MAX_PATH = 512;

/** Resolve the project root once, at start-up. Throws ConfinementError when it is unset or not a directory. */
export function openRoot(dir: string | undefined): string {
  if (typeof dir !== "string" || dir.trim() === "") throw new ConfinementError("--project <dir> is required: the MCP server only touches files inside one declared project directory");
  let real: string;
  try {
    real = realpathSync(resolve(dir));
  } catch {
    throw new ConfinementError("--project directory does not exist");
  }
  if (!statSync(real).isDirectory()) throw new ConfinementError("--project is not a directory");
  return real;
}

const isInside = (root: string, p: string): boolean => p === root || p.startsWith(root + sep);

/**
 * Resolve an agent-supplied relative path to its real absolute path inside `root`.
 * Refuses: non-strings, empty, NUL, over-long, absolute (POSIX, UNC, drive letter, URL), any `..` segment,
 * and anything whose real path (after following symlinks, including the last component) is outside the root.
 */
export function resolveInRoot(root: string, rel: unknown, opts: { kind?: "file" | "dir" } = {}): string {
  if (typeof rel !== "string" || rel.length === 0) throw new ConfinementError("path must be a non-empty string, relative to the project root");
  if (rel.length > MAX_PATH) throw new ConfinementError(`path must be at most ${MAX_PATH} characters`);
  if (rel.includes("\0")) throw new ConfinementError("path must not contain NUL");
  if (rel.startsWith("/") || rel.startsWith("\\") || /^[a-zA-Z]:/.test(rel) || /^[a-z][a-z0-9+.-]*:\/\//i.test(rel)) {
    throw new ConfinementError("path must be relative to the project root, not absolute");
  }
  if (rel.split(/[\\/]+/).some((s) => s === "..")) throw new ConfinementError("path must not contain '..' segments");
  let real: string;
  try {
    real = realpathSync(resolve(root, rel));
  } catch {
    throw new ConfinementError(`not found in the project: ${rel}`);
  }
  if (!isInside(root, real)) throw new ConfinementError("path resolves outside the project root (symlink escape)");
  const st = statSync(real);
  if (opts.kind === "file" && !st.isFile()) throw new ConfinementError(`not a file: ${rel}`);
  if (opts.kind === "dir" && !st.isDirectory()) throw new ConfinementError(`not a directory: ${rel}`);
  return real;
}

/** Root-relative, forward-slash form of an absolute path inside the root. */
export function toRel(root: string, abs: string): string {
  return relative(root, abs).split(sep).join("/");
}

/** Create (or reuse) the dedicated output directory directly under the root. Refuses a symlink or a file in its place. */
export function ensureOutputDir(root: string, name: string): string {
  const dir = join(root, name);
  let st;
  try {
    st = lstatSync(dir);
  } catch {
    mkdirSync(dir);
    st = lstatSync(dir);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new ConfinementError(`${name} exists in the project but is not a plain directory; remove or rename it`);
  if (realpathSync(dir) !== dir) throw new ConfinementError(`${name} is not directly in the project`);
  return dir;
}

/** @internal For the tests: how the file is opened. */
export interface OpenOptions {
  /** The flag that refuses a link in open(). Windows has none; there it is 0. */
  noFollow?: number;
  open?: (path: string, flags: number) => number;
}

/**
 * Read `path`, a real path, and refuse anything that is not a plain file there. With O_NOFOLLOW open() itself refuses
 * a link. Windows has no such flag, so the file that was opened is compared with what lies at the path: it must not be
 * a link or junction before and after, be the same file, and its real path must be the path itself. This way a link
 * that is swapped in between is seen on every system. Type, link count and size are taken from the open descriptor.
 */
function readPlainFile(path: string, maxBytes: number, what: string, singleLink: boolean, o: OpenOptions = {}): Buffer {
  const noFollow = o.noFollow ?? constants.O_NOFOLLOW ?? 0;
  const changed = (): never => { throw new ConfinementError(`${what} could not be opened as a plain file`); };
  const look = () => {
    try {
      const st = lstatSync(path, { bigint: true });
      return st.isSymbolicLink() ? changed() : st;
    } catch {
      return changed();
    }
  };
  look();
  let fd: number;
  try {
    fd = (o.open ?? openSync)(path, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));
  } catch {
    return changed();
  }
  try {
    const st = fstatSync(fd, { bigint: true });
    if (!st.isFile()) throw new ConfinementError(`${what} is not a regular file`);
    const at = look();
    // Some versions of Node give 32 and some 64 bits of the volume's number on Windows, so only the low ones count.
    if (at.ino !== st.ino || BigInt.asUintN(32, at.dev) !== BigInt.asUintN(32, st.dev)) changed();
    let real = "";
    try { real = realpathSync(path); } catch { changed(); }
    if (real !== path) changed();
    if (singleLink && st.nlink !== 1n) throw new ConfinementError(`${what} has other hard links`);
    if (st.size > BigInt(maxBytes)) throw new ConfinementError(`${what} is larger than ${maxBytes} bytes`);
    const buf = Buffer.alloc(Number(st.size));
    let off = 0;
    while (off < buf.length) {
      const n = readSync(fd, buf, off, buf.length - off, off);
      if (n === 0) break;
      off += n;
    }
    return off === buf.length ? buf : buf.subarray(0, off);
  } finally {
    closeSync(fd);
  }
}

/**
 * Read a file the server itself just wrote into `dir` (a real, already-verified directory), refusing anything that is
 * not a regular, singly-linked file directly inside it. Only the PARENT of `file` is resolved; the final name is opened
 * as given, and a link in its place is refused rather than followed. Never reads more than `maxBytes`. Non-blocking
 * open, so a FIFO swapped in cannot hang the server.
 */
export function readRegularFileCapped(dir: string, file: string, maxBytes: number, open?: OpenOptions): Buffer {
  let parent: string;
  try {
    parent = realpathSync(dirname(file));
  } catch {
    throw new ConfinementError("the output file is not available");
  }
  const name = basename(file);
  if (parent !== dir || name === "" || name === "." || name === "..") throw new ConfinementError("the output file is not directly inside the output directory");
  return readPlainFile(join(dir, name), maxBytes, "the output file", true, open);
}

/** Read a file of the project that an agent named. A link inside the project is fine; one that is swapped in after the check is not. */
export function readInRoot(root: string, rel: unknown, maxBytes: number, open?: OpenOptions): Buffer {
  return readPlainFile(resolveInRoot(root, rel, { kind: "file" }), maxBytes, "the file", false, open);
}

/** True while `dir`, a real directory, is still in its place, and not a link or junction to another one. */
export function isStillDir(dir: string): boolean {
  try {
    const st = lstatSync(dir);
    return !st.isSymbolicLink() && st.isDirectory() && realpathSync(dir) === dir;
  } catch {
    return false;
  }
}

/** Delete files, and folders with what is in them. A file that is still in use, as Windows has it, is tried again for `ms`; what stays is left. `may` is asked before each file. Never throws. */
export async function removeQuietly(paths: string[], ms = 3000, may: () => boolean = () => true): Promise<void> {
  const end = Date.now() + ms;
  for (let left = paths; ;) {
    const failed: string[] = [];
    for (const p of left) {
      if (!may()) return;
      await rm(p, { force: true, recursive: true }).catch(() => { failed.push(p); });
    }
    if (!failed.length || Date.now() >= end) return;
    left = failed;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** `text` with a name in place of each folder, also where it is written as a file URL, as in a stack trace, or in JSON. */
export function hideFolders(text: string, folders: Array<[dir: string, name: string]>, windows = process.platform === "win32"): string {
  for (const [dir, name] of folders) {
    const plain = dir.replace(/[\\/]+$/, "");
    if (plain.length < 2) continue;
    const forms = [pathToFileURL(plain, { windows }).href, JSON.stringify(plain).slice(1, -1), plain, ...(windows ? [plain.replaceAll("\\", "/")] : [])];
    const any = forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    text = text.replace(new RegExp(any, windows ? "gi" : "g"), () => name);
  }
  return text;
}

/** True when `b` is structurally a PNG: signature, an IHDR first chunk with 1..maxW x 1..maxH dimensions, and a closing IEND. */
export function looksLikePng(b: Buffer, maxW: number, maxH: number): boolean {
  if (b.length < 8 + 25 + 12) return false;
  if (!b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return false;
  if (b.readUInt32BE(8) !== 13 || b.toString("latin1", 12, 16) !== "IHDR") return false;
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  if (w < 1 || h < 1 || w > maxW || h > maxH) return false;
  return b.readUInt32BE(b.length - 12) === 0 && b.toString("latin1", b.length - 8, b.length - 4) === "IEND";
}
