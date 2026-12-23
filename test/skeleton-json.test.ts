// Rig JSON round trip (#94, slice 1).
import { test } from "node:test";
import assert from "node:assert";
import { Skeleton, rigToJSON, rigFromJSON, RIG_JSON_VERSION } from "../src/skeletal.ts";

const bones = () => [
  { id: "spine", length: 2, angle: Math.PI / 2, width: 6 },
  { id: "armL", parent: "spine", length: 1, angle: Math.PI / 2, limits: { min: -1, max: 2 } },
  { id: "armR", parent: "spine", length: 1, angle: -Math.PI / 2, bend: 0.4, zIndex: 2 },
  { id: "mid", parent: "spine", length: 0.1 },
  { id: "head", parent: "spine", length: 0.5, angle: 0.2 },
  { id: "tail", parent: "armR", length: 0.3 },
];

function build(slide: number | (() => number) = 0.25): Skeleton {
  const fig = new Skeleton(bones(), {
    root: [1, -2], rotation: 0.3, scale: 1.5, color: "#ff8800", strokeWidth: 5, joints: true, jointRadius: 0.08, jointColor: [0, 1, 0],
    heads: [{ joint: "head", radius: 0.3, fillOpacity: 1 }],
    fills: [{ joints: ["spine", "armL", "armR"], color: "#223344", opacity: 0.5 }],
  });
  fig.ensureConstraints({ iterations: 3, tolerance: 1e-6 });
  fig.addConstraint({ type: "connector", id: "c", bone: "mid", a: "armL", b: "armR", slide });
  fig.addConstraint({ type: "angleLock", bone: "head", reference: "world", multiplier: 0, offset: 1 });
  fig.addConstraint({ type: "stretch", driver: "armR", max: Infinity, min: 0.5, multipliers: { tail: 2 } });
  return fig;
}

const samePositions = (a: Skeleton, b: Skeleton) => {
  const pa = a.model.jointPositions(), pb = b.model.jointPositions();
  assert.deepStrictEqual(Object.keys(pb), Object.keys(pa));
  for (const k of Object.keys(pa)) for (const i of [0, 1]) assert.ok(Math.abs(pa[k][i] - pb[k][i]) < 1e-12, `${k}[${i}]: ${pa[k][i]} vs ${pb[k][i]}`);
};

test("rigToJSON: version-1 shape with the documented keys", () => {
  const json = rigToJSON(build());
  assert.strictEqual(json.version, 1);
  assert.strictEqual(RIG_JSON_VERSION, 1);
  assert.deepStrictEqual(Object.keys(json), ["version", "bones", "placement", "style", "constraints", "constraintOptions"]);
  assert.deepStrictEqual(json.placement, { root: [1, -2], rotation: 0.3, scale: 1.5 });
  assert.deepStrictEqual(json.constraintOptions, { iterations: 3, tolerance: 1e-6 });
  assert.deepStrictEqual(json.bones[1], { id: "armL", parent: "spine", length: 1, angle: Math.PI / 2, bend: 0, limits: { min: -1, max: 2 } });
  assert.strictEqual(json.style.color, "#ff8800");
  assert.deepStrictEqual(json.constraints.map((c) => c.id), ["c", "angleLock:1", "stretch:2"]);
  assert.ok(!("_targets" in json.constraints[2]), "internal fields are not saved");
  assert.strictEqual(json.constraints[2].max, null, "max: Infinity is saved as null");
});

test("rigFromJSON(rigToJSON(rig)): same joints, same constraint fingerprint, survives JSON.stringify", () => {
  const fig = build();
  const text = JSON.stringify(rigToJSON(fig));
  const back = rigFromJSON(JSON.parse(text));
  samePositions(fig, back);
  assert.strictEqual(back.constraints!.fingerprint(), fig.constraints!.fingerprint());
  assert.deepStrictEqual(back.constraints!.order(), fig.constraints!.order());
  assert.strictEqual(back.model.limitsOf("armL")!.max, 2);
  assert.strictEqual(back.getBoneMobject("spine").strokeWidth, 6);
  assert.strictEqual(back.submobjects.length, fig.submobjects.length);
  // Saving the loaded rig gives the same document, and the text form loads too.
  assert.strictEqual(JSON.stringify(rigToJSON(back)), text);
  samePositions(fig, rigFromJSON(text));
  // The loaded rig is live: its constraints keep applying after a pose change.
  fig.setPose({ bones: { armL: { angle: 0.1 } } });
  back.setPose({ bones: { armL: { angle: 0.1 } } });
  samePositions(fig, back);
});

test("a rig with no constraints round-trips and stays on the unconstrained path", () => {
  const fig = new Skeleton(bones());
  const json = rigToJSON(fig);
  assert.deepStrictEqual(json.constraints, []);
  assert.deepStrictEqual(json.constraintOptions, { iterations: 1, tolerance: 1e-9 });
  const back = rigFromJSON(JSON.parse(JSON.stringify(json)));
  assert.strictEqual(back.constraints, null);
  samePositions(fig, back);
});

test("function-valued fields: refused by default, naming the constraint", () => {
  const fig = build(() => 0.75);
  assert.throws(() => rigToJSON(fig), /constraint "c" has a function for "slide".*functions: "snapshot"/s);
  assert.throws(() => rigToJSON(fig, { functions: "error" }), /constraint "c"/);
  assert.throws(() => rigToJSON(fig, { functions: "nope" as any }), /functions must be/);
});

test('functions: "snapshot" saves the current value; the loaded rig is frozen at it', () => {
  let s = 0.75;
  const fig = build(() => s);
  const json = rigToJSON(fig, { functions: "snapshot" });
  assert.strictEqual(json.constraints[0].slide, 0.75);
  const back = rigFromJSON(JSON.parse(JSON.stringify(json)));
  samePositions(fig, back);
  assert.strictEqual(back.constraints!.fingerprint(), fig.constraints!.fingerprint());
  // The original stays live; the saved one does not follow.
  s = 0.1; fig.refresh(); back.refresh();
  assert.strictEqual(typeof fig.constraints!.get("c")!.type, "string");
  assert.notStrictEqual(back.constraints!.fingerprint(), fig.constraints!.fingerprint());
  assert.strictEqual((back.constraints!.get("c") as any).slide, 0.75);
});

test("rigFromJSON: rejects unknown versions and malformed documents", () => {
  assert.throws(() => rigFromJSON({ ...rigToJSON(build()), version: 2 } as any), /unsupported rig JSON version 2/);
  assert.throws(() => rigFromJSON({ version: 1 } as any), /bones/);
  assert.throws(() => rigFromJSON(null as any), /expected a rig JSON/);
  assert.throws(() => rigToJSON({} as any), /expected a Skeleton/);
});

test("auto constraint ids skip ids already taken by a loaded rig", () => {
  const back = rigFromJSON(rigToJSON(build()));
  back.addConstraint({ type: "angleLock", bone: "tail" });
  assert.deepStrictEqual(back.constraints!.ids(), ["c", "angleLock:1", "stretch:2", "angleLock:2"]);
});
