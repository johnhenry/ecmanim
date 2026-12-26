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
  // What a file says counts: only Z closes a path.
  const shape = (d: string, style: string): any => (new E.SVGMobject(`<svg viewBox="0 0 50 50" width="50" height="50"><path d="${d}" fill="none" stroke="#fff" stroke-width="8" ${style}/></svg>`, { fidelity: "svg" }) as any).submobjects[0];
  const butt = 'stroke-linecap="butt"', miter = 'stroke-linecap="round" stroke-linejoin="miter"', square = 'stroke-linecap="square"';
  for (const [d, style] of [["M10 10H40V40H10V10", butt], ["M10 10H40V40H10V10", miter], ["M10 25H40H10", square]]) {
    assert.doesNotMatch(path(shape(d, style)), /Z/, `${d} ${style}`);
    assert.match(path(shape(d + "Z", style)), /Z$/, `${d}Z ${style}`);
  }
  assert.match(path(shape("M25 40C-10 5 60 5 25 40Z", butt)), /Z$/, "one curve");
  assert.equal(path(shape("M10 10H40V40ZM10 10H40V40H10V10", butt)).match(/Z/g)!.length, 1, "each subpath for itself");
  const copy = shape("M10 10H40V40H10V10", butt).copy();
  assert.doesNotMatch(path(copy), /Z/);
  assert.match(path(copy.become(wide({ lineCap: "butt" }))), /Z$/, "become() takes over a shape that does not say");
  assert.doesNotMatch(path(new E.VMobject({ lineCap: "butt" } as any).setPointsAsCorners([[0, 0, 0], [1, 0, 0], [1, 1, 0]])), /Z/, "an open line");
});

const file = (d: string): any => (new E.SVGMobject(`<svg viewBox="0 0 50 50" width="50" height="50"><path d="${d}" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="butt"/></svg>`, { fidelity: "svg" }) as any).submobjects[0];

test("Transform takes over whether the outline is closed", () => {
  const open = "M10 10H40V40H10V10";
  for (const [from, to] of [[open, `${open}Z`], [`${open}Z`, open]]) {
    const mob = file(from), anim: any = new E.Transform(mob, file(to), { rateFunc: E.linear } as any);
    const drawn = (): boolean => /Z/.test(path(mob));
    anim.begin();
    anim.interpolate(0.5);
    assert.equal(drawn(), from.endsWith("Z"), `${from} to ${to}, on the way`);
    anim.interpolate(1);
    anim.finish();
    assert.equal(drawn(), to.endsWith("Z"), `${from} to ${to}, at the end`);
  }
  // A shape made in code does not say; it is closed where it comes back.
  const mob = file(open), anim: any = new E.Transform(mob, wide({ lineCap: "butt" }));
  anim.begin();
  anim.interpolate(1);
  anim.finish();
  assert.match(path(mob), /Z$/);
});

test("new points on an open path from a file count as they are", () => {
  const square = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-1, -1, 0]];
  assert.match(path(file("M10 10H40V40H10V10").setPointsAsCorners(square)), /Z$/);
  assert.match(path(file("M10 10H40V40H10V10").setPointsSmoothly(square)), /Z$/);
});

test("a path goes on after Z where the closed part began", () => {
  const ends = (d: string) => E.parsePathToSubpaths(d).map((sp) => [sp.length, sp[0].slice(0, 2), sp.at(-1)!.slice(0, 2)]);
  const box = [13, [10, 10], [10, 10]];
  assert.deepEqual(ends("M10 10H22V22H10Z l5 5"), [box, [4, [10, 10], [15, 15]]]);
  assert.deepEqual(ends("M10 10H22V22H10Z C12 12 14 12 16 10"), [box, [4, [10, 10], [16, 10]]]);
  assert.deepEqual(ends("M10 10H22V22H10Z H30V30Z"), [box, [10, [10, 10], [10, 10]]]);
  assert.equal(path(file("M10 10H22V22H10Z l5 5")).match(/Z/g)!.length, 1, "what comes after is open");
});
