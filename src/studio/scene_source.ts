// Where a typed line goes in the source of a scene (#159): after the statement that made a step, or at the end of
// construct(). A small reader of JavaScript that knows strings, templates, comments and brackets, and no more.
// What it finds is checked by parsing the whole file before it is used.

const OPEN = "([{", CLOSE = ")]}";
/** A statement goes on in the next row when its row ends, or the next one begins, with one of these. */
const GOES_ON_AFTER = /(?:[,.+\-*/%&|^=<>?:([{~!]|\b(?:await|return|new|typeof|void|in|of|instanceof|else|do))$/;
const GOES_ON_BEFORE = /^(?:[,.*/%&|^=<>?:()[\]`+-]|(?:in|of|instanceof|else)\b)/;

/** The end of the string, template, comment or regular expression that begins at `i`, or `i` when none does. */
function skip(src: string, i: number, before: string): number {
  const c = src[i];
  if (c === "/" && src[i + 1] === "/") { const end = src.indexOf("\n", i); return end < 0 ? src.length : end; }
  if (c === "/" && src[i + 1] === "*") { const end = src.indexOf("*/", i + 2); return end < 0 ? src.length : end + 2; }
  if (c === '"' || c === "'") {
    for (let k = i + 1; k < src.length; k++) { if (src[k] === "\\") k++; else if (src[k] === c) return k + 1; }
    return src.length;
  }
  if (c === "`") {
    for (let k = i + 1; k < src.length; k++) {
      if (src[k] === "\\") k++;
      else if (src[k] === "`") return k + 1;
      else if (src[k] === "$" && src[k + 1] === "{") k = closing(src, k + 1);
    }
    return src.length;
  }
  if (c === "/" && /(?:^|[(,=:[!&|?{};~+\-*%<>]|\b(?:return|typeof|case|await))$/.test(before)) {
    let set = false;
    for (let k = i + 1; k < src.length && src[k] !== "\n"; k++) {
      if (src[k] === "\\") k++;
      else if (src[k] === "[") set = true;
      else if (src[k] === "]") set = false;
      else if (src[k] === "/" && !set) return k + 1;
    }
  }
  return i;
}

/** What is before `i`, without spaces: enough to know whether a `/` begins a regular expression. */
const tail = (src: string, i: number): string => src.slice(Math.max(0, i - 40), i).trimEnd();

/** The bracket that closes the one at `i`. The end of the source when there is none. */
function closing(src: string, i: number): number {
  let depth = 0;
  for (let k = i; k < src.length;) {
    const next = skip(src, k, tail(src, k));
    if (next > k) { k = next; continue; }
    if (OPEN.includes(src[k])) depth++;
    else if (CLOSE.includes(src[k]) && --depth === 0) return k;
    k++;
  }
  return src.length;
}

const isComment = (src: string, i: number): boolean => src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*");

/** The end of the statement that has the call at `at` in it: after its `;`, or after its last sign. */
export function endOfStatement(src: string, at: number): number {
  let last = at;
  for (let i = at; i < src.length;) {
    const c = src[i], next = skip(src, i, tail(src, i));
    if (next > i) { if (!isComment(src, i)) last = next; i = next; continue; }
    if (c === ";") return i + 1;
    if (c === "}") return last;
    if (OPEN.includes(c)) { last = i = Math.min(src.length, closing(src, i) + 1); continue; }
    if (c === "\n" && !GOES_ON_AFTER.test(src.slice(at, last))) {
      const rest = src.slice(i).replace(/^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+/, "");
      if (!GOES_ON_BEFORE.test(rest)) return last;
    }
    if (/\S/.test(c)) last = i + 1;
    i++;
  }
  return last;
}

/** The end of the code between two places, without the space and the comments after it. */
function lastCode(src: string, from: number, to: number): number {
  let last = from;
  for (let i = from; i < to;) {
    const next = Math.max(i + 1, skip(src, i, tail(src, i)));
    if (!isComment(src, i) && /\S/.test(src[i])) last = next;
    i = next;
  }
  return last;
}

/** A row of code without the `//` comment at its end. */
export function withoutComment(row: string): string {
  for (let i = 0; i < row.length;) {
    if (row.startsWith("//", i)) return row.slice(0, i).trimEnd();
    i = Math.max(i + 1, skip(row, i, tail(row, i)));
  }
  return row;
}

/** The end of the code in the `construct()` that has `at` in it. null when there is none. */
export function endOfConstruct(src: string, at: number): number | null {
  for (let i = 0; i < src.length;) {
    const next = skip(src, i, tail(src, i));
    if (next > i) { i = next; continue; }
    if (src.startsWith("construct", i) && !/[\w$.]/.test(src[i - 1] ?? "")) {
      const args = /^construct\s*\(/.exec(src.slice(i));
      const body = args && closing(src, i + args[0].length - 1) + 1, open = body && /^\s*\{/.exec(src.slice(body));
      if (body && open) {
        const from = body + open[0].length, to = closing(src, from - 1);
        if (at >= from && at <= to) return lastCode(src, from, to);
        i = from;
        continue;
      }
    }
    i++;
  }
  return null;
}

/** The offset of a place that an error stack gives: row and column from 1. null when the source has no such place. */
export function offsetOf(src: string, row: number, column: number): number | null {
  let start = 0;
  for (let r = 1; r < row; r++) {
    start = src.indexOf("\n", start) + 1;
    if (!start) return null;
  }
  const at = start + column - 1, end = src.indexOf("\n", start);
  return row >= 1 && column >= 1 && at <= (end < 0 ? src.length : end) ? at : null;
}

export const rowOf = (src: string, at: number): number => src.slice(0, at).split("\n").length;
