// The html, xml and css tokenizers of Code. The other languages are a list of
// words and marks (LANGUAGES in code.ts); these depend on where in the file
// they are: in a tag or in text, in a selector or in a value.

/** What the pieces of a line are; `default` is anything without a color of its own. */
export type MarkupKind = "keyword" | "string" | "comment" | "number" | "default";
export interface MarkupToken { text: string; kind: MarkupKind }

/** Reads one line after another, keeping what the last one left open. */
export type LineReader = (line: string) => MarkupToken[];

class Scanner {
  readonly line: string;
  readonly tokens: MarkupToken[] = [];
  at = 0;

  constructor(line: string) {
    this.line = line;
  }

  get done(): boolean {
    return this.at >= this.line.length;
  }

  /** What `re` (sticky) matches here, without taking it. */
  peek(re: RegExp): string | null {
    re.lastIndex = this.at;
    return re.exec(this.line)?.[0] || null;
  }

  take(text: string, kind: MarkupKind): void {
    if (text) this.tokens.push({ text, kind });
    this.at += text.length;
  }

  /** Take what `re` matches here, if it does. */
  match(re: RegExp, kind: MarkupKind): boolean {
    const text = this.peek(re);
    if (text) this.take(text, kind);
    return text !== null;
  }

  /** Take everything up to and including `end`, or the rest of the line. Whether `end` was there. */
  through(end: string, kind: MarkupKind, from = 0): boolean {
    const found = this.line.indexOf(end, this.at + from);
    this.take(this.line.slice(this.at, found < 0 ? undefined : found + end.length), kind);
    return found >= 0;
  }

  /** Spaces one by one: a token that starts with spaces is placed by its first glyph, which would lose them. */
  spaces(): boolean {
    const from = this.at;
    while (/\s/.test(this.line[this.at] ?? "")) this.take(this.line[this.at], "default");
    return this.at > from;
  }
}

class CssReader {
  private comment = false;
  private quote = "";
  private value = false; // after the colon of a declaration
  private depth = 0;
  private end = -1; // the next `{`, `}` or `;` of this line, once looked for

