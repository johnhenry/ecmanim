// Human-readable output and exit codes for `ecmanim inspect` (#172).
// Pure: works on a MotionReport (or anything shaped like one), never on a scene.

import type { InspectSeverity } from "./inspect.ts";
import type { MotionReport } from "./motion.ts";

/** Sample selection for the CLI: `-t 1.5,8,end` (times, `end` for the final frame), `segments` or `every-frame`. */
export type SampleSpec =
  | { mode: "segments" }
  | { mode: "exact" }
  | { mode: "times"; times: number[]; end: boolean };

/** Parse a `-t` list such as `1.5,8,end`. Returns an error string for anything that is not a number or `end`. */
export function parseTimes(spec: string): { ok: true; value: SampleSpec } | { ok: false; reason: string } {
  const parts = spec.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return { ok: false, reason: "empty time list" };
  const times: number[] = [];
  let end = false;
  for (const p of parts) {
    if (p === "end") { end = true; continue; }
    const n = Number(p);
    if (!Number.isFinite(n) || n < 0) return { ok: false, reason: `not a time in seconds: ${JSON.stringify(p)}` };
    times.push(n);
  }
  return { ok: true, value: { mode: "times", times, end } };
}

const RANK: Record<InspectSeverity, number> = { note: 0, warning: 1, error: 2 };

/**
 * Exit status for a report: 0 clean (or only problems below `failOn`), 1 when
 * a problem at or above `failOn` (default `error`) remains. 2 is reserved for
 * "could not run" and is chosen by the CLI, never by a report.
 */
export function inspectExitCode(report: Pick<MotionReport, "problems">, failOn: InspectSeverity = "error"): 0 | 1 {
  return report.problems.some((p) => RANK[p.severity] >= RANK[failOn]) ? 1 : 0;
}

const fmtT = (t: number) => `${(+t.toFixed(3)).toString()}s`;

/** Plain-text report: one block per problem, repeated findings folded into first/last/worst. */
export function formatInspectReport(report: MotionReport, opts: { title?: string } = {}): string {
  const out: string[] = [];
  const c = report.counts;
  const head = `${opts.title ? opts.title + ": " : ""}${report.problems.length === 0 ? "no problems" : `${report.problems.length} problem${report.problems.length === 1 ? "" : "s"} (${c.error} error, ${c.warning} warning, ${c.note} note)`}; ${report.samples.length} sample${report.samples.length === 1 ? "" : "s"} (${describeSampling(report)})`;
  out.push(head);
  for (const p of report.problems) {
    const tag = p.severity === "error" ? "ERROR" : p.severity === "warning" ? "WARN " : "NOTE ";
    out.push("");
    out.push(`${tag} ${p.check}: ${p.message}`);
    const where = p.objects.map((o) => o.source ? `${o.name} [${o.id}] at ${o.source}` : `${o.name} [${o.id}]`).join("; ");
    out.push(`      objects: ${where}`);
    const span = p.first.time === p.last.time ? `t=${fmtT(p.first.time)} (frame ${p.first.frame})` : `t=${fmtT(p.first.time)} to ${fmtT(p.last.time)}`;
    const rep = p.samples > 1 ? `, seen in ${p.samples} samples${p.occurrences > 1 ? ` over ${p.occurrences} separate runs` : ""}` : "";
    out.push(`      ${span}${rep}${p.transient ? " (transient: clean at both ends)" : ""}`);
    if (p.samples > 1 && p.worst.time !== p.first.time) out.push(`      worst at t=${fmtT(p.worst.time)} (frame ${p.worst.frame})`);
  }
  if (report.suppressed.length) {
    out.push("");
    out.push(`suppressed (${report.suppressed.length}):`);
    for (const s of report.suppressed) out.push(`  ${s.check} ${s.objects.join(" + ")}: ${s.reason}`);
  }
  if (report.skippedItems.length) {
    out.push("");
    out.push(`not checked (${report.skippedItems.length}):`);
    for (const s of report.skippedItems) out.push(`  ${s.name} [${s.id}] ${s.check}: ${s.reason}${s.detail ? ` (${s.detail})` : ""}`);
  }
  for (const n of report.notes) { out.push(""); out.push(`note: ${n}`); }
  out.push("");
  out.push(report.proof.note);
  return out.join("\n");
}

function describeSampling(r: MotionReport): string {
  const s = r.sampling;
  switch (s.mode) {
    case "exact": return "every frame";
    case "segments": return "end of each play/wait/moveCamera";
    case "stride": return `every ${s.stride} frames`;
    case "interval": return `about every ${s.seconds}s`;
    case "times": return `at ${s.times.join(", ")}${s.end ? (s.times.length ? ", end" : "end") : ""}`;
  }
}
