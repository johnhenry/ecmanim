// The server half of Studio's code field (#159): typed lines run in a copy of the scene file that only the page
// that they were typed in gets, and go into the file when that page says so. Node only.
//
// A request has to come from this computer, from a page that this server sent, with the key of that page:
// Host and Origin are compared with a list, and there are no CORS headers, so that another site can neither
// send a line nor read an answer, also under a name that points to 127.0.0.1.

import { endOfConstruct, endOfStatement, offsetOf, rowOf, withoutComment } from "./scene_source.ts";

/** A typed line: after the n-th statement with this text, after another typed line, or at the end of construct(). */
interface TypedLine {
  id: number;
  text: string;
  after: { statement: string; n: number } | { near: string; n: number; end: true };
  /** Where it is in the file now; null when its place is gone. */
  at: number | null;
  error?: string;
}

interface Session {
  key: string;
  lines: TypedLine[];
  nextId: number;
  /** What the page shows: the source, and the copy of it with the typed lines. */
  source: string;
  hash: string;
  copy: string;
  /** Where the typed lines are in the copy. */
  parts: Array<{ id: number; from: number; to: number }>;
  undo: { before: Uint8Array; hash: string } | null;
  /** The page has asked for something, as it does when it opens. A page that is only loaded ahead has not. */
  used: boolean;
}

export interface CodeServerOptions {
  /** The folder that Studio serves. */
  root: string;
  /** The scene file, and its path for the browser. */
  file: string;
  url: string;
}

const LIMIT = 64 * 1024, SESSIONS = 20;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const AsyncFunction = (async () => {}).constructor as FunctionConstructor;
/** What the person at the page gets to read. */
class Refused extends Error { status: number; constructor(message: string, status = 409) { super(message); this.status = status; } }

