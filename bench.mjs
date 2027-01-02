import { Scene, VGroup, Square, FadeIn, AnimationGroup, FadeOut, Create, LaggedStart, ReplacementTransform } from "./src/index.ts";
const sq = () => new Square({ sideLength: 0.1 });
const many = (n) => Array.from({ length: n }, sq);
const scene = () => { const s = new Scene({ fps: 2 }); s.frameHandler = () => {}; return s; };
const cases = {
  "add() one by one": (n) => { const s = scene(), m = many(n); return () => { for (const x of m) s.add(x); }; },
  "add(...all)": (n) => { const s = scene(), m = many(n); return () => s.add(...m); },
  "add(...parts) of a group": (n) => { const s = scene(), m = many(n); s.add(new VGroup(...m)); return () => s.add(...m); },
  "add(...parts) of a shape": (n) => { const s = scene(), m = many(n), b = sq(); b.add(...m); s.add(b); return () => s.add(...m); },
  "remove(...parts) of a shape": (n) => { const s = scene(), m = many(n), b = sq(); b.add(...m); s.add(b); return () => s.remove(...m); },
  "add() of parts that are out": (n) => { const s = scene(), m = many(n), b = sq(); b.add(...m); s.add(b); s.remove(...m); return () => s.add(...m); },
  "FadeIn(...parts) of a group": (n) => { const s = scene(), m = many(n); s.add(new VGroup(...m)); return () => s.play(new FadeIn(...m)); },
  "FadeIn(...new ones)": (n) => { const s = scene(), m = many(n); return () => s.play(new FadeIn(...m)); },
  "a FadeIn for each part of a group": (n) => { const s = scene(), m = many(n); s.add(new VGroup(...m)); return () => s.play(...m.map((x) => new FadeIn(x))); },
  "a FadeIn for each new one": (n) => { const s = scene(), m = many(n); return () => s.play(...m.map((x) => new FadeIn(x))); },
  "a FadeIn for each part that is out": (n) => { const s = scene(), m = many(n), b = sq(); b.add(...m); s.add(b); s.remove(...m); return () => s.play(...m.map((x) => new FadeIn(x))); },
  "AnimationGroup of a FadeIn for each": (n) => { const s = scene(), m = many(n); return () => s.play(new AnimationGroup(...m.map((x) => new FadeIn(x)))); },
  "LaggedStart of a FadeIn for each part": (n) => { const s = scene(), m = many(n); s.add(new VGroup(...m)); return () => s.play(new LaggedStart(...m.map((x) => new FadeIn(x)))); },
  "a Create for each new one": (n) => { const s = scene(), m = many(n); return () => s.play(...m.map((x) => new Create(x))); },
  "a ReplacementTransform for each": (n) => { const s = scene(), m = many(n), t = many(n); s.add(...m); return () => s.play(...m.map((x, i) => new ReplacementTransform(x, t[i]))); },
  ".animate for each new one": (n) => { const s = scene(), m = many(n); return () => s.play(...m.map((x) => x.animate.shift([1, 0, 0]))); },
  "a FadeOut for each part of a group": (n) => { const s = scene(), m = many(n); s.add(new VGroup(...m)); return () => s.play(...m.map((x) => new FadeOut(x))); },
  "a FadeOut for each part of a shape": (n) => { const s = scene(), m = many(n), b = sq(); b.add(...m); s.add(b); return () => s.play(...m.map((x) => new FadeOut(x))); },
};
for (const [name, make] of Object.entries(cases)) {
  const ms = [];
  for (const n of [500, 1000, 2000, 4000]) {
    let best = Infinity;
    for (let i = 0; i < 3; i++) { if (n < 2000) await make(n)(); }
    for (let i = 0; i < 3; i++) { const f = make(n), t = performance.now(); await f(); best = Math.min(best, performance.now() - t); }
    ms.push(best.toFixed(0).padStart(6));
  }
  console.log("B", name.padEnd(38), ms.join(" "));
}
