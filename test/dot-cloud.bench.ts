// Manual benchmark, excluded from npm test (the glob is 'test/**/*.test.ts').
//   node test/dot-cloud.bench.ts
// One DotCloud of N dots against N Dot mobjects on the Canvas renderer:
// time to build, and time to draw a 1280x720 frame (median of 9 after warmup),
// under a 2D camera and under a 3D one. Prints one JSON line per N.
import { createCanvas } from "@napi-rs/canvas";
import { DotCloud } from "../src/mobject/dot_cloud.ts";
import { Dot } from "../src/mobject/geometry.ts";
import { Camera, CanvasRenderer } from "../src/renderer/CanvasRenderer.ts";
import { ThreeDCamera } from "../src/scene/three_d.ts";

const W = 1280, H = 720;
// A fixed pseudo-random layout so both sides draw the same dots.
function layout(n: number): number[][] {
  let seed = 12345;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  return Array.from({ length: n }, () => [(rand() - 0.5) * 13, (rand() - 0.5) * 7, (rand() - 0.5) * 4]);
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const round = (ms: number) => Math.round(ms * 100) / 100;

function time(build: () => any[], camera: any): { buildMs: number; drawMs: number } {
  const t0 = performance.now();
  const mobjects = build();
  const buildMs = performance.now() - t0;
  const canvas = createCanvas(W, H);
  const renderer = new CanvasRenderer(canvas.getContext("2d") as any, camera, { createCanvas: (w: number, h: number) => createCanvas(w, h) });
  for (let i = 0; i < 2; i++) renderer.renderScene(mobjects);
  const runs: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t = performance.now();
    renderer.renderScene(mobjects);
    runs.push(performance.now() - t);
  }
  return { buildMs: round(buildMs), drawMs: round(median(runs)) };
}

for (const n of [1000, 5000, 20000]) {
  const points = layout(n);
  const flat = points.map((p) => [p[0], p[1], 0]);
  const cam2d = () => new Camera({ pixelWidth: W, pixelHeight: H });
  const cam3d = () => new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -0.6 });
  const cloud2d = time(() => [new DotCloud(flat, { radius: 0.03, color: "#58C4DD" })], cam2d());
  const dots2d = time(() => flat.map((p) => new Dot({ point: p, radius: 0.03, color: "#58C4DD" })), cam2d());
  const cloud3d = time(() => [new DotCloud(points, { radius: 0.03, color: "#58C4DD" })], cam3d());
  console.log(JSON.stringify({
    n,
    canvas2d: { dotCloud: cloud2d, dots: dots2d, drawSpeedup: round(dots2d.drawMs / cloud2d.drawMs) },
    canvas3d: { dotCloud: cloud3d },
  }));
}
