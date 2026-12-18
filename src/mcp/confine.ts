// Project-root confinement for the MCP server. Every path an agent supplies goes through resolveInRoot():
// it must be relative, free of `..`, and its REAL location (symlinks resolved) must be inside the root.
// Node-only. Imports nothing from the MCP SDK, so it loads without the optional peers.
import { realpathSync, statSync, lstatSync, mkdirSync, openSync, fstatSync, readSync, closeSync, constants } from "node:fs";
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
    return realpathSync(dir);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new ConfinementError(`${name} exists in the project but is not a plain directory; remove or rename it`);
  return realpathSync(dir);
}

/**
 * Read a file the server itself just wrote into `dir` (a real, already-verified directory), refusing anything that is
 * not a regular, singly-linked file directly inside it. Only the PARENT of `file` is resolved; the final name is opened
 * as given with O_NOFOLLOW, so a symlink swapped in after the write is refused rather than followed. The type, link
 * count and size are taken from the open descriptor, so the checks and the read are on the same inode. Never reads
 * more than `maxBytes`. Non-blocking open, so a FIFO swapped in cannot hang the server.
 */
export function readRegularFileCapped(dir: string, file: string, maxBytes: number): Buffer {
  let parent: string;
  try {
    parent = realpathSync(dirname(file));
  } catch {
    throw new ConfinementError("the output file is not available");
  }
  const name = basename(file);
  if (parent !== dir || name === "" || name === "." || name === "..") throw new ConfinementError("the output file is not directly inside the output directory");
  let fd: number;
  try {
    fd = openSync(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    throw new ConfinementError("the output file could not be opened as a plain file");
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new ConfinementError("the output is not a regular file");
    if (st.nlink !== 1) throw new ConfinementError("the output file has other hard links");
    if (st.size > maxBytes) throw new ConfinementError(`the output is larger than ${maxBytes} bytes`);
    const buf = Buffer.alloc(st.size);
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
