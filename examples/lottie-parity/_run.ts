// Shared harness for the Lottie parity demos: each demo loads a corpus
// animation (data/*.json — lottie-web MIT demos — or an authored fixture
// from fixtures/), plays it deterministically, and renders to video.
//
//   ECMANIM_DEMO_QUALITY=low|medium|high   (default medium)

import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { render } from "../../src/node.ts";
import type { RenderOptions } from "../../src/node.ts";

export const DEMO_QUALITY = process.env.ECMANIM_DEMO_QUALITY ?? "medium";

export function loadAnimationJson(name: string): any {
  const dir = name.endsWith(".fixture.json") || name.startsWith("fixtures/") ? "." : "data";
  const path = new URL(`./${dir}/${name.replace(/^fixtures\//, "fixtures/")}`, import.meta.url).pathname;
  return JSON.parse(readFileSync(path, "utf8"));
}

export function demoOut(metaUrl: string, suffix = ""): string {
  const name = basename(fileURLToPath(metaUrl)).replace(/\.ts$/, "");
  return new URL(`./out/${name}${suffix}.mp4`, import.meta.url).pathname;
}

export async function demoRender(S: any, ...rest: any[]) { const { recordScene } = await import('../../src/scene/seek.ts'); const t = performance.now(); let sc: any; const r: any = await recordScene(S, { fps: 30, keep: [], onScene: (x: any) => { sc = x; } }); const d = performance.now() - t; const u = performance.now(); await demoRender0(S, ...(rest as [any])); console.log('T', String(rest[0]).split('/').slice(-2).join('/'), 'steps', sc?.playCount, 'seconds', (r.frameCount / 30).toFixed(1), 'run ms', Math.round(d), 'render ms', Math.round(performance.now() - u)); }
async function demoRender0(
  sceneOrConstruct: any,
  metaUrl: string,
  options: RenderOptions = {},
): Promise<void> {
  const output = options.output ?? demoOut(metaUrl);
  const t0 = Date.now();
  await render(sceneOrConstruct, {
    quality: DEMO_QUALITY,
    verbose: false,
    background: "#ffffff",
    // Route through the single-stream render path: the default caching path in
    // src/node.ts accumulates every frame's PNG buffer in memory (segMap) before
    // encoding, which OOM-kills Lottie renders (native off-heap @napi-rs/canvas
    // buffers, unbounded by --max-old-space-size). disableCaching pipes each
    // frame straight to ffmpeg with no accumulation. See HANDOFF.md §5.
    disableCaching: true,
    ...options,
    output,
  });
  console.log(`✓ ${basename(output)} (${((Date.now() - t0) / 1000).toFixed(1)}s @ ${(options as any).quality ?? DEMO_QUALITY})`);
}

