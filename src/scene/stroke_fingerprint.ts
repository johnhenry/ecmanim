// Stroke style as partial-movie cache-key text.

const round = (x: any, fallback: number): number => Math.round((Number(x ?? fallback)) * 1e4) / 1e4;

/** Colour with its alpha when it has one below 1. */
export function colorText(c: any): string {
  if (!c?.toHex) return "";
  return `${c.toHex()}${(c.a ?? 1) === 1 ? "" : `@${round(c.a, 1)}`}`;
}

/**
 * How `m`'s outline is drawn: colour, width, opacity, where it starts, caps,
 * joins, the background stroke, and dashes and a miter limit where there are any. "" for the stroke a VMobject has unless
 * told otherwise, in the colour `keyedFill` (which the caller has put in the
 * key already), so that plain mobjects keep the keys they had.
 */
export function strokeFingerprint(m: any, keyedFill?: string): string {
  if (m?.strokeWidth === undefined && m?.strokeColor === undefined) return "";
  const color = colorText(m.strokeColor);
  const parts = [
    round(m.strokeWidth, 4), round(m.strokeOpacity, 1), round(m.strokeStart, 0),
    m.lineCap ?? "round", m.lineJoin ?? "round",
    m.backgroundStrokeWidth > 0
      ? `${colorText(m.backgroundStrokeColor)},${round(m.backgroundStrokeWidth, 0)},${round(m.backgroundStrokeOpacity, 1)}`
      : "",
    ...(m.strokeDash ? [`dash:${m.strokeDash.pattern.map((v: number) => v.toPrecision(6)).join("_")}@${Number(m.strokeDash.offset).toPrecision(6)}`] : []),
    ...(m.miterLimit ? [`miter:${m.miterLimit}`] : []),
  ].join(",");
  return color === keyedFill && parts === "4,1,0,round,round," ? "" : `${color},${parts}`;
}
