mkdir -p dbg-out
node --test test/issue-144*.test.ts test/browser-play-abort.test.ts 2>&1 | tail -80
cat > deep.ts <<'X'
import { ThreeDScene, Cube, Sphere, Text, ThreeDAxes } from "./src/index.ts";
import { render } from "./src/node.ts";
class D extends ThreeDScene { async construct(){ this.setCameraOrientation({ phi: 1.1, theta: -0.8 }); this.add(new ThreeDAxes(), new Cube({ sideLength: 2 })); await this.wait(0.1);} }
await render(D, { output: process.argv[2], format: "svg", saveLastFrame: true, pixelWidth: 640, pixelHeight: 360, fps: 10 } as any);
X
node deep.ts dbg-out/deep-new.svg
cp src/node.ts /tmp/n.ts; sed -i 's/new SVGRenderer(renderer.camera, {/new SVGRenderer(camera, {/' src/node.ts; node deep.ts dbg-out/deep-old.svg; cp /tmp/n.ts src/node.ts
cmp dbg-out/deep-old.svg dbg-out/deep-new.svg
npx playwright install --with-deps chromium >/dev/null 2>&1
ECMANIM_REQUIRE_BROWSER=1 node --test test/webgl-alpha-browser.test.ts 2>&1 | tail -60
UPDATE_API=1 node --test test/api-surface.test.ts | tail -5; cp test/api-surface.snapshot.json dbg-out/
npm test 2>&1 | grep -E "^(ℹ|✖|not ok|# )|Error" | tail -60
