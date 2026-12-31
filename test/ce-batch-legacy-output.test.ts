// The way back to the output from before the Manim CE parity batch (#128, #134,
// #143, #157), and what the batch must not change. The digests were taken from
// the code before the batch. #127 and #149 have no option for the old drawing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { digest, animationDigest } from "./_drawn_digest.ts";
import { Rectangle, Circle, Square } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { SurroundingRectangle, BackgroundRectangle, Cross } from "../src/mobject/shape_matchers.ts";
import { LabeledLine } from "../src/mobject/labeled.ts";
import { NumberLine, NumberPlane } from "../src/mobject/coordinate_systems.ts";
import { Flash, Wiggle, Circumscribe, FocusOn } from "../src/animation/extra.ts";
import { ApplyWave } from "../src/animation/indication_extra.ts";

const box = () => new Rectangle({ width: 3, height: 1 }).shift([1, 0.5, 0]);
const mixed = () => new VGroup(...[[1, 1], [3, 0.5], [0.5, 2], [2, 1], [1, 0.2]].map(([width, height]) => new Rectangle({ width, height })));

const CASES: Record<string, [() => string, string]> = {
  numberLine: [() => digest(new NumberLine({ xRange: [-5, 5, 1] })), "7d6035aa7deb374f"],
  numberPlane: [() => digest(new NumberPlane({ backgroundLineStyle: { strokeWidth: 1 }, axisConfig: { includeTicks: true } })), "c9481749833847c5"],
  numberPlaneStyled: [() => digest(new NumberPlane({ xRange: [-2, 4, 1], yRange: [-1, 3, 1], backgroundLineStyle: { strokeColor: "#ff0000", strokeWidth: 3, strokeOpacity: 1 }, axisConfig: { includeTicks: true } })), "49f3497e5564af25"],
  gridMixed: [() => digest(mixed().arrangeInGrid({ cols: 2, uniformCells: true })), "02ba59a11851ed96"],
  gridDown: [() => digest(mixed().arrangeInGrid({ rows: 2, buff: [0.1, 0.4], flowOrder: "dr", uniformCells: true })), "7e6d5209ba3875b4"],
  gridSizes: [() => digest(mixed().arrangeInGrid({ rows: 2, cols: 3, colWidths: [1, 2, 3], rowHeights: [1, 2], uniformCells: true })), "5a7c81d829b176d5"],
  surrounding: [() => digest(new SurroundingRectangle(box())), "f16685ae78f6c31e"],
  background: [() => digest(new BackgroundRectangle(box())), "f5e81ee592dee844"],
  cross: [() => digest(new Cross(box(), { color: "#00ff00" })), "bb2195dceb7bb162"],
  labeledLine: [() => digest(new LabeledLine([-2, 0, 0], [2, 0, 0], { label: "ab", labelPosition: 0.25 })), "cacda9626eef16f1"],
  flash: [() => animationDigest(new Flash([1, 1, 0], { color: "#FFFFFF", flashRadius: 0.3, lineStrokeWidth: 4, timeWidth: null })), "e49815a8ff38958c"],
  flashOptions: [() => animationDigest(new Flash(new Square(), { color: "#ff0000", numLines: 5, lineLength: 1, flashRadius: 0.5, lineStrokeWidth: 4, timeWidth: null })), "e8123b2d928fd42b"],
  wiggle: [() => animationDigest(new Wiggle(box(), { runTime: 1 })), "2acb56fabedaaf82"],
  applyWave: [() => animationDigest(new ApplyWave(box(), { wavelength: 1, runTime: 1 })), "1feb9da1993f4ddb"],
  applyWaveOptions: [() => animationDigest(new ApplyWave(box(), { direction: [1, 1, 0], amplitude: 0.4, wavelength: 0.5, timeWidth: 2, runTime: 1 })), "956d1200e6949d15"],
  focusOn: [() => animationDigest(new FocusOn(new Circle(), { runTime: 1 })), "4e140b1d09a51bb9"],
  circumscribe: [() => animationDigest(new Circumscribe(box(), { fadeOut: true })), "5bec693a73d277c4"],
  circumscribeNoFade: [() => animationDigest(new Circumscribe(box(), { fadeOut: false, timeWidth: null })), "26ca036f231eb7a6"],
};

for (const [name, [make, expected]] of Object.entries(CASES)) {
  test(`output from before: ${name}`, () => assert.equal(make(), expected));
}