export async function makeCodeServer({ root, file, url }: CodeServerOptions) {
  const fs = await import("node:fs/promises"), path = await import("node:path"), os = await import("node:os");
  const { createHash, randomBytes, timingSafeEqual } = await import("node:crypto");
  const { execFile } = await import("node:child_process");
  const sessions: Session[] = [], copies = new Map<string, string>();
  const hashOf = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

  /** Keep the newest keys of pages that were used and of those that were not: many of one kind do not push out the other. */
  const forget = (used: boolean): void => {
    const all = sessions.filter((s) => s.used === used);
    if (all.length > SESSIONS) sessions.splice(sessions.indexOf(all[0]), 1);
  };
  const names = (port: number): string[] => ["localhost", "127.0.0.1", "[::1]"].map((name) => `${name}:${port}`);
  const isHere = (req: any): boolean => LOOPBACK.has(req.socket.remoteAddress) && names(req.socket.localPort).includes(req.headers.host);

  /** The file itself when it is a link, and only inside of the folder that Studio serves. */
  const target = async (): Promise<string> => {
    const real = await fs.realpath(file), top = await fs.realpath(root);
    if (!real.startsWith(top.endsWith(path.sep) ? top : top + path.sep)) throw new Refused("The scene file is outside of the folder that Studio serves, so the line is not added. Copy it instead.");
    // A file that is replaced only needs a folder that can be written.
    await fs.access(real, fs.constants.W_OK).catch(() => { throw new Refused("The scene file is read-only, so nothing was written."); });
    return real;
  };
  const read = async (): Promise<{ data: Uint8Array; source: string; hash: string }> => {
    const data = await fs.readFile(file);
    let source: string;
    try { source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data); } catch { throw new Refused("The scene file is not UTF-8, so Studio cannot put lines into it."); }
    return { data, source, hash: hashOf(data) };
  };

  /** Does it parse as a module? Nothing of it runs. */
  const parses = async (source: string): Promise<boolean> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ecmanim-studio-"));
    try {
      const copy = path.join(dir, "scene.mjs");
      await fs.writeFile(copy, source, { mode: 0o600 });
      return await new Promise<boolean>((done) => execFile(process.execPath, ["--check", copy], { timeout: 10_000 }, (error) => done(!error)));
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  };

  const checkText = (text: unknown): string => {
    if (typeof text !== "string" || !text.trim()) throw new Refused("Type a line of code.", 400);
    if (/[\n\r\u2028\u2029]/.test(text)) throw new Refused("One row at a time.", 400);
    const line = withoutComment(text.trim());
    try { new AsyncFunction(`"use strict";\n${line}\n`); } catch (e) { throw new Refused((e as Error).message, 422); } // parsed, not run
    if (!line) throw new Refused("Type a line of code.", 400);
    return line;
  };

  /** `copy` with the typed lines, each in the row of its statement, so that the rows keep their numbers. */
  const build = (source: string, lines: TypedLine[], hold: boolean): Pick<Session, "copy" | "parts"> => {
    const order = lines.filter((l) => l.at !== null && !l.error).sort((a, b) => a.at! - b.at! || a.id - b.id);
    let copy = "", from = 0;
    const parts: Session["parts"] = [];
    for (const line of order) {
      copy += `${source.slice(from, line.at!)}; `;
      from = line.at!;
      const begin = copy.length;
      copy += `${line.text};`;
      // A line without a play() or wait() has no picture of its own.
      if (hold && !/\b(?:play|wait\w*)\s*\(/.test(line.text)) copy += " await this?.wait?.(0.5);";
      parts.push({ id: line.id, from: begin, to: copy.length });
    }
    return { copy: copy + source.slice(from), parts };
  };

  const occurrences = (source: string, text: string): number[] => {
    const all: number[] = [];
    for (let i = source.indexOf(text); i >= 0; i = source.indexOf(text, i + 1)) all.push(i);
    return all;
  };
  const place = (source: string, after: TypedLine["after"]): number | null => {
    const text = "end" in after ? after.near : after.statement, at = occurrences(source, text)[after.n];
    if (at === undefined) return null;
    return "end" in after ? endOfConstruct(source, at + text.length - 1) : at + text.length;
  };
  /** The statement that ends at `end`, from the start of its first row, to find it again when the file changes. */
  const nameOf = (source: string, at: number, end: number): { text: string; n: number } => {
    const start = source.lastIndexOf("\n", at - 1) + 1, text = source.slice(start, end);
    return { text, n: occurrences(source, text).indexOf(start) };
  };

  /** Where in the source a place in the copy is, and the typed line that it is in, if it is in one. */
  const inSource = (s: Session, at: number): { at: number; line?: TypedLine } => {
    let added = 0;
    for (const { id, from, to } of s.parts) {
      if (at < from) break;
      if (at <= to) return { at: 0, line: s.lines.find((l) => l.id === id) };
      added += to - from + 2; // and "; " before it
    }
    return { at: at - added };
  };

  /** Everything again: the copy, and which lines are in it. */
  const open = async (s: Session): Promise<object> => {
    const { source, hash } = await read();
    if (hash !== s.hash) for (const line of s.lines) line.at = place(source, line.after);
    for (const line of s.lines) line.error = line.at === null ? "Its place in the file is gone." : undefined;
    let made = build(source, s.lines, true);
    if (made.parts.length && !(await parses(made.copy))) {
      // await is not possible where the line is, or the file itself does not parse: then the browser says so.
      made = build(source, s.lines, false);
      if (!(await parses(made.copy)) && await parses(source)) {
        for (const line of s.lines) if (line.at !== null && !(await parses(build(source, [line], false).copy))) line.error = "It does not parse in its place in the file.";
        made = build(source, s.lines, false);
      }
    }
    Object.assign(s, { source, hash, ...made });
    const id = randomBytes(16).toString("hex");
    copies.set(id, s.copy);
    if (copies.size > SESSIONS) copies.delete(copies.keys().next().value!);
    return {
      module: `${url}?t=${Date.now()}&copy=${id}`, hash, undo: s.undo?.hash === hash,
      lines: s.lines.map((l) => {
        const part = s.parts.find((p) => p.id === l.id), row = part && rowOf(s.copy, part.from), start = part ? s.copy.lastIndexOf("\n", part.from) : 0;
        return { id: l.id, text: l.text, error: l.error, row, from: part && part.from - start, to: part && part.to - start };
      }),
    };
  };

  const actions: Record<string, (s: Session, body: any) => Promise<object>> = {
    open,
    async run(s, { text, at, end }) {
      const line = checkText(text), row = Number(at?.row), column = Number(at?.column);
      const offset = at ? offsetOf(s.copy, row, column) : null;
      if (offset === null) throw new Refused("Studio does not know where this step is in the scene file. Put a play() or wait() in the file first.");
      const here = inSource(s, offset);
      const tries: Array<[number | null, TypedLine["after"]]> = [];
      if (here.line && !end) tries.push([here.line.at, here.line.after]);
      else {
        let from = here.at;
        if (here.line) from = here.line.at === null ? 0 : here.line.at - 1;
        const stop = endOfStatement(s.source, from), { text: statement, n } = nameOf(s.source, from, stop);
        const last = endOfConstruct(s.source, from), atEnd: (typeof tries)[number] = [last, { near: statement, n, end: true }];
        const atStep: (typeof tries)[number] = [stop, { statement, n }];
        tries.push(...(end ? [atEnd, atStep] : [atStep, atEnd]));
      }
      for (const [k, [place, after]] of tries.entries()) {
        if (place === null || after.n < 0) continue;
        const typed: TypedLine = { id: s.nextId, text: line, after, at: place };
        if (!(await parses(build(s.source, [typed], false).copy))) continue;
        s.nextId++;
        s.lines.push(typed);
        const answer = await open(s);
        if (typed.error) { s.lines = s.lines.filter((l) => l !== typed); throw new Refused(typed.error, 422); }
        return { ...answer, note: k > 0 && !end ? "It is at the end of construct(): a line cannot go right after this step." : undefined };
      }
      throw new Refused("The line does not parse in this place. Is a name in it declared twice, or is the function not async?", 422);
    },
    async remove(s, { id }) {
      s.lines = s.lines.filter((l) => l.id !== id);
      return open(s);
    },
    /** Where the line would go in the file. Nothing is written. */
    async preview(s, { id }) {
      const { text, at, before } = insertion(s, id);
      return { row: rowOf(text, at), before, hash: s.hash, file: path.basename(file) };
    },
    async add(s, { id, hash }) {
      const { text } = insertion(s, id);
      if (hash !== s.hash) throw new Refused("The file has changed since you looked. Look at the place again.");
      if (!(await parses(text))) throw new Refused("The file does not parse with this line in it, so it was not written.", 422);
      const before = await write(s.hash, text);
      s.undo = { before, hash: hashOf(new TextEncoder().encode(text)) };
      s.lines = s.lines.filter((l) => l.id !== id);
      return open(s);
    },
    async undo(s) {
      if (!s.undo) throw new Refused("There is nothing to undo.");
      const { before, hash } = s.undo;
      await write(hash, before);
      s.undo = null;
      return open(s);
    },
  };

  /** The source with the line in it: in a row of its own after the statement, or in its row when more code follows there. */
  const insertion = (s: Session, id: unknown): { text: string; at: number; before: string } => {
    const line = s.lines.find((l) => l.id === id), { source } = s;
    if (!line || line.at === null || line.error) throw new Refused("This line has no place in the file.");
    const start = source.lastIndexOf("\n", line.at - 1) + 1, next = source.indexOf("\n", line.at), stop = next < 0 ? source.length : next;
    const before = source.slice(start, stop).trimEnd(), closed = /[;{}]$/.test(source.slice(0, line.at));
    const own = `${closed ? "" : ";"}${line.text}${/[;}]$/.test(line.text) ? "" : ";"}`;
    if (!/^\s*(?:\/\/.*|\/\*(?:[^*]|\*(?!\/))*\*\/\s*)?$/.test(source.slice(line.at, stop))) {
      return { text: `${source.slice(0, line.at)} ${own}${source.slice(line.at)}`, at: line.at + 1, before };
    }
    const eol = source.slice(0, stop).endsWith("\r") || (next < 0 && source.includes("\r\n")) ? "\r\n" : "\n";
    const indent = /^[ \t]*/.exec(before)![0] + (before.endsWith("{") ? "  " : ""), end = next < 0 ? stop : next + 1;
    return { text: next < 0 ? `${source}${eol}${indent}${own}` : `${source.slice(0, end)}${indent}${own}${eol}${source.slice(end)}`, at: next < 0 ? source.length + eol.length : end, before };
  };

  /** Write only over the version with this hash, and as a whole. Returns what was there. */
  const write = async (hash: string, content: string | Uint8Array): Promise<Uint8Array> => {
    const real = await target(), { mode } = await fs.stat(real), before = await fs.readFile(real);
    if (hashOf(before) !== hash) throw new Refused("The file on disk has changed, so nothing was written.");
    const temporary = path.join(path.dirname(real), `.${path.basename(real)}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      await fs.writeFile(temporary, content, { mode: mode & 0o777, flag: "wx" });
      await fs.chmod(temporary, mode & 0o777);
      if (hashOf(await fs.readFile(real)) !== hash) throw new Refused("The file on disk has changed, so nothing was written.");
      await fs.rename(temporary, real);
    } catch (e) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      if (["EACCES", "EPERM", "EROFS"].includes((e as NodeJS.ErrnoException).code ?? "")) throw new Refused("The folder of the scene file is read-only, so nothing was written.");
      throw e;
    }
    return before;
  };

  let queue: Promise<unknown> = Promise.resolve();
  const answer = (res: any, status: number, body: object): void => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(JSON.stringify(body));
  };

  return {
    /** The key for a page that is about to be sent; null for one that may not type code. */
    newPage(req: any): string | null {
      // Only for a page in a tab, and not each time that another site loads this address, as a picture or in a frame.
      if (!isHere(req) || !["document", undefined].includes(req.headers["sec-fetch-dest"])) return null;
      const key = randomBytes(32).toString("hex");
      sessions.push({ key, lines: [], nextId: 1, source: "", hash: "", copy: "", parts: [], undo: null, used: false });
      forget(false);
      return key;
    },
    /** A copy of the scene file with typed lines: once, for the page that asked for it. */
    takeCopy(req: any): string | undefined {
      const id = new URL(req.url, "http://localhost").searchParams.get("copy");
      if (!id || !isHere(req)) return undefined;
      const copy = copies.get(id);
      copies.delete(id);
      return copy;
    },
    async handle(req: any, res: any): Promise<void> {
      const refuse = (status: number, error: string): void => { req.resume(); answer(res, status, { error }); };
      if (req.method !== "POST") return refuse(405, "Only POST.");
      if (!isHere(req)) return refuse(403, "Code can only be typed on the computer that Studio runs on.");
      if (!names(req.socket.localPort).some((name) => req.headers.origin === `http://${name}` && req.headers.host === name)) return refuse(403, "This request does not come from Studio's own page.");
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? "")) return refuse(415, "Only JSON.");
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        for await (const part of req) {
          size += part.length;
          if (size > LIMIT) { answer(res, 413, { error: "That is too long." }); req.destroy(); return; }
          parts.push(part);
        }
      } catch { return; } // it broke off in the middle
      let body: any;
      try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { return answer(res, 400, { error: "That is not JSON." }); }
      const given = Buffer.from(String(body?.key ?? ""));
      const session = sessions.find(({ key }) => key.length === given.length && timingSafeEqual(Buffer.from(key), given));
      if (!session) return answer(res, 403, { error: "Studio does not know this page any more. Reload it." });
      // To the end, as the newest one.
      sessions.push(...sessions.splice(sessions.indexOf(session), 1));
      if (!session.used) { session.used = true; forget(true); }
      if (!Object.hasOwn(actions, body.action)) return answer(res, 400, { error: "Unknown action." });
      const turn = queue.then(() => actions[body.action](session, body));
      queue = turn.catch(() => {});
      try { answer(res, 200, await turn); } catch (e) { 
        const { code, message } = e as NodeJS.ErrnoException;
        if (e instanceof Refused) answer(res, e.status, { error: message });
        else if (code === "ENOENT") answer(res, 409, { error: "The scene file is not there any more." });
        else answer(res, 500, { error: `Studio could not do this: ${code ?? message}` }); // the message of a code has the path
      }
    },
  };
}
