// #148: ManimGL's reorient() / set_euler_angles(), and CE's SpecialThreeDScene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEGREES, Sphere, SpecialThreeDScene, ThreeDAxes, ThreeDCamera, ThreeDScene } from "../src/index.ts";
import * as V from "../src/core/math/vector.ts";

const near = (a: number[], b: number[], eps = 1e-9) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < eps, `${a} vs ${b}`));
const camera = () => new ThreeDCamera({ pixelWidth: 640, pixelHeight: 360 });
const POINTS = [[1, 2, 3], [-2, 0.5, 1], [0, 0, -1]];

test("setEulerAngles turns the world as ManimGL's camera frame does", () => {
  // GL: the frame is turned by gamma about z, phi about x, theta about z, in
  // this order; the picture is the world seen from the turned frame.
  const [theta, phi, gamma] = [0.4, 1.1, -0.3];
  const cam = camera().setEulerAngles({ theta, phi, gamma });
  for (const p of POINTS) {
    let q: number[] = V.rotateVector(p, -theta, [0, 0, 1]);
    q = V.rotateVector(q, -phi, [1, 0, 0]);
    q = V.rotateVector(q, -gamma, [0, 0, 1]);
    near(cam.toCameraSpace(p), q);
  }
  assert.equal(camera().setEulerAngles({ theta: 0 }).theta, camera().theta, "theta 0 is the front view");
});

test("reorient takes degrees, and keeps what is not given", () => {
  const cam = camera();
  assert.equal(cam.reorient(-30, 70), cam);
  near([cam.theta, cam.phi, cam.gamma], [-120 * DEGREES, 70 * DEGREES, 0]);
  cam.reorient(null, null, 10);
  near([cam.theta, cam.phi, cam.gamma], [-120 * DEGREES, 70 * DEGREES, 10 * DEGREES]);
  assert.deepEqual([cam.zoom, cam.focalDistance, cam.frameCenter], [1, 20, [0, 0, 0]]);
  cam.reorient(0, 0, 0, [2, 1], 4);
  assert.deepEqual([cam.zoom, cam.focalDistance, cam.frameCenter], [2, 20, [2, 1, 0]]);
  near(cam.toPixel([2, 1, 0]), [320, 180]);
  near(cam.toPixel([2, 3, 0]), [320, 0]); // half the height of 4 above the centre: the top edge
  cam.reorient(undefined, undefined, undefined, undefined, 4);
  assert.equal(cam.zoom, 2, "the same height again changes nothing");
  assert.throws(() => cam.reorient(0, 0, 0, null, 0), RangeError);
});

test("reorient on the scene", () => {
  const s = new ThreeDScene();
  assert.equal(s.reorient(-30, 70, 0, [1, 0, 0]), s);
  near([s.camera.theta, s.camera.phi, ...s.camera.frameCenter], [-120 * DEGREES, 70 * DEGREES, 1, 0, 0]);
});

test("SpecialThreeDScene: CE's settings, and how to change them", () => {
  const s = new SpecialThreeDScene({ fps: 10 });
  assert.equal(s.fps, 10);
  assert.ok(s instanceof ThreeDScene);
  near([s.camera.phi, s.camera.theta], [0, -90 * DEGREES]);
  assert.equal(s.setCameraToDefaultPosition(), s);
  near([s.camera.phi, s.camera.theta], [70 * DEGREES, -110 * DEGREES]);
  const position = s.getDefaultCameraPosition();
  position.phi = 0;
  assert.equal(s.getDefaultCameraPosition().phi, 70 * DEGREES, "a copy");

  const sphere = s.getSphere();
  assert.ok(sphere instanceof Sphere);
  assert.equal(sphere.radius, 2);
  assert.equal(sphere.submobjects.length, 24 * 48);
  const small = s.getSphere({ radius: 1, resolution: [4, 8] });
  assert.deepEqual([small.radius, small.submobjects.length], [1, 32]);
  assert.equal(s.getSphere().radius, 2);

  const axes = s.getAxes();
  assert.ok(axes instanceof ThreeDAxes);
  assert.deepEqual(axes.xAxis.numbersWithElongatedTicks, [0, 1, 2]);
  assert.equal(s.mobjects.length, 0, "nothing is added");

  class Mine extends SpecialThreeDScene { sphereConfig = { radius: 3, resolution: [4, 4] as [number, number] }; }
  assert.equal(new Mine().getSphere().radius, 3);
  const o = new SpecialThreeDScene({ sphereConfig: { radius: 1 }, defaultAngledCameraPosition: { phi: 1 } });
  assert.deepEqual([o.sphereConfig.radius, o.sphereConfig.resolution], [1, [24, 48]]);
  assert.deepEqual(o.getDefaultCameraPosition(), { phi: 1, theta: -110 * DEGREES });
});
