mkdir -p dbg-out; npx playwright-core install --with-deps chromium >/dev/null 2>&1
ECMANIM_REQUIRE_BROWSER=1 node --test test/issue-160-look.test.ts test/issue-160-look-browser.test.ts 2>&1 | grep -E "^ *(✖|✔)|ssert|rror|^ *[+-] |\.test\.ts:|is not" | cut -c1-300 | head -90
UPDATE_API=1 node --test test/api-surface.test.ts >/dev/null 2>&1; cp test/api-surface.snapshot.json dbg-out/; git diff --stat test
cat > dbg-pic.ts <<'P'
import { createCanvas } from "@napi-rs/canvas"; import { writeFileSync } from "node:fs";
import { CanvasRenderer } from "./src/renderer/CanvasRenderer.ts";
import { Sphere, Torus, Cube, ThreeDCamera, ThreeDAxes, VGroup } from "./src/index.ts";
const mk = (f: any) => [f(new Sphere({ radius: 1.1, fillColor: "#3060c0", strokeWidth: 0, resolution: 40 })).shift([-3.6, 0, 0]), f(new Torus({ majorRadius: 1, minorRadius: 0.4, fillColor: "#c05030", strokeWidth: 0, resolution: [48, 20] })), f(new Cube({ sideLength: 1.6, fillOpacity: 1, fillColor: "#30a060" })).shift([3.6, 0, 0])];
const looks: Record<string, any> = { today: (m: any) => m, "default": (m: any) => m.setShading(), gloss: (m: any) => m.setShading(0.2, 0.9, 0.6), cut: (m: any) => m.setShading().setClipPlane([0, 1, 0.4], 0) };
const W = 800, H = 260; const c = createCanvas(W, H * 5), x = c.getContext("2d");
Object.entries({ ...looks, over: (m: any) => m }).forEach(([name, f], i) => {
  const t = createCanvas(W, H), cam = new ThreeDCamera({ pixelWidth: W, pixelHeight: H, phi: 1.1, theta: -1.3, zoom: 1.6, superSample: 2, frameWidth: 14.2, frameHeight: 14.2 * H / W } as any);
  const axes: any = new ThreeDAxes(); if (name === "over") axes.deactivateDepthTest();
  new CanvasRenderer(t.getContext("2d") as any, cam, { createCanvas: createCanvas as any }).renderScene([...mk(f), axes]);
  x.drawImage(t, 0, i * H);
});
writeFileSync("dbg-out/look.png", c.toBuffer("image/png"));
P
node dbg-pic.ts 2>&1 | tail -5
npm test > dbg-all.txt 2>&1; grep -A100000 "failing tests" dbg-all.txt | grep -E "^test at|^✖|rror" | head -60; grep -E "^. (tests|pass|fail)" dbg-all.txt
