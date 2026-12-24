// Output of the Manim CE parity batch (#127, #128, #134, #143, #149, #157) with
// no new option given. The digests were taken from the code before the batch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { digest, animationDigest } from "./_drawn_digest.ts";
import { Rectangle, Circle, Square, Arrow } from "../src/mobject/geometry.ts";
import { VGroup } from "../src/mobject/VMobject.ts";
import { RoundedRectangle } from "../src/mobject/polygram.ts";
import { DoubleArrow } from "../src/mobject/vectors.ts";
import { SurroundingRectangle, BackgroundRectangle, Cross } from "../src/mobject/shape_matchers.ts";
import { LabeledLine, LabeledArrow } from "../src/mobject/labeled.ts";
import { NumberLine, NumberPlane } from "../src/mobject/coordinate_systems.ts";
import { Flash, Wiggle, Circumscribe, FocusOn } from "../src/animation/extra.ts";
import { ApplyWave } from "../src/animation/indication_extra.ts";

const box = () => new Rectangle({ width: 3, height: 1 }).shift([1, 0.5, 0]);
const mixed = () => new VGroup(...[[1, 1], [3, 0.5], [0.5, 2], [2, 1], [1, 0.2]].map(([width, height]) => new Rectangle({ width, height })));

const CASES: Record<string, [() => string, string]> = {
  arrow: [() => digest(new Arrow([-2, 0, 0], [2, 1, 0])), "b1ea1c82cab60fe2"],
  doubleArrow: [() => digest(new DoubleArrow([-2, 0, 0], [2, 1, 0])), "b543c23b61783f48"],
  numberLine: [() => digest(new NumberLine()), "7d6035aa7deb374f"],
  numberPlane: [() => digest(new NumberPlane()), "c9481749833847c5"],
  numberPlaneStyled: [() => digest(new NumberPlane({ xRange: [-2, 4, 1], yRange: [-1, 3, 1], backgroundLineStyle: { strokeColor: "#ff0000", strokeWidth: 3, strokeOpacity: 1 } })), "49f3497e5564af25"],
  gridMixed: [() => digest(mixed().arrangeInGrid({ cols: 2 })), "02ba59a11851ed96"],
  gridDown: [() => digest(mixed().arrangeInGrid({ rows: 2, buff: [0.1, 0.4], flowOrder: "dr" })), "7e6d5209ba3875b4"],
  gridSizes: [() => digest(mixed().arrangeInGrid({ rows: 2, cols: 3, colWidths: [1, 2, 3], rowHeights: [1, 2] })), "5a7c81d829b176d5"],
  roundedRectangle: [() => digest(new RoundedRectangle({ width: 4, height: 2, cornerRadius: 0.3 })), "b634c22f47dbca42"],
  surrounding: [() => digest(new SurroundingRectangle(box())), "f16685ae78f6c31e"],
  surroundingRounded: [() => digest(new SurroundingRectangle(box(), { cornerRadius: 0.2, buff: 0.3 })), "0605c18420276a89"],
  background: [() => digest(new BackgroundRectangle(box())), "f5e81ee592dee844"],
  cross: [() => digest(new Cross(box(), { color: "#00ff00" })), "bb2195dceb7bb162"],
  labeledLine: [() => digest(new LabeledLine([-2, 0, 0], [2, 0, 0], { label: "ab", labelPosition: 0.25 })), "cacda9626eef16f1"],
  labeledArrow: [() => digest(new LabeledArrow([-2, 0, 0], [2, 0, 0], { label: "ab", labelPosition: 0.25, frameFill: "#112233" })), "56733100c29ec2ab"],
  flash: [() => animationDigest(new Flash([1, 1, 0])), "e49815a8ff38958c"],
  flashOptions: [() => animationDigest(new Flash(new Square(), { color: "#ff0000", numLines: 5, lineLength: 1, flashRadius: 0.5 })), "e8123b2d928fd42b"],
  wiggle: [() => animationDigest(new Wiggle(box())), "2acb56fabedaaf82"],
  applyWave: [() => animationDigest(new ApplyWave(box())), "1feb9da1993f4ddb"],
  applyWaveOptions: [() => animationDigest(new ApplyWave(box(), { direction: [1, 1, 0], amplitude: 0.4, wavelength: 0.5, timeWidth: 2 })), "956d1200e6949d15"],
  focusOn: [() => animationDigest(new FocusOn(new Circle())), "4e140b1d09a51bb9"],
  circumscribe: [() => animationDigest(new Circumscribe(box())), "5bec693a73d277c4"],
  circumscribeNoFade: [() => animationDigest(new Circumscribe(box(), { fadeOut: false })), "26ca036f231eb7a6"],
};

for (const [name, [make, expected]] of Object.entries(CASES)) {
  test(`unchanged output: ${name}`, () => assert.equal(make(), expected));
}
