import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createFrameSeeker, render, renderFrameAt } from "./src/node.ts";
import { renderParallel } from "./src/node-parallel.ts";
writeFileSync("scene183.ts", `import { Dot, Square, Scene, Line, ValueTracker } from "./src/index.ts";
export class Solver extends Scene { async construct() {
  const a = new Square({ sideLength: 1 }), label = new Dot({ radius: 0.2 }), rope = new Line([0,0,0],[1,0,0]); let v = 0;
  // A solver that goes on from its last answer, and a placement that is a function of the scene alone.
  label.addUpdater((m: any, dt: number) => { const y = m.getCenter()[1], goal = a.getCenter()[1] + 1.5; v += (30 * (goal - y) - 3 * v) * dt; m.shift([0, v * dt, 0]); });
  rope.addUpdater((m: any) => m.putStartAndEndOn(a.getCenter(), label.getCenter()));
  this.add(a, label, rope);
  for (let i = 0; i < 6; i++) { await this.play((a as any).animate({ runTime: 0.37 }).shift([0.4, i % 2 ? -1 : 1, 0])); await this.wait(0.21); }
} }`);
const md = (b: any): string => createHash("md5").update(b).digest("hex").slice(0, 8);
test("x", { timeout: 200000 }, async () => {
  const { Solver } = await import(pathToFileURL(join(process.cwd(), "scene183.ts")).href);
  for (const fps of [15, 24, 30]) {
    const o = { fps, pixelWidth: 320, pixelHeight: 180, verbose: false } as any;
    await render(Solver, { ...o, output: `o${fps}/f.png`, format: "png" });
    const d = `o${fps}/f_frames`, played = readdirSync(d).sort().map((f) => md(readFileSync(join(d, f))));
    const s = await createFrameSeeker(Solver, o), n = s.recording.frameCount, t = s.recording.frameTimes;
    const at = async (i: number): Promise<string> => md(await s.renderAt(t[i]));
    const fwd = [], rev: string[] = [], rep = [];
    for (let i = 0; i < n; i++) fwd.push(await at(i));
    for (let i = n - 1; i >= 0; i--) rev[i] = await at(i);
    for (let i = 0; i < n; i++) { await at((i * 7) % n); rep.push(await at(i)); }
    const fresh = []; for (const i of [0, 5, n - 1]) fresh.push(md((await renderFrameAt(Solver, t[i], o) as any).png ?? (await renderFrameAt(Solver, t[i], o) as any).buffer) === played[i]);
    const same = (l: string[]): number => l.filter((h, i) => h === played[i]).length;
    console.log("R", fps, "frames", n, played.length, "forward", same(fwd), "reverse", same(rev), "repeated", same(rep), "fresh", fresh.join());
    const v = async (name: string, f: () => Promise<any>): Promise<string> => { await f(); return execFileSync("ffmpeg", ["-v", "error", "-i", name, "-f", "framemd5", "-"]).toString().split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split(",").pop()).join(); };
    const one = await v(`v${fps}/a.mp4`, () => render(Solver, { ...o, output: `v${fps}/a.mp4`, disableCaching: true }));
    const cut = await v(`v${fps}/b.mp4`, () => render(Solver, { ...o, output: `v${fps}/b.mp4` }));
    const again = await v(`v${fps}/b.mp4`, () => render(Solver, { ...o, output: `v${fps}/b.mp4` }));
    const par = await v(`v${fps}p/c.mp4`, () => renderParallel("scene183.ts", "Solver", { ...o, outPath: `v${fps}p/c.mp4`, workers: 3 }));
    const par2 = await v(`v${fps}q/c.mp4`, () => renderParallel("scene183.ts", "Solver", { ...o, outPath: `v${fps}q/c.mp4`, workers: 2 }));
    console.log("V", fps, "frames", one.split(",").length, "segments = cached segments", cut === again, "workers 3 = one", par === cut, "workers 2 = 3", par === par2, "one file = segments", one === cut);
  }
});
