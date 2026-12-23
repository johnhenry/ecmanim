// #148: fovy is a real field-of-view angle (radians) converted to and from
// focalDistance; nothing changes unless it is used.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { DEGREES } from "../src/core/math/vector.ts";

const POINTS = [[0, 0, 0], [1, 2, 3], [-3, 0.5, -2], [2.5, -1.5, 4]];

test("the default camera is unchanged: focalDistance 20 and the same projection", () => {
  const cam = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360, phi: 60 * DEGREES, theta: -30 * DEGREES });
  assert.equal(cam.focalDistance, 20);
  // Pixel positions from main at 9d0aa0d for this camera.
  const before = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360, phi: 60 * DEGREES, theta: -30 * DEGREES, focalDistance: 20 });
  for (const p of POINTS) assert.deepStrictEqual(cam.toPixel(p), before.toPixel(p));
  assert.deepStrictEqual(cam.toPixel([1, 2, 3]), PINNED_DEFAULT);
  // A scene's own camera too.
  assert.equal(new ThreeDScene().camera.focalDistance, 20);
});

// toPixel([1, 2, 3]) on main at 9d0aa0d with the camera above.
const PINNED_DEFAULT: [number, number] = [427.9094856845013, 51.156323302642996];

test("getFovy reads the angle the frame height subtends at the focal distance", () => {
  const cam = new ThreeDCamera();
  assert.equal(cam.frameHeight, 8);
  assert.ok(Math.abs(cam.getFovy() - 2 * Math.atan(8 / 40)) < 1e-15);
  cam.setFocalDistance(4);
  assert.ok(Math.abs(cam.getFovy() - 90 * DEGREES) < 1e-12, "half the frame height away is 90 degrees");
});

test("setFovy converts to focalDistance (GL: 0.5 * height / tan(0.5 * fovy)) and round-trips", () => {
  const cam = new ThreeDCamera();
  assert.equal(cam.setFovy(45 * DEGREES), cam, "chainable");
  assert.ok(Math.abs(cam.focalDistance - 4 / Math.tan(22.5 * DEGREES)) < 1e-12);
  assert.ok(Math.abs(cam.focalDistance - 9.65685424949238) < 1e-12);
  for (const fovy of [1 * DEGREES, 22.5 * DEGREES, 45 * DEGREES, 90 * DEGREES, 170 * DEGREES]) {
    assert.ok(Math.abs(cam.setFovy(fovy).getFovy() - fovy) < 1e-12, `fovy ${fovy}`);
  }
  for (const d of [0.5, 4, 20, 1000]) {
    const fovy = cam.setFocalDistance(d).getFovy();
    assert.ok(Math.abs(cam.setFovy(fovy).getFocalDistance() - d) < 1e-9 * d, `focal distance ${d}`);
  }
});

test("the conversion uses the camera's own frame height", () => {
  const cam = new ThreeDCamera({ frameHeight: 6, fovy: 60 * DEGREES });
  assert.ok(Math.abs(cam.focalDistance - 3 / Math.tan(30 * DEGREES)) < 1e-12);
});

test("the fovy option sets focalDistance; an explicit focalDistance wins", () => {
  const cam = new ThreeDCamera({ fovy: 45 * DEGREES });
  assert.ok(Math.abs(cam.focalDistance - 9.65685424949238) < 1e-12);
  assert.ok(Math.abs(cam.getFovy() - 45 * DEGREES) < 1e-12);
  const both = new ThreeDCamera({ fovy: 45 * DEGREES, focalDistance: 12 });
  assert.equal(both.focalDistance, 12);
  // It is an angle, not an alias: 45 degrees is not a focal distance of 0.785.
  assert.ok(cam.focalDistance > 9);
});

test("a wider field of view makes perspective stronger", () => {
  const narrow = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360, fovy: 10 * DEGREES });
  const wide = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360, fovy: 90 * DEGREES });
  // A point nearer the camera (z > 0 with phi = 0) is pushed further from the centre with a wide angle.
  const offset = (cam: ThreeDCamera) => cam.toPixel([1, 0, 2])[0] - 320;
  assert.ok(offset(wide) > offset(narrow));
  // Points in the z = 0 plane do not move with fovy.
  assert.deepStrictEqual(wide.toPixel([1, 1, 0]).map((x) => Math.round(x * 1e9)), narrow.toPixel([1, 1, 0]).map((x) => Math.round(x * 1e9)));
});

test("setFovy rejects angles outside (0, pi)", () => {
  const cam = new ThreeDCamera();
  for (const bad of [0, -1, Math.PI, 4, NaN, Infinity]) assert.throws(() => cam.setFovy(bad), RangeError);
  assert.throws(() => new ThreeDCamera({ fovy: 0 }), RangeError);
  assert.equal(cam.focalDistance, 20, "a rejected value changes nothing");
});
