---
title: "Physics"
description: "Analytic electric and magnetic fields, linear and standing waves, a built-in rigid-body engine with Pendulum, and optional Rapier2D/Rapier3D integrations."
---

# Physics

Phase-6 adoption (manim-physics-inspired). Analytic fields/waves are
dependency-free; rigid-body uses a built-in engine by default (pluggable).

## Electromagnetic fields (analytic)

```js
import { ElectricField, MagneticField } from "@johnhenry/ecmanim";
scene.add(new ElectricField([
  { position: [-2, 0, 0], magnitude: 1 },   // + charge
  { position: [2, 0, 0], magnitude: -1 },    // − charge
]));
scene.add(new MagneticField([{ position: [0, 0, 0], magnitude: 1 }])); // out-of-plane current
```

`electricFieldFunc(charges)` / `magneticFieldFunc(currents)` return the raw
field functions (Coulomb; `B = I·(ẑ×r)/|r|²`) for use anywhere a `(p) → vector`
is wanted.

## Waves

```js
import { LinearWave, StandingWave } from "@johnhenry/ecmanim";
scene.add(new LinearWave({ amplitude: 1, wavelength: 3, frequency: 1 }));   // y = A·sin(kx − ωt)
scene.add(new StandingWave({ amplitude: 1, wavelength: 4 }));               // y = A·sin(kx)·cos(ωt)
```

The wave advances automatically (an updater increments its time). `setTime(t)`
sets it explicitly.

## Rigid-body

```js
import { physics, Pendulum } from "@johnhenry/ecmanim";
const engine = physics(scene, { gravity: [0, -9.8, 0], floor: -3, restitution: 0.6 });
engine.addBody(ball, { velocity: [1, 0, 0] });   // falls + bounces off the floor
scene.add(new Pendulum({ length: 2, initialAngle: 0.9 })); // ODE-integrated each frame
```

The default `SimpleEngine` (semi-implicit Euler + gravity + floor collision) is
dependency-free and stepped per frame. `Pendulum` integrates
`θ'' = −(g/L)·sinθ` directly (no engine needed).

### The same motion at every frame rate (`fixedStep`)

By default a simulation takes one step per frame, so a body lands somewhere
slightly different at 30 fps than at 60, and a low-quality preview does not
match the final render. `fixedStep` (seconds) steps it by the same amount
whatever the frame rate, carrying the remainder to the next frame:

```js
import { physics, Pendulum } from "@johnhenry/ecmanim";
const engine = physics(scene, { floor: -3, fixedStep: 1 / 240 });
scene.add(new Pendulum({ length: 2, fixedStep: 1 / 240 }));
```

`physics()`, `rapier2d()`, `rapier3d()` and `Pendulum` take it. The motion can
lag the clock by up to one step, so use a step well below a frame. Frame rates
that divide `1 / fixedStep` agree exactly; calling `engine.step(dt)` yourself is
not affected.

**SimpleEngine limitations — know what you're getting:**
- Rotation is **kinematic only**: `addBody(mob, { angularVelocity: 2 })` spins a
  body at a constant rate about its center, but collisions never impart or
  change spin (no friction impulses, no moment of inertia).
- The **only collision is the floor plane** (with restitution). There is no
  body–body collision, no walls, no arbitrary shapes, no constraints/joints.
- Integration is plain semi-implicit Euler — fine for demos, not for stacked
  or resting-contact scenes (objects will jitter or sink).

For anything beyond "things fall and bounce", ecmanim ships two real engines
built on [Rapier](https://rapier.rs) — a 2D and a 3D backend — both implementing
the same `PhysicsEngineLike` (`step(dt)`) contract, so they drop into a scene the
same way `physics()` does. They're **optional dependencies** imported from
subpaths, so the core bundle never pays for the WASM. (You can still implement
`PhysicsEngineLike` around any other engine, e.g. planck.js, yourself.)

## 2D rigid-body (Rapier2D)

```bash
npm i @dimforge/rapier2d-compat
```

```js
import { rapier2d } from "@johnhenry/ecmanim/physics/rapier2d";
const engine = await rapier2d(scene, { gravity: [0, -9.8, 0], floor: -3 });
engine.addBody(box, { velocity: [1, 0, 0], angularVelocity: 2 });
```

Unlike `SimpleEngine`, boxes actually **stack and collide** with one another (and
with walls) — real contacts, not just a floor plane. 2D lives in ecmanim's
`z = 0` plane; a body's rotation is a scalar angle about Z (matching
`SimpleEngine`'s `angularVelocity`).

## 3D rigid-body (Rapier3D)

```bash
npm i @dimforge/rapier3d-compat
```

```js
import { rapier3d } from "@johnhenry/ecmanim/physics/rapier3d";
const engine = await rapier3d(scene, { gravity: [0, -9.8, 0], floor: -3 });
engine.addBody(cube, { velocity: [1, 0, 0], angularVelocity: [0, 2, 0] });
```

Genuine 3D rigid-body dynamics — full orientation (bodies **tumble**, not just
spin about one axis), body↔body collision, friction, and arbitrary colliders.
`addBody` infers a collider from the mobject's bounding box (round types → ball,
else cuboid); override with `{ shape: "ball" | "cuboid" | "capsule", radius,
halfExtents }`.

### The engine classes

`rapier2d(scene, opts)` and `rapier3d(scene, opts)` are shorthand for building an
engine and attaching it to the scene. The classes behind them are exported from
the same subpaths, for when you want an engine without a scene (a test, a
simulation you step yourself) or want to attach it later:

```js
import { Rapier2DEngine } from "@johnhenry/ecmanim/physics/rapier2d";

const engine = await Rapier2DEngine.create({ gravity: [0, -9.8, 0], floor: -3 });
engine.addBody(box, { velocity: [1, 0, 0] });
engine.step(1 / 60);          // advance the world and move the mobjects
engine.attach(scene);         // or let the scene step it every frame
```

`Rapier3DEngine` (from `@johnhenry/ecmanim/physics/rapier3d`) has the same four
members. Neither class has a public constructor: `create(opts)` is async because
Rapier loads its WASM first.

| Member | What it does |
|---|---|
| `static create(opts)` | Loads Rapier, builds the world and the optional floor slab. Options: `gravity`, `floor`, `restitution`, `friction`, and `rapier` to pass a Rapier module you imported yourself |
| `addBody(mob, opts)` | Adds a body at the mobject's centre and returns its record (`mob`, the Rapier `rb`, `static`, last position and orientation) |
| `step(dt)` | Steps the world by `dt` seconds and moves every non-static mobject to its body. A body whose solver output is not finite is skipped with a warning and its mobject left alone |
| `attach(scene)` | Steps the engine on every scene frame; returns the engine |
| `world`, `bodies`, `restitution`, `friction` | The Rapier world, the body records, and the default collider settings |

**Notes for both adapters:**
- The factory is **async** (Rapier initializes its WASM once) — `await
  rapier3d(...)` before adding bodies. `step(dt)` itself is sync, so per-frame
  stepping via the attached carrier is unchanged.
- Engine options: `gravity`, `floor` (a wide fixed slab whose top sits at that
  `y`), `restitution`, `friction`. Per-body: `velocity`, `angularVelocity`,
  `mass`, `density`, `restitution`, `friction`, `static`, `shape`.
- These use the `@dimforge/rapier*-compat` builds (WASM inlined), so they load in
  Node and the browser without bundler plumbing. A browser live-demo is a
  follow-up (the current browser example copies only `dist/`).
