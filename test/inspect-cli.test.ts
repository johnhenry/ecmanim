import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTimes, inspectExitCode, formatInspectReport } from "../src/measure/index.ts";
import { toPlanIR } from "../src/authoring.ts";
import { Problems } from "./fixtures/inspect/problems.ts";

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, "..", "bin", "ecmanim.ts");
const fx = (n: string) => join(here, "fixtures", "inspect", n);
const run = (...args: string[]) => spawnSync("node", [CLI, "inspect", ...args], { encoding: "utf8", cwd: join(here, "..") });

test("parseTimes accepts numbers and `end`, and rejects junk with a reason", () => {
  assert.deepEqual(parseTimes("1.5,8,end"), { ok: true, value: { mode: "times", times: [1.5, 8], end: true } });
  assert.deepEqual(parseTimes("end"), { ok: true, value: { mode: "times", times: [], end: true } });
  const bad = parseTimes("1,abc");
  assert.equal(bad.ok, false);
  assert.match((bad as any).reason, /abc/);
  assert.equal(parseTimes(" ").ok, false);
  assert.equal(parseTimes("-1").ok, false);
});

test("CLI: a clean scene exits 0 and says so", () => {
  const r = run(fx("clean.ts"), "Clean");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no problems/);
});

test("CLI: problems exit 1, name objects by their own names and file:line", () => {
  const r = run(fx("problems.ts"), "Problems");
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /ERROR crossing: strike crosses label/);
  assert.match(r.stdout, /ERROR covered: label is \d+% covered by/);
  assert.match(r.stdout, /problems\.ts:\d+/, "file:line of the authoring site");
  // the line is the play()/wait() that first showed the object
  const m = /strike \[Line#\d+\] at [^\n;]*problems\.ts:(\d+)/.exec(r.stdout);
  assert.ok(m, r.stdout);
  assert.equal(Number(m![1]), 10, "the `await this.play(new Create(strike))` line");
});

test("CLI: --json is the versioned report; -t picks times; `end` adds the last frame", () => {
  const r = run(fx("problems.ts"), "Problems", "--json", "-t", "0.2,end");
  assert.equal(r.status, 1, r.stderr);
  const rep = JSON.parse(r.stdout);
  assert.equal(rep.version, 1);
  assert.equal(rep.sampling.mode, "times");
  assert.equal(rep.samples.length, 2);
  assert.ok(rep.problems.every((p: any) => p.key && p.objects.every((o: any) => o.id)));
  assert.ok(rep.segments.length >= 3, "play/wait segments with sources");
  assert.ok(rep.segments.every((s: any) => typeof s.source === "string" && /problems\.ts:\d+/.test(s.source)));
});

test("CLI: --fail-on warning, usage errors and missing files exit 2 or follow the level", () => {
  assert.equal(run("nope.ts").status, 2);
  assert.equal(run(fx("clean.ts"), "Clean", "-t", "x").status, 2);
  assert.equal(run(fx("clean.ts"), "Clean", "--fail-on", "nope").status, 2);
  assert.equal(run(fx("clean.ts"), "Clean", "--fps", "abc").status, 2);
});

test("inspectExitCode honours the failure level", () => {
  const rep: any = { problems: [{ severity: "warning" }, { severity: "note" }] };
  assert.equal(inspectExitCode(rep), 0);
  assert.equal(inspectExitCode(rep, "warning"), 1);
  assert.equal(inspectExitCode({ problems: [] } as any, "note"), 0);
});

test("formatInspectReport folds repeats into first/last/worst", async () => {
  const { inspectMotion } = await import("../src/measure/index.ts");
  const rep = await inspectMotion(Problems, { sampling: { mode: "exact" } });
  const text = formatInspectReport(rep);
  const crossings = text.split("\n").filter((l) => l.startsWith("ERROR crossing"));
  assert.equal(crossings.length, 1, "one block per problem, not one per frame");
  assert.match(text, /seen in \d+ samples/);
  assert.match(text, /every frame/);
});

test("toPlanIR: sources off leaves segments byte-identical; on adds file:line and animations", async () => {
  const off = await toPlanIR(Problems, { fps: 15 });
  const on = await toPlanIR(Problems, { fps: 15, sources: true });
  assert.ok(off.segments.every((s) => !("source" in s) && !("animations" in s)));
  assert.deepEqual(on.segments.map(({ source, animations, ...rest }) => rest), off.segments);
  assert.match(on.segments[1].source ?? "", /problems\.ts:10$/);
  assert.match(on.segments[1].animations![0], /^Create\(Line#\d+\)$/);
  assert.deepEqual(on.segments[on.segments.length - 1].animations, [], "a wait has no animations");
});

// --- review fixes: the default run must not pass a scene it never looked at ------------------------

test("CLI: a scene with only add() is inspected (the final state is always a sample)", () => {
  const r = run(fx("add-only.ts"), "AddOnly", "--json");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const rep = JSON.parse(r.stdout);
  assert.ok(rep.samples.length >= 1);
  assert.ok(rep.problems.some((p: any) => p.check === "crossing"));
});

test("CLI: add(cover) after the final play() is reported", () => {
  const r = run(fx("add-after-play.ts"), "AddAfterPlay", "--json");
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const rep = JSON.parse(r.stdout);
  assert.ok(rep.problems.some((p: any) => p.check === "covered"), "the cover added after the last play");
  assert.ok(rep.samples.some((s: any) => s.final), "the sample is marked as the final state");
});

test("CLI: -t beyond the scene's duration exits 2 with a message", () => {
  const r = run(fx("clean.ts"), "Clean", "-t", "100");
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /beyond the end of the scene/);
});

test("CLI: an empty range exits 2", () => {
  assert.equal(run(fx("clean.ts"), "Clean", "-t", "0.1", "--to", "0.05").status, 2);
  const r = run(fx("clean.ts"), "Clean", "--from", "5", "--to", "1");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /empty range/);
  // a range entirely after the scene ends has no frames either
  assert.equal(run(fx("clean.ts"), "Clean", "--from", "500", "--to", "600").status, 2);
});

test("CLI: unknown scene name, --fps 0 and -t with --every-frame exit 2", () => {
  const u = run(fx("clean.ts"), "Nope");
  assert.equal(u.status, 2);
  assert.match(u.stderr, /No scene named Nope/);
  assert.equal(run(fx("clean.ts"), "Clean", "--fps", "0").status, 2);
  const m = run(fx("clean.ts"), "Clean", "-t", "0.1", "--every-frame");
  assert.equal(m.status, 2);
  assert.match(m.stderr, /cannot be combined/);
});

test("segments mode: the frame index and the time of a sample agree", async () => {
  const { inspectMotion } = await import("../src/measure/index.ts");
  const rep = await inspectMotion(Problems, { fps: 30, sampling: { mode: "segments" } });
  for (const s of rep.samples) if (!s.final) assert.ok(Math.abs(s.time - (s.frame + 1) / 30) < 1e-6, `frame ${s.frame} at ${s.time}s (the exact-mode convention is (frame + 1) / fps)`);
});
