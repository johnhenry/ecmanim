// Explainer icons (#165): Checkmark, Exmark, SpeechBubble, ThoughtBubble.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Checkmark, Exmark, Bubble, SpeechBubble, ThoughtBubble, Square, VMobject, Color, GREEN, RED, LEFT, RIGHT } from "../src/index.ts";

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearPoint = (a: number[], b: number[], eps = 1e-6) => a.every((v, i) => near(v, b[i], eps));
const finite = (m: VMobject) => m.points.every((p) => p.every(Number.isFinite));
const closed = (m: VMobject) => m.getSubpaths().every((sp) => nearPoint(sp[0], sp[sp.length - 1]));
/** Bounding box of the bubble's own outline, without its content. */
const outline = (m: VMobject) => {
  const xs = m.points.map((p) => p[0]), ys = m.points.map((p) => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
};

test("Checkmark is a filled green tick, 0.5 high at the origin, one closed 6-corner path", () => {
  const c = new Checkmark();
  assert.equal(c.getVertices().length, 6);
  assert.ok(finite(c) && closed(c));
  assert.ok(near(c.getHeight(), 0.5));
  assert.ok(nearPoint(c.getCenter(), [0, 0, 0]));
  assert.equal(c.fillColor.toHex(), Color.parse(GREEN).toHex());
  assert.equal(c.fillOpacity, 1);
  assert.equal(c.strokeWidth, 0);
  // The long arm rises to the right: the top-most corner is right of the bottom-most one.
  const v = c.getVertices();
  const top = v.reduce((a, b) => (b[1] > a[1] ? b : a)), bottom = v.reduce((a, b) => (b[1] < a[1] ? b : a));
  assert.ok(top[0] > bottom[0] && bottom[0] < 0);
});

test("Exmark is a filled red cross as wide as it is high; height, point and color are configurable", () => {
  const x = new Exmark();
  assert.equal(x.getVertices().length, 12);
  assert.ok(finite(x) && closed(x));
  assert.ok(near(x.getHeight(), 0.5) && near(x.getWidth(), 0.5));
  assert.equal(x.fillColor.toHex(), Color.parse(RED).toHex());
  const big = new Exmark({ height: 2, point: [3, -1, 0], color: "#00FF00" });
  assert.ok(near(big.getHeight(), 2));
  assert.ok(nearPoint(big.getCenter(), [3, -1, 0]));
  assert.equal(big.fillColor.toHex(), Color.parse("#00FF00").toHex());
});

test("SpeechBubble: a 3 by 2 body at the origin with the tail below it, on the left by default and mirrored for RIGHT", () => {
  const b = new SpeechBubble();
  assert.ok(b instanceof Bubble && finite(b) && closed(b));
  assert.equal(b.getSubpaths().length, 1);
  assert.ok(nearPoint(b.getBodyCenter(), [0, 0, 0]));
  const o = outline(b);
  assert.ok(near(o.right - o.left, 3) && near(o.top, 1));
  const tip = b.getTip();
  assert.ok(near(tip[1], -1.6) && near(o.bottom, -1.6), `tip ${tip}`);
  assert.ok(tip[0] < 0, "tail on the left");
  const r = new SpeechBubble({ direction: RIGHT });
  assert.ok(nearPoint(r.getTip(), [-tip[0], tip[1], 0]));
  assert.equal(new SpeechBubble({ direction: LEFT }).directionSign, -1);
  assert.equal(r.directionSign, 1);
  assert.ok(near(new SpeechBubble({ tailHeight: 1.5 }).getTip()[1], -2.5));
  // Square corners: still a closed, finite outline.
  const square = new SpeechBubble({ cornerRadius: 0, width: 2, height: 1 });
  assert.ok(finite(square) && closed(square));
});

test("a bubble's tip and body center follow shift, scale, rotate and copy", () => {
  for (const make of [() => new SpeechBubble(), () => new ThoughtBubble()]) {
    const b = make();
    const tip = b.getTip();
    b.shift([2, 1, 0]);
    assert.ok(nearPoint(b.getTip(), [tip[0] + 2, tip[1] + 1, 0]));
    assert.ok(nearPoint(b.getBodyCenter(), [2, 1, 0]));
    b.scale(2, { aboutPoint: [2, 1, 0] });
    assert.ok(nearPoint(b.getTip(), [2 + 2 * tip[0], 1 + 2 * tip[1], 0]));
    const c = b.copy();
    assert.ok(nearPoint(c.getTip(), b.getTip()));
    c.shift([5, 0, 0]);
    assert.ok(near(c.getTip()[0] - b.getTip()[0], 5), "the copy moves alone");
    b.moveTipTo([-1, -1, 0]);
    assert.ok(nearPoint(b.getTip(), [-1, -1, 0]));
  }
});

test("bubble content: the body is fitted around it, it is centered in the body, added, and copied with the bubble", () => {
  for (const Kind of [SpeechBubble, ThoughtBubble]) {
    const content = new Square({ sideLength: 1 }).stretch(3, 0); // 3 wide, 1 high
    const b = new Kind({ content, buff: 0.25, point: [1, 2, 0] });
    assert.equal(b.content, content);
    assert.ok(b.submobjects.includes(content));
    assert.ok(nearPoint(content.getCenter(), [1, 2, 0]));
    assert.ok(nearPoint(b.getBodyCenter(), [1, 2, 0]));
    const o = outline(b);
    assert.ok(o.left <= 1 - 1.5 - 0.25 + 1e-6 && o.right >= 1 + 1.5 + 0.25 - 1e-6, `${Kind.name} is wide enough: ${o.left}..${o.right}`);
    assert.ok(o.top >= 2 + 0.5 + 0.25 - 1e-6, `${Kind.name} is tall enough`);
    assert.ok(b.getTip()[1] < 2 - 0.5 - 0.25, "the tip is below the content");
    // The content moves with the bubble, and a copy gets its own.
    b.shift([1, 0, 0]);
    assert.ok(nearPoint(content.getCenter(), [2, 2, 0]));
    const c = b.copy();
    assert.ok(c.content && c.content !== content && c.submobjects.includes(c.content));
    // New content replaces the old.
    const next = new Square({ sideLength: 0.5 });
    b.addContent(next);
    assert.equal(b.content, next);
    assert.ok(!b.submobjects.includes(content) && nearPoint(next.getCenter(), b.getBodyCenter()));
  }
  // An explicit size wins over the fitted one.
  const fixed = new SpeechBubble({ content: new Square({ sideLength: 1 }), width: 5, height: 3 });
  const o = outline(fixed);
  assert.ok(near(o.right - o.left, 5) && near(o.top, 1.5));
});

test("pinTo puts the tip on a point, or on the speaker's upper corner away from the tail", () => {
  const speaker = new Square({ sideLength: 2 }).shift([-3, -1, 0]);
  const left = new SpeechBubble().pinTo(speaker);
  assert.ok(nearPoint(left.getTip(), [-2, 0, 0]), `tail on the left: upper right corner, got ${left.getTip()}`);
  assert.ok(left.getBodyCenter()[0] > -2 && left.getBodyCenter()[1] > 0, "the bubble sits up and to the right");
  const right = new ThoughtBubble({ direction: RIGHT }).pinTo(speaker);
  assert.ok(nearPoint(right.getTip(), [-4, 0, 0]));
  assert.ok(nearPoint(new SpeechBubble().pinTo([1, 1, 0]).getTip(), [1, 1, 0]));
});

test("ThoughtBubble: a cloud of bumps plus three shrinking circles, the last one at the tip", () => {
  const b = new ThoughtBubble();
  assert.ok(finite(b) && closed(b));
  const [cloud, ...trail] = b.getSubpaths();
  assert.equal(trail.length, 3);
  assert.equal((cloud.length - 1) / 3, 9, "one curve per bump");
  assert.equal((new ThoughtBubble({ bumps: 12 }).getSubpaths()[0].length - 1) / 3, 12);
  const width = (sp: number[][]) => Math.max(...sp.map((p) => p[0])) - Math.min(...sp.map((p) => p[0]));
  const bottom = (sp: number[][]) => Math.min(...sp.map((p) => p[1]));
  assert.ok(width(trail[0]) > width(trail[1]) && width(trail[1]) > width(trail[2]));
  assert.ok(bottom(trail[0]) > bottom(trail[1]) && bottom(trail[1]) > bottom(trail[2]));
  assert.ok(bottom(cloud) > Math.max(...trail[0].map((p) => p[1])), "the trail starts below the cloud");
  const last = trail[2];
  const center = [(Math.min(...last.map((p) => p[0])) + Math.max(...last.map((p) => p[0]))) / 2, (bottom(last) + Math.max(...last.map((p) => p[1]))) / 2, 0];
  assert.ok(nearPoint(b.getTip(), center));
  assert.ok(b.getTip()[0] < 0 && new ThoughtBubble({ direction: RIGHT }).getTip()[0] > 0);
  // Default style, shared with SpeechBubble: white outline over a translucent dark fill.
  assert.equal(b.strokeWidth, 3);
  assert.equal(b.fillOpacity, 0.8);
  assert.equal(new ThoughtBubble({ fillOpacity: 0.2, strokeWidth: 1 }).fillOpacity, 0.2);
});
