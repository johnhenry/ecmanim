// #148: ThreeDCamera accessors (CE get_phi/set_phi ..., GL increment_theta ...).
import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreeDCamera, ThreeDScene } from "../src/scene/three_d.ts";
import { DEGREES } from "../src/core/math/vector.ts";

test("ThreeDCamera getters read the orientation fields", () => {
  const cam = new ThreeDCamera({ phi: 70 * DEGREES, theta: -45 * DEGREES, gamma: 0.1, zoom: 2, focalDistance: 12 });
  assert.equal(cam.getPhi(), 70 * DEGREES);
  assert.equal(cam.getTheta(), -45 * DEGREES);
  assert.equal(cam.getGamma(), 0.1);
  assert.equal(cam.getZoom(), 2);
  assert.equal(cam.getFocalDistance(), 12);
});

test("ThreeDCamera setters chain and project the same as setOrientation", () => {
  const a = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360 });
  const b = new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360 });
  const ret = a.setPhi(1).setTheta(0.5).setGamma(0.2).setZoom(1.5).setFocalDistance(9);
  assert.equal(ret, a);
  b.setOrientation({ phi: 1, theta: 0.5, gamma: 0.2, zoom: 1.5, focalDistance: 9 });
  assert.deepEqual(a.toPixel([1, 2, 3]), b.toPixel([1, 2, 3]));
});

test("increment* add to the current angle", () => {
  const cam = new ThreeDCamera({ phi: 1, theta: 2, gamma: 3 });
  assert.equal(cam.incrementTheta(0.5), cam);
  cam.incrementPhi(-0.25).incrementGamma(1);
  assert.equal(cam.getTheta(), 2.5);
  assert.equal(cam.getPhi(), 0.75);
  assert.equal(cam.getGamma(), 4);
});

test("the accessors work on a ThreeDScene's camera", () => {
  const scene = new ThreeDScene();
  scene.setCameraOrientation({ phi: 60 * DEGREES, theta: -30 * DEGREES });
  assert.equal(scene.camera.getPhi(), 60 * DEGREES);
  scene.camera.incrementTheta(10 * DEGREES);
  assert.ok(Math.abs(scene.camera.getTheta() - -20 * DEGREES) < 1e-12);
});
