// Explainer icons made of parts (#165), the bubble follow-ups, and ClockPassesTime.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Clock, ClockPassesTime, Color, Dartboard, DieFace, GREEN_E, GREY_B, GREY_E, Laptop, Lightbulb, Piano, RED_E, RIGHT,
  Scene, Speedometer, SpeechBubble, Square, ThoughtBubble, VMobject, VideoIcon, WHITE,
} from "../src/index.ts";
import type { Bubble, Mobject } from "../src/index.ts";

const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearPoint = (a: number[], b: number[], eps = 1e-6) => a.every((v, i) => near(v, b[i], eps));
const hex = (m: any) => m.fillColor.toHex();
const color = (c: string) => Color.parse(c).toHex();
const allFinite = (m: Mobject) => m.getFamily().every((f) => f.points.every((p) => p.every(Number.isFinite)));
const angle = (hand: any) => { const [a, b] = [hand.points[0], hand.points.at(-1)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };

// ---- bubbles -----------------------------------------------------------------------------------------------------------

test("resizeToContent fits the body to new content, larger or smaller, and keeps the tip where it was", () => {
  for (const Kind of [SpeechBubble, ThoughtBubble]) {
    const make = (side: number): Bubble => new Kind({ content: new Square({ sideLength: side }), buff: 0.2 });
    const b = make(1).pinTo([2, -1, 0]);
    for (const side of [3, 0.7]) {
      b.addContent(new Square({ sideLength: side }), { resize: true });
      const fresh = make(side);
      const width = (m: Bubble) => { const xs = m.points.map((p) => p[0]); return Math.max(...xs) - Math.min(...xs); };
      assert.ok(near(width(b), width(fresh)), `${Kind.name} ${side}: as wide as one built for it`);
      assert.equal(b.points.length, fresh.points.length);
      assert.equal(b.subpathStarts.length, fresh.subpathStarts.length);
      assert.ok(nearPoint(b.getTip(), [2, -1, 0]), `tip ${b.getTip()}`);
      assert.ok(nearPoint(b.content!.getCenter(), b.getBodyCenter()));
      assert.equal(b.submobjects.length, 1);
    }
    b.resizeToContent(1);
    const roomy = new Kind({ content: new Square({ sideLength: 0.7 }), buff: 1 });
    assert.ok(near(b.getHeight(), roomy.getHeight()), "a new buff");
  }
  const empty = new SpeechBubble();
  const before = JSON.stringify(empty.points);
  assert.equal(JSON.stringify(empty.resizeToContent().points), before, "no content, no change");
});

test("addContent without resize keeps the body, as before", () => {
  const b = new SpeechBubble();
  const before = JSON.stringify(b.points);
  b.addContent(new Square({ sideLength: 5 }));
  assert.equal(JSON.stringify(b.points), before);
});

test("pinTo autoFlip mirrors the bubble, not its content, for a speaker in the half the tail is not on", () => {
  for (const Kind of [SpeechBubble, ThoughtBubble]) {
    const content = new Square({ sideLength: 0.5 });
    const b: Bubble = new Kind({ content });
    const contentBefore = content.points.map((p) => p[0] - content.getCenter()[0]);
    const speaker = new Square({ sideLength: 2 }).shift([4, 0, 0]);
    b.pinTo(speaker, { autoFlip: true });
    assert.equal(b.directionSign, 1);
    assert.ok(nearPoint(b.getTip(), [3, 1, 0]), "its upper left corner");
    assert.ok(b.getBodyCenter()[0] < b.getTip()[0], "and the body leans back over the frame");
    const mirrored = new Kind({ content: new Square({ sideLength: 0.5 }), direction: RIGHT }).pinTo(speaker);
    assert.ok(nearPoint(b.getBodyCenter(), mirrored.getBodyCenter()), "where one built with direction RIGHT is");
    content.points.forEach((p, i) => assert.ok(near(p[0] - content.getCenter()[0], contentBefore[i])));
    b.pinTo([-3, 0, 0], { autoFlip: true });
    assert.equal(b.directionSign, -1, "and back");
    b.pinTo([0, 0, 0], { autoFlip: true });
    assert.equal(b.directionSign, -1, "in the middle nothing turns");
    assert.equal(new Kind().pinTo(speaker).directionSign, -1, "without the option nothing turns");
  }
});

test("a mirrored bubble has a cache key of its own: its center and point count are the same", () => {
  const key = (direction: number[]) => {
    const s = new Scene({ fps: 30 });
    s.add(new SpeechBubble({ direction }));
    return (s as any)._sceneContentFingerprint();
  };
  assert.notEqual(key([-1, 0, 0]), key([1, 0, 0]));
  // An outline replaced by one with fewer points has no tip to read, and must not throw.
  const b = new SpeechBubble();
  b.points = b.points.slice(0, 4);
  assert.equal(b._fingerprintExtra(), "");
});

// ---- the icons --------------------------------------------------------------------------------------------------------

test("DieFace: 1 to 6 pips inside a rounded square; anything else is refused", () => {
  for (let n = 1; n <= 6; n++) {
    const die = new DieFace(n, { point: [2, 1, 0] });
    assert.equal(die.value, n);
    assert.equal(die.dots.submobjects.length, n);
    assert.ok(nearPoint(die.getCenter(), [2, 1, 0]) && near(die.getWidth(), 1) && near(die.getHeight(), 1));
    assert.ok(nearPoint(die.dots.getCenter(), [2, 1, 0]), "the pips are balanced");
    for (const d of die.dots.submobjects) assert.ok(Math.max(...d.getCenter().map((v, i) => Math.abs(v - [2, 1, 0][i]))) <= 0.25 + 1e-9);
  }
  for (const bad of [0, 7, 2.5, NaN]) assert.throws(() => new DieFace(bad), /whole number from 1 to 6/);
  const big = new DieFace(6, { sideLength: 2, dotColor: "#ff0000", fillColor: "#0000ff", cornerRadius: 0 });
  assert.ok(near(big.getWidth(), 2));
  assert.equal(hex(big.dots.submobjects[0]), color("#ff0000"));
  assert.equal(hex(big.face), color("#0000ff"));
});

test("Clock: both hands at 12, twelve ticks, the quarter ones twice as long", () => {
  const c = new Clock({ point: [1, 2, 0] });
  assert.ok(nearPoint(c.getCenter(), [1, 2, 0]) && near(c.getWidth(), 2));
  assert.equal(c.ticks.submobjects.length, 12);
  const len = c.ticks.submobjects.map((t) => Math.hypot(t.getWidth(), t.getHeight()));
  len.forEach((l, i) => assert.ok(near(l, i % 3 === 0 ? 0.2 : 0.1), `tick ${i}: ${l}`));
  assert.ok(near(angle(c.hourHand), Math.PI / 2) && near(angle(c.minuteHand), Math.PI / 2));
  assert.ok(near(c.hourHand.getHeight(), 0.3) && near(c.minuteHand.getHeight(), 0.6));
  const copy = c.copy();
  assert.ok(copy.hourHand !== c.hourHand && copy.submobjects.includes(copy.hourHand));
});

test("ClockPassesTime turns the hands clockwise about the clock, wherever it is when the animation starts", async () => {
  const s = new Scene({ fps: 10 });
  const c = new Clock();
  s.add(c);
  const anim = new ClockPassesTime(c, { hoursPassed: 3.25, runTime: 1 });
  assert.equal(new ClockPassesTime(c).runTime, 5);
  c.shift([3, 1, 0]); // after the animation was written
  const half: number[] = [];
  s.frameHandler = async () => { half.push(angle(c.hourHand)); };
  await s.play(anim);
  // 3:15. The minute hand points right, the hour hand a little past it.
  assert.ok(near(Math.cos(angle(c.minuteHand)), 1), `minute hand ${angle(c.minuteHand)}`);
  assert.ok(near(angle(c.hourHand), Math.PI / 2 - (3.25 * Math.PI) / 6));
  assert.ok(nearPoint(c.hourHand.points[0], [3, 1, 0]) && nearPoint(c.minuteHand.points[0], [3, 1, 0]));
  assert.equal(s.mobjects.length, 1, "the hands are not added on their own");
  assert.ok(half.length === 10 && half.every((a, i) => i === 0 || a < half[i - 1]), "steadily clockwise");
  assert.throws(() => new ClockPassesTime(c, { hoursPassed: NaN }), /must be a number/);
});

test("ClockPassesTime: the hours and the rate function are part of the cache key", async () => {
  const key = async (config: any) => {
    const s = new Scene({ fps: 10 });
    const c = new Clock();
    s.add(c);
    let hash = "";
    s.onSegment = (r: any) => { hash = r.hash; return undefined; };
    await s.play(new ClockPassesTime(c, { runTime: 0.2, ...config }));
    return hash;
  };
  assert.equal(await key({ hoursPassed: 3 }), await key({ hoursPassed: 3 }));
  assert.notEqual(await key({ hoursPassed: 3 }), await key({ hoursPassed: 6 }));
  assert.notEqual(await key({ hoursPassed: 3 }), await key({ hoursPassed: 3, rateFunc: (t: number) => t * t }));
});

test("Speedometer: labelled ticks, and a needle that follows the numbers through shift, scale, rotate and flip", () => {
  const s = new Speedometer();
  assert.deepEqual(s.labels.submobjects.map((l: any) => l.getValue()), [0, 10, 20, 30, 40, 50, 60, 70]);
  assert.equal(s.ticks.submobjects.length, 8);
  const pointsAt = (velocity: number) => {
    s.moveNeedleToVelocity(velocity);
    const c = s.getDialCenter(), tip = s.getNeedleTip(), tick = s.ticks.submobjects[velocity / 10].points.at(-1)!;
    const a = [tip[0] - c[0], tip[1] - c[1]], b = [tick[0] - c[0], tick[1] - c[1]];
    return near((a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b)), 1);
  };
  assert.ok(near(s.getNeedleAngle(), Math.atan2(Math.sin((7 * Math.PI) / 6), Math.cos((7 * Math.PI) / 6))), "starts at 0");
  s.moveNeedleToVelocity(35);
  assert.ok(near(s.getNeedleAngle(), Math.PI / 2), "half of 70 is straight up");
  assert.ok(near(s.rotateNeedle(-0.2).getNeedleAngle(), Math.PI / 2 - 0.2));
  const steps: Array<() => unknown> = [() => {}, () => s.shift([2, 1, 0]), () => s.scale(1.7), () => s.rotate(0.8), () => s.flip()];
  for (const change of steps) {
    change();
    for (const v of [70, 0, 30]) assert.ok(pointsAt(v), `${change} ${v}`);
  }
  assert.ok(nearPoint(new Speedometer({ point: [3, 2, 0] }).getDialCenter(), [3, 2, 0]));
  assert.throws(() => new Speedometer({ numTicks: 1 }), /numTicks/);
  assert.throws(() => new Speedometer({ arcAngle: 0 }), /arcAngle/);
  const full = new Speedometer({ arcAngle: 2 * Math.PI, numTicks: 5 }).moveNeedleToVelocity(10);
  assert.ok(near(full.getNeedleAngle(), Math.PI), `a quarter of a full dial that starts at the bottom: ${full.getNeedleAngle()}`);
});

