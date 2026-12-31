// Compatibility contract: with none of the newer options (turbulence,
// blendMode, material) set, ParticleSystem output is the same as the
// pre-presets behaviour. Fixture captured from unmodified particles.ts on x64.
// Another processor may round the last digit differently (one value of
// burst-seed99 on arm64, by 4e-16): there a number may be off by 1e-12, on x64
// by nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BASELINE_CASES, BASELINE_TIMES } from "./_particles_baseline_cases.ts";

const baseline = JSON.parse(readFileSync(new URL("./fixtures/particles-baseline.json", import.meta.url), "utf8"));

const TOLERANCE = process.arch === "x64" ? 0 : 1e-12;
/** Deep equality, with `TOLERANCE` for numbers. */
function assertSame(got: any, want: any, path: string): void {
  if (typeof got === "number" && typeof want === "number") {
    assert.ok(Math.abs(got - want) <= TOLERANCE, `${path}: got ${got}, want ${want}`);
  } else if (got && want && typeof got === "object" && typeof want === "object") {
    assert.deepEqual(Object.keys(got), Object.keys(want), path);
    for (const k of Object.keys(want)) assertSame(got[k], want[k], `${path}.${k}`);
  } else assert.equal(got, want, path);
}

for (const c of BASELINE_CASES) {
  test(`particles defaults unchanged: ${c.name}`, () => {
    const ps = c.make();
    const got = BASELINE_TIMES.map((t) => ps.sampleParticles(t).map((p) => ({ x: p.x, y: p.y, size: p.size, opacity: p.opacity, color: p.color.toHex(), life: p.life })));
    assertSame(got, baseline[c.name], c.name);
    assertSame(ps.points, baseline[c.name + ":box"], `${c.name}:box`);
  });
}
