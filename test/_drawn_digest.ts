// A short fingerprint of what a mobject (or an animation of one) draws: every
// family member's points and style, rounded to 1e-6 so it does not depend on
// the last bits of the platform's sin/cos. Used to pin output that must not change.
import { createHash } from "node:crypto";

const num = (n: any): string => (typeof n === "number" ? (Math.abs(n) < 5e-7 ? "0" : n.toFixed(6)) : "-");
const color = (c: any): string => (c?.toHex ? c.toHex().toLowerCase() : "-");

export function drawn(mob: any): string {
  return mob.getFamily().map((m: any) => [
    m.points.map((p: number[]) => p.map(num).join(",")).join(" "),
    color(m.strokeColor), color(m.fillColor),
    num(m.strokeWidth), num(m.strokeOpacity), num(m.fillOpacity), num(m.strokeStart), num(m.strokeEnd),
  ].join("|")).join("\n");
}

const hash = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

export const digest = (mob: any): string => hash(drawn(mob));

/** The run time, the easing (sampled) and what is drawn at nine points of the animation. */
export function animationDigest(anim: any): string {
  anim.begin();
  const parts = [num(anim.runTime), [0.1, 0.3, 0.7].map((t) => num(anim.rateFunc(t))).join(",")];
  for (let i = 0; i <= 8; i++) {
    anim.interpolate(i / 8);
    parts.push(drawn(anim.mobject));
  }
  return hash(parts.join("\n--\n"));
}