test("VideoIcon and Lightbulb are one closed path each, sized and placed as asked", () => {
  const v = new VideoIcon({ width: 3, point: [1, 1, 0] });
  assert.ok(near(v.getWidth(), 3) && near(v.getHeight(), 2) && nearPoint(v.getCenter(), [1, 1, 0]));
  const [screen, play] = v.getSubpaths();
  const area = (sp: number[][]) => sp.reduce((sum, p, i) => { const q = sp[(i + 1) % sp.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
  assert.ok(area(screen) * area(play) < 0, "the triangle winds the other way, so it is a hole under either fill rule");
  const b = new Lightbulb({ height: 2, point: [-1, 0, 0] });
  assert.ok(near(b.getHeight(), 2) && nearPoint(b.getCenter(), [-1, 0, 0]));
  assert.equal(b.fillOpacity, 0);
  assert.equal(b.getSubpaths().length, 4);
  for (const m of [v, b] as VMobject[]) assert.ok(allFinite(m) && m.getSubpaths().every((sp) => nearPoint(sp[0], sp.at(-1)!)));
});

test("Laptop: the screen lies inside the lid, the keys inside the deck, at any width", () => {
  for (const width of [3, 1]) {
    const l = new Laptop({ width, point: [1, -1, 0] });
    assert.ok(near(l.getWidth(), width) && nearPoint(l.getCenter(), [1, -1, 0]) && allFinite(l));
    const inside = (a: Mobject, b: Mobject) => {
      const p = a.getBoundingBox(), q = b.getBoundingBox();
      return p.min[0] > q.min[0] && p.max[0] < q.max[0] && p.min[1] > q.min[1] && p.max[1] < q.max[1];
    };
    assert.ok(inside(l.screen, l.screenPlate) && inside(l.keyboard, l.deck));
    assert.deepEqual(l.keyboard.submobjects.map((r) => r.submobjects.length), [12, 11, 12, 11]);
  }
});

test("Dartboard: three rings of alternating sectors and a red bullseye on green", () => {
  const d = new Dartboard({ radius: 2, point: [1, 0, 0] });
  assert.ok(near(d.getWidth(), 4, 2e-2) && nearPoint(d.getCenter(), [1, 0, 0], 1e-2) && allFinite(d));
  assert.deepEqual(d.segments.submobjects.map((r) => r.submobjects.length), [20, 20, 20]);
  assert.deepEqual(d.segments.submobjects.map((r) => [hex(r.submobjects[0]), hex(r.submobjects[1])]), [
    [color(GREY_B), color(GREY_E)], [color(GREEN_E), color(RED_E)], [color(GREEN_E), color(RED_E)],
  ]);
  assert.equal(hex(d.bullseye), color(RED_E));
  assert.throws(() => new Dartboard({ nSectors: 7 }), /even/);
  assert.throws(() => new Dartboard({ radius: 0 }), /radius/);
});

test("Piano: 88 keys from left to right, white ones cut out around the black ones", () => {
  const p = new Piano();
  assert.deepEqual([p.whiteKeys.length, p.blackKeys.length, p.submobjects.length], [52, 36, 88]);
  assert.ok(near(p.getWidth(), 13) && nearPoint(p.getCenter(), [0, 0, 0]));
  const xs = p.submobjects.map((k) => k.getCenter()[0]);
  assert.ok(xs.every((x, i) => i === 0 || x > xs[i - 1]), "sorted");
  assert.equal(hex(p.whiteKeys[0]), color(WHITE));
  // A A# B C: the third white key (C) has no black key on its left.
  assert.deepEqual(p.submobjects.slice(0, 4).map((k: any) => (p.blackKeys.includes(k) ? "b" : "w")).join(""), "wbww");
  assert.equal(p.submobjects[39], p.whiteKeys[23], "middle C: the 40th key, the 24th white one");
  // No white key reaches under a black one.
  for (const b of p.blackKeys) {
    const box = b.getBoundingBox();
    for (const w of p.whiteKeys) for (const [x, y] of w.points) {
      assert.ok(!(x > box.min[0] && x < box.max[0] && y > box.min[1] && y < box.max[1]));
    }
  }
  const octave = new Piano({ nWhiteKeys: 7, blackPattern: [0, 1, 3, 4, 5], totalWidth: 2 });
  assert.deepEqual([octave.blackKeys.length, octave.submobjects.length], [5, 12]);
  assert.equal(new Piano({ nWhiteKeys: 1 }).submobjects.length, 1);
  assert.throws(() => new Piano({ blackKeyDims: [0.2, 0.5] }), /narrower and shorter/);
  assert.throws(() => new Piano({ nWhiteKeys: 0 }), /nWhiteKeys/);
});
