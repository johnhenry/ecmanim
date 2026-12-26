// Where a line of text can be broken: at spaces, and beside a Chinese, Japanese or
// Korean character. Used by reflowText; not part of the public API.

export function graphemes(s: string): string[] {
  const Seg = (Intl as any).Segmenter;
  return Seg ? Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(s), (x: any) => x.segment) : Array.from(s);
}

export const CJK = /[\u2E80-\u9FFF\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]|[\u{20000}-\u{2FFFF}]/u;
const isCjk = (g: string) => CJK.test(g);

/** `par` cut at its break opportunities: whitespace, and either side of a CJK character. */
export function pieces(par: string): string[] {
  const out: string[] = [];
  let word = false;
  for (const g of graphemes(par)) {
    const joins = !/\s/.test(g) && !isCjk(g);
    if (word && joins) out[out.length - 1] += g;
    else out.push(g);
    word = joins;
  }
  return out;
}

/**
 * Break each paragraph into lines at most `limit` wide, by the width
 * of its {@link pieces}. A word is broken only when it is wider than `whole`, a
 * whole line. No kinsoku rules (closing punctuation can begin a line).
 */
export function breakLines(content: string, limit: number, whole: number, widthOf: (piece: string) => number): string {
  return content.split("\n").map((par) => {
    const lines: string[] = [];
    let line = "", used = 0;
    for (const piece of pieces(par).flatMap((p) => (widthOf(p) > whole ? graphemes(p) : [p]))) {
      const space = /^\s/.test(piece), width = widthOf(piece);
      // Spaces stay at the end of a line, where they are cut off, and never begin one after a break.
      if (space && !line && lines.length) continue;
      if (!space && line.trim() && used + width > limit) {
        lines.push(line.trimEnd());
        line = "";
        used = 0;
      }
      line += piece;
      used += width;
    }
    lines.push(line);
    return lines.join("\n");
  }).join("\n");
}
