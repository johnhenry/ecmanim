// Scenes whose frames depend on something the mobjects on screen do not show.
// test/issue-275-cached-frames.test.ts renders each with and without the cache.
import * as M from "../../src/node.ts";
import { Clip, IKChain, Skeleton } from "../../src/skeletal.ts";
import type { Scene } from "../../src/scene/Scene.ts";

const { Square, Circle, ValueTracker, linear } = M;

const box = (color = "#ff0000") => new Square({ fillOpacity: 1, color, sideLength: 3 });
type Base = new (...args: any[]) => Scene;
const scene = (construct: (s: any) => Promise<any>, Class: Base = M.Scene) =>
  class extends (Class as any) { async construct() { await construct(this); } } as unknown as Base;

/** A hold, then a hold in which `change` moves something. */
const after = (change: (m: any, s: any) => void, Class?: Base) => scene(async (s) => {
  const m = box();
  s.add(m);
  await s.wait(0.4);
  change(m, s);
  await s.wait(0.4);
  await s.wait(0.4);
}, Class);

class Private extends M.Animation {
  #by: number;
  constructor(m: any, by: number) { super(m, { runTime: 0.4 }); this.#by = by; }
  interpolateMobject(alpha: number) { this.mobject.moveTo([this.#by * alpha, 0, 0]); }
}
/** Two plays with animations that look alike from outside; the mobject is put back in between. */
const twice = (make: (m: any, by: number) => any) => scene(async (s) => {
  const m = box();
  s.add(m);
  for (const by of [2, -2]) {
    await s.play(make(m, by));
    m.become(box());
  }
});

export const scenes: Record<string, Base> = {
  updater: after((m) => m.addUpdater((x: any, dt: number) => x.rotate(2 * dt))),
  "updater of a child": scene(async (s) => {
    const m = box(), g = new M.VGroup(m);
    s.add(g);
    await s.wait(0.4);
    m.addUpdater((x: any, dt: number) => x.rotate(2 * dt));
    await s.wait(0.4);
  }),
  "updater beside a play": scene(async (s) => {
    const m = box(), dot = new Circle({ radius: 0.2 });
    s.add(m);
    for (const speed of [0, 3]) {
      m.clearUpdaters();
      m.addUpdater((x: any, dt: number) => x.rotate(speed * dt));
      await s.play(new M.FadeIn(dot, { runTime: 0.4 }));
      s.remove(dot);
    }
  }),
  "two speeds, one source": scene(async (s) => {
    for (const speed of [1, 4]) {
      const m = box();
      m.addUpdater((x: any, dt: number) => x.rotate(speed * dt));
      s.add(m);
      await s.wait(0.4);
      s.remove(m);
    }
  }),
  alwaysRotate: after((m) => M.alwaysRotate(m, 2)),
  alwaysShift: after((m) => M.alwaysShift(m, [1, 0, 0], 4)),
  always: after((m) => M.always(m, "shift", [0.3, 0, 0])),
  "mob.always and mob.fAlways": scene(async (s) => {
    const m = box(), dot = new Circle({ radius: 0.2 }), x = new ValueTracker(0);
    s.add(m, dot);
    await s.wait(0.4);
    m.always.shift([0.3, 0, 0]);
    await s.wait(0.4);
    dot.always.nextTo(m, [0, 1, 0]);
    dot.fAlways.setX(() => x.getValue());
    for (const to of [3, -3]) await s.play(x.animate.setValue(to), { runTime: 0.4 });
  }),
  "animations as updaters": scene(async (s) => {
    const m = box();
    s.add(m);
    await s.wait(0.4);
    M.cycleAnimation(new M.Rotate(m, 2, { runTime: 1, rateFunc: linear }));
    M.turnAnimationIntoUpdater(new M.FadeOut(m, { runTime: 1.2 }));
    for (let i = 0; i < 4; i++) await s.wait(0.4);
  }),
  "animation of the user's as updater": scene(async (s) => {
    for (const by of [2, -2]) {
      const m = box();
      s.add(M.turnAnimationIntoUpdater(new Private(m, by)));
      await s.wait(0.4);
      s.remove(m);
    }
  }),
  "always with a method of the user's": scene(async (s) => {
    for (const by of [0.3, -0.3]) {
      const m = new (class Mine extends M.Square { step() { return this.shift([by, 0, 0]); } })({ fillOpacity: 1, color: "#ff0000" });
      s.add(m);
      M.always(m, "step");
      await s.wait(0.4);
      s.remove(m);
    }
  }),
  alwaysRedraw: scene(async (s) => {
    const x = new ValueTracker(0);
    s.add(M.alwaysRedraw(() => box().moveTo([x.getValue(), 0, 0])));
    for (const to of [3, -3, 0]) await s.play(x.animate.setValue(to), { runTime: 0.4 });
  }),
  spawn: after((m, s) => { s.spawn(function* () { yield new M.Rotate(m, 2, { runTime: 0.8 }); }); }),
  "ambient camera": after((_m, s) => s.beginAmbientCameraRotation({ rate: 3 }), M.ThreeDScene),
  "3d illusion": after((_m, s) => s.begin3dillusionCameraRotation({ rate: 6 }), M.ThreeDScene),
  setCameraOrientation: after((_m, s) => s.setCameraOrientation({ phi: 1, theta: 1 }), M.ThreeDScene),
  moveCamera: scene(async (s) => {
    s.add(box());
    await s.moveCamera({ phi: 1, theta: 0 }, { runTime: 0.6 });
    await s.wait(0.4);
    await s.moveCamera({ phi: 0.1, theta: 2 }, { runTime: 0.6 });
    await s.wait(0.4);
  }, M.ThreeDScene),
  "moveCamera after equal holds": scene(async (s) => {
    s.add(box());
    await s.wait(0.4);
    await s.wait(0.4);
    await s.moveCamera({ phi: 1 }, { runTime: 0.4 });
    await s.moveCamera({ phi: 0, theta: 2 }, { runTime: 0.4 });
    await s.wait(0.4);
  }, M.ThreeDScene),
  "depth sorting": scene(async (s) => {
    const a = box(), b = box("#0000ff").shift([1, 0, 1]);
    s.add(b, a);
    await s.wait(0.4);
    s.enableDepthSorting();
    await s.wait(0.4);
    s.setCameraOrientation({ phi: 3 });
    await s.wait(0.4);
  }, M.ThreeDScene),
  "camera frame": after((_m, s) => s.camera.frame.scale(0.5), M.MovingCameraScene),
  "camera frame updater": after((_m, s) => s.followCamera((t: number) => [t * 4, 0, 0], { duration: 0.8, smoothTime: 0 }), M.MovingCameraScene),
  "camera shake": after((_m, s) => s.shakeCamera({ amplitude: 2, frequency: 5, duration: 0.8, fadeOut: 0 }), M.MovingCameraScene),
  "camera zoom": after((_m, s) => { s.camera.zoom = 2; }),
  "camera background": after((_m, s) => { s.camera.background = "#00aa00"; }),
  "camera of the user's": after((_m, s) => {
    let turn = 0;
    const toPixel = s.camera.toPixel;
    s.camera.toPixel = function (p: number[]) { return toPixel.call(this, [p[0] + (turn += 0.01), p[1], 0]); };
  }),
  "scene that overrides updateMobjects": after((m, s) => { s.speed = 3; }, class extends M.Scene {
    speed = 0;
    updateMobjects(dt: number) { super.updateMobjects(dt); for (const m of this.mobjects) m.rotate(this.speed * dt); }
  }),
  "function track": after((m, s) => s.functionTrack(m, "x", (t: number) => Math.sin(t * 5 * Math.PI) * 3)),
  "#private field": twice((m, by) => new Private(m, by)),
  "animation from a closure": twice((m, by) => new (class Local extends M.Animation {
    interpolateMobject(alpha: number) { this.mobject.moveTo([by * alpha, 0, 0]); }
  })(m, { runTime: 0.4 })),
  UpdateFromFunc: twice((m, by) => new M.UpdateFromFunc(m, (x: any) => x.shift([by / 4, 0, 0]), { runTime: 0.4 })),
  tween: twice((m, by) => M.tween(0.4, (t: number) => m.moveTo([by * t, 0, 0]))),
  springTween: twice((m, by) => M.springTween(M.PlopSpring, 0, 1, (t: number) => m.moveTo([by * t, 0, 0]), undefined, { runTime: 0.4 })),
  tweenTo: scene(async (s) => {
    const m = box();
    s.add(m);
    for (const scale of [0.5, 1, 1.5, 0.5]) await s.play(M.tweenTo(m, { scale, x: scale }, 0.2).back(0.2));
    await s.play(M.tweenTo(m, { rotation: 1 }, 0.4));
    await s.play(M.tweenTo(m, { rotation: -1 }, 0.4));
  }),
  tweenSignal: scene(async (s) => {
    const m = box(), x = M.createSignal(0);
    M.bind(m, "fillOpacity", x);
    s.add(m);
    for (const to of [1, 0.3, 0.8]) await s.play(M.tweenSignal(x, to, 0.4));
  }),
  "ApplyMethod with a function": twice((m, by) => new M.ApplyMethod(m, function (this: any) { this.shift([by, 0, 0]); })),
  "mobject that interpolates by itself": scene(async (s) => {
    for (const by of [2, -2]) {
      const m = new (class Mine extends M.Square { interpolate(a: any, b: any, t: number) { super.interpolate(a, b, t); this.moveTo([by * t, 0, 0]); return this; } })({ fillOpacity: 1, color: "#ff0000" });
      s.add(m);
      await s.play(m.animate.scale(2), { runTime: 0.4 });
      s.remove(m);
    }
  }),
  Homotopy: twice((m, by) => new M.Homotopy((x: number, y: number, z: number, t: number) => [x + by * t, y, z], m, { runTime: 0.4 })),
  ComplexHomotopy: twice((m, by) => new M.ComplexHomotopy((z: any, t: number) => ({ re: z.re + by * t, im: z.im }), m, { runTime: 0.4 })),
  PhaseFlow: twice((m, by) => new M.PhaseFlow((() => [by, 0, 0]) as any, m, { runTime: 0.4 })),
  ChangingDecimal: scene(async (s) => {
    for (const by of [1, 5000]) {
      const n = new M.RasterDecimalNumber(0, { fontSize: 3 } as any);
      s.add(n);
      await s.play(new M.ChangingDecimal(n, (a: number) => a * by, { runTime: 0.4 }));
      s.remove(n);
    }
  }),
  "MaintainPositionRelativeTo a moving mobject": scene(async (s) => {
    for (const by of [6, -6]) {
      const m = box(), leader = new Circle({ radius: 0.1 });
      leader.addUpdater((x: any, dt: number) => x.shift([by * dt, 0, 0]));
      s.add(m, leader);
      await s.play(new M.MaintainPositionRelativeTo(m, leader, { runTime: 0.4 }));
      s.clear();
    }
  }),
  "time-varying field": scene(async (s) => {
    for (const by of [0, 3]) {
      const field = new M.TimeVaryingVectorField((p: number[], t: number) => [Math.cos(p[0] + by * t), Math.sin(p[0] + by * t), 0], { xRange: [-4, 4, 1], yRange: [-2, 2, 1] } as any);
      s.add(field);
      await s.wait(0.4);
      s.remove(field);
    }
  }),
  "clip with a builder": scene(async (s) => {
    for (const by of [4, -4]) {
      const m = box(), clip = new Clip([m, (t: number) => { m.moveTo([by * t, 0, 0]); }]);
      s.add(clip);
      await s.wait(0.4);
      s.remove(clip);
    }
  }),
  "arm reaching for a function's point": scene(async (s) => {
    for (const by of [3, -3]) {
      let t = 0;
      const arm = new Skeleton([{ id: "a", length: 2 }, { id: "b", parent: "a", length: 2 }] as any);
      new IKChain(arm, { bones: ["a", "b"], target: () => [by * (t += 0.1), 2] }).attach();
      s.add(arm, new Circle({ radius: 0.3 }));
      await s.wait(0.4);
      s.clear();
    }
  }),
  // The renderer moves the projection for these while it draws; that must not show in later keys.
  "effects and a fixed title": scene(async (s) => {
    const m = box(), title = new Circle({ radius: 0.5 }).shift([0, 3, 0]);
    (m as any).effects = [{ type: "blur", radius: 0.1 }];
    const group = new M.CompositeGroup(new Circle({ radius: 1, fillOpacity: 1 }));
    s.add(m, group);
    s.addFixedInFrameMobjects(title);
    await s.wait(0.4);
    await s.play(new M.Rotate(m, 1, { runTime: 0.4 }));
    await s.wait(0.4);
  }, M.ThreeDScene),
  "draw order": scene(async (s) => {
    for (const inFront of [false, true]) {
      const a = box("#ffffff"), b = new Circle({ radius: 1.5, fillOpacity: 1, color: "#0000ff" });
      s.clear();
      s.add(...(inFront ? [b, a] : [a, b]));
      await s.play(new M.Rotate(a, Math.PI / 2, { runTime: 0.4, rateFunc: linear }));
    }
  }),
  "frames outside a segment": scene(async (s) => {
    const m = box();
    s.add(m);
    await s.emitFrame();
    await s.wait(0.4);
    m.shift([3, 0, 0]);
    await s.emitFrame();
    m.shift([-3, 0, 0]);
    await s.wait(0.4);
    m.shift([-3, 0, 0]);
    await s.emitFrame();
  }),
};

// renderParallel() loads a scene by its export name.
export const Camera3D = scenes["moveCamera after equal holds"];
export const Loose = scenes["frames outside a segment"];
export const Updaters = scenes["alwaysRedraw"];
export const DepthSorting = scenes["depth sorting"];
