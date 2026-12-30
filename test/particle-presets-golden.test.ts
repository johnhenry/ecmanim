// Golden frames for the particle presets and ParticleSystem materials (#71).
// NEW fixtures only (test/golden/particles-*.png); existing goldens are untouched.
// Regenerate deliberately with UPDATE_SNAPSHOTS=1 after an intended visual change.
import { test } from "node:test";
import assert from "node:assert";
import { Scene } from "../src/scene/Scene.ts";
import { Aura, Explosion, Smoke, Beam } from "../src/mobject/particle_presets.ts";
import { ParticleSystem } from "../src/mobject/particles.ts";
import { join } from "node:path";
import { captureFrames, decodePNG, matchSnapshot, loadNapiCanvas, GOLDEN_DIR } from "./_snapshot_util.ts";

const canvasAvailable = await loadNapiCanvas().then((m) => !!m);

const sceneOf = (build: () => any[]) => class extends Scene {
  async construct() {
    this.add(...build());
    await this.wait(0.2);
  }
};

// `arm64: true`: a golden of its own for arm64. Skia rounds many faint layers on
// top of each other differently there, by up to 22 of 255 for this smoke, while
// the particles themselves are exactly the same. x64 keeps the first golden.
//
// `light`: how far all the light of the frame together may be from the golden's.
// This smoke is so dark that no pixel of it is off by more than the tolerance
// when it is drawn at 3/4 of its opacity (#418). The light of the frame is 3.4%
// less then.
const smoke = () => new Smoke({ style: "billow", seed: 2, autoAdvance: false, center: [0, -3, 0], width: 0.8 }).setTime(3.5);
const CASES: Array<{ name: string; scene: any; arm64?: boolean; light?: number }> = [
  { name: "particles-aura", scene: sceneOf(() => [new Aura({ style: "arcane", seed: 3, autoAdvance: false, radius: 1.3 }).setTime(1.8)]) },
  { name: "particles-explosion", scene: sceneOf(() => [new Explosion({ style: "fire", seed: 5, autoAdvance: false, size: 1.2 }).setTime(0.55)]) },
  { name: "particles-smoke", arm64: true, light: 0.02, scene: sceneOf(() => [smoke()]) },
  { name: "particles-beam", scene: sceneOf(() => [new Beam({ style: "plasma", seed: 4, autoAdvance: false, from: [-4, -1, 0], to: [4, 1, 0], width: 0.4 }).setTime(1.2)]) },
  {
    name: "particles-materials",
    scene: sceneOf(() => (["circle", "square", "soft", "star"] as const).map((m, i) =>
      new ParticleSystem({
        material: m, emitterPoint: [-3.3 + i * 2.2, 0, 0], emitterRadius: 0.5, rate: 40, lifetime: 100,
        speed: 0, size: 0.5, particleOpacity: [0.8, 0.8], colorRamp: ["#58C4DD", "#FFFF00"], seed: i + 1,
        maxParticles: 12, autoAdvance: false,
      }).setTime(1))),
  },
];

const goldenOf = (c: { name: string; arm64?: boolean }) => `${c.name}.static${c.arm64 && process.arch === "arm64" ? ".arm64" : ""}`;
const lightOf = ({ data }: { data: Uint8ClampedArray }) => {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
  return sum;
};
/** The light of a frame as a part of that of its golden: 1 when they are the same. */
const lightOfGolden = async (name: string, cap: { data: Uint8ClampedArray }) => lightOf(cap) / lightOf(await decodePNG(join(GOLDEN_DIR, `${name}.png`)));

for (const c of CASES) {
  test(`snapshot: ${c.name}`, { skip: !canvasAvailable && "@napi-rs/canvas not available" }, async () => {
    const caps = await captureFrames(c.scene, [1]);
    const cap = caps.get(1)!;
    let lit = 0;
    for (let i = 0; i < cap.data.length; i += 4) if (cap.data[i] + cap.data[i + 1] + cap.data[i + 2] > 30) lit++;
    assert.ok(lit > 200, `${c.name}: frame is not blank (lit=${lit})`);
    const failure = await matchSnapshot(goldenOf(c), cap);
    assert.equal(failure, null, failure ?? undefined);
    if (c.light) {
      const light = await lightOfGolden(goldenOf(c), cap);
      assert.ok(Math.abs(light - 1) < c.light, `${c.name}: ${light.toFixed(4)} of the light of the golden`);
    }
  });
}

test("the smoke golden notices smoke at 3/4 of its opacity (#418)", { skip: !canvasAvailable && "@napi-rs/canvas not available" }, async () => {
  const c = CASES.find((x) => x.name === "particles-smoke")!;
  const thinner = sceneOf(() => {
    const m: any = smoke();
    for (const part of m.getFamily()) if (part._opacity) part._opacity = part._opacity.map((o: number) => o * 0.75);
    return [m.setTime(3.5)];
  });
  const light = await lightOfGolden(goldenOf(c), (await captureFrames(thinner, [1])).get(1)!);
  assert.ok(Math.abs(light - 1) > c.light!, `${light.toFixed(4)} of the light of the golden is let through`);
});