  read(line: string): MarkupToken[] {
    const s = new Scanner(line);
    this.end = -1;
    while (!s.done) {
      if (this.comment) { this.comment = !s.through("*/", "comment"); continue; }
      if (this.quote) { this.string(s); continue; }
      if (s.spaces()) continue;
      if (s.peek(/\/\*/y)) { this.comment = !s.through("*/", "comment", 2); continue; }
      const mark = s.line[s.at];
      if (mark === '"' || mark === "'") { this.quote = mark; this.string(s, 1); continue; }
      if (mark === "{") { this.depth++; this.value = false; s.take(mark, "default"); continue; }
      if (mark === "}") { this.depth = Math.max(0, this.depth - 1); this.value = false; s.take(mark, "default"); continue; }
      if (mark === ";") { this.value = false; s.take(mark, "default"); continue; }
      if (s.match(/@[\w-]+/y, "keyword") || s.match(/!\s*important\b/iy, "keyword")) continue;
      if (s.match(/url\((?!\s*["'])[^)]*\)?/iy, "string")) continue;
      if (!this.value && this.depth > 0 && this.declares(s)) {
        s.match(/[\w-]+/y, "keyword");
        s.spaces();
        s.take(":", "default");
        this.value = true;
        continue;
      }
      if (this.value && s.match(/#[0-9a-fA-F]{3,8}\b/y, "number")) continue;
      if (s.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?(?![\w-])/iy, "number")) continue;
      if (s.match(/[.#]?-*[A-Za-z_][\w-]*/y, "default")) continue;
      // Digits or dashes that are neither, whole: tried again from each of its
      // characters, a long run would take time that grows with its square.
      if (s.match(/[\w-]+/y, "default")) continue;
      s.take(mark, "default");
    }
    return s.tokens;
  }

  // `color:` starts a declaration; `a:hover {`, a rule nested in another, does not.
  private declares(s: Scanner): boolean {
    const name = s.peek(/[\w-]+\s*:/y);
    if (!name) return false;
    if (name.startsWith("--")) return true;
    if (this.end < s.at) {
      const next = s.line.slice(s.at).search(/[{};]/);
      this.end = next < 0 ? s.line.length : s.at + next;
    }
    return s.line[this.end] !== "{";
  }

  private string(s: Scanner, from = 0): void {
    let end = s.at + from;
    while (end < s.line.length && s.line[end] !== this.quote) end += s.line[end] === "\\" ? 2 : 1;
    const closed = end < s.line.length;
    // Only a backslash at its end carries a string over to the next line.
    const goesOn = !closed && s.line.endsWith("\\");
    s.take(s.line.slice(s.at, closed ? end + 1 : undefined), "string");
    if (!goesOn) this.quote = "";
  }
}

export function cssReader(): LineReader {
  const css = new CssReader();
  return (line) => css.read(line);
}

/**
 * HTML, or XML when `script` is not given. `script` splits a line of what is
 * inside `<script>`; `<style>` is read as CSS.
 */
export function markupReader(script?: LineReader): LineReader {
  // Where the last line ended: in text, in a tag, before an attribute's value
  // (after its `=`), in the value (its quote), in a comment or CDATA (its end), or in a <script> or <style>.
  let tag = "", beforeValue = false, quote = "", block: { end: string; kind: MarkupKind } | null = null;
  let raw: { name: string; read: LineReader } | null = null;

  return (line) => {
    const s = new Scanner(line);
    while (!s.done) {
      if (block) { if (s.through(block.end, block.kind)) block = null; continue; }
      if (quote) { if (s.through(quote, "string")) quote = ""; continue; }
      if (raw && !tag) {
        const close = raw.name === "script" ? /<\/script/gi : /<\/style/gi;
        close.lastIndex = s.at;
        const end = close.exec(line)?.index ?? -1;
        for (const t of raw.read(line.slice(s.at, end < 0 ? undefined : end))) s.take(t.text, t.kind);
        if (end >= 0) raw = null;
        else break;
      }
      if (s.spaces()) continue;
      if (tag) {
        if (beforeValue) {
          beforeValue = false;
          const mark = s.line[s.at];
          if (mark === '"' || mark === "'") { if (!s.through(mark, "string", 1)) quote = mark; }
          else s.match(/[^\s>]+/y, "string");
          continue;
        }
        if (s.peek(/\/?>/y)) {
          const name = tag;
          tag = "";
          const closed = s.peek(/\//y);
          s.match(/\/?>/y, "default");
          if (script && !closed && name === "script") raw = { name, read: script };
          if (script && !closed && name === "style") raw = { name, read: cssReader() };
          continue;
        }
        if (s.match(/=/y, "default")) {
          beforeValue = true;
          continue;
        }
        if (s.match(/[^\s=>\/"']+/y, "default")) continue;
        s.take(s.line[s.at], "default");
        continue;
      }
      if (s.peek(/<!--/y)) { if (!s.through("-->", "comment", 4)) block = { end: "-->", kind: "comment" }; continue; }
      if (s.peek(/<!\[CDATA\[/y)) { if (!s.through("]]>", "string", 9)) block = { end: "]]>", kind: "string" }; continue; }
      const open = s.peek(/<[\/!?]?[A-Za-z][^\s>\/]*/y);
      if (open) {
        const mark = /^<[\/!?]?/.exec(open)![0];
        s.take(mark, "default");
        s.take(open.slice(mark.length), "keyword");
        // Only an opening tag can start a script.
        tag = mark === "<" ? open.slice(1).toLowerCase() : mark;
        continue;
      }
      if (s.match(/&(?:#\d+|#x[0-9a-f]+|\w+);/iy, "number")) continue;
      if (s.match(/[^\s<&]+/y, "default")) continue;
      s.take(s.line[s.at], "default");
    }
    return s.tokens;
  };
}
