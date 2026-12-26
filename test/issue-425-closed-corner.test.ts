// #425: the corner where a closed outline begins is drawn like its other corners.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const canvas: any = await import("@napi-rs/canvas").catch(() => null);
const SIZE = 80;
const camera = () => new E.Camera({ pixelWidth: SIZE, pixelHeight: SIZE, frameWidth: 8, frameHeight: 8 } as any);
const svg = (m: any) => new E.SVGRenderer(camera() as any).renderToString([m]);
const path = (m: any) => /<path[^>]* d="([^"]*)"/.exec(svg(m))![1];

/** The opacity at the outer corners of a square from -2 to 2 whose stroke is 1 unit wide. */
function corners(m: any): number[] {
  const c = canvas.createCanvas(SIZE, SIZE), ctx = c.getContext("2d"), cam: any = camera();
  new E.CanvasRenderer(ctx, cam).drawVMobject(m);
  return [[-2.35, 2.35], [2.35, 2.35], [2.35, -2.35], [-2.35, -2.35]].map((p) => {
    const [x, y] = cam.toPixel([...p, 0]);
    return ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3];
  });
}
const wide = (config: any = {}) => new E.Square({ sideLength: 4, strokeWidth: 135, fillOpacity: 0, ...config });

test("all four corners are alike", { skip: !canvas && "needs @napi-rs/canvas" }, () => {
  for (const config of [{ lineCap: "butt", lineJoin: "miter" }, { lineCap: "round", lineJoin: "miter" }, { lineCap: "square", lineJoin: "miter" }]) {
    assert.deepEqual(corners(wide(config)), [255, 255, 255, 255], JSON.stringify(config));
  }
  const file = '<svg viewBox="0 0 80 80" width="80" height="80"><rect x="20" y="20" width="40" height="40" fill="none" stroke="#fff" stroke-width="10"/></svg>';
  const rect: any = new E.SVGMobject(file, { fidelity: "svg", height: 8 });
  rect.submobjects[0].strokeWidth = 135;
  assert.deepEqual(corners(rect.submobjects[0]), [255, 255, 255, 255]);
});

test("the SVG path is closed only when that is seen", () => {
  assert.doesNotMatch(path(wide()), /Z/, "round caps and joins: as before");
  assert.match(path(wide({ lineCap: "butt" })), /Z$/);
  assert.match(path(wide({ lineJoin: "miter" })), /Z$/);
  const partly: any = wide({ lineCap: "butt" });
  partly.strokeEnd = 0.75;
  assert.doesNotMatch(path(partly), /Z/, "half drawn");
  assert.doesNotMatch(path(new E.Line([0, 0, 0], [1, 0, 0], { lineCap: "butt" } as any)), /Z/);
  assert.doesNotMatch(path(new E.VMobject({ lineCap: "butt" } as any).setPointsAsCorners([[0, 0, 0], [1, 0, 0], [1, 1, 0]])), /Z/, "an open line");
});
