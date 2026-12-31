// #177: property tests for colours (src/core/color.ts).

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { check, unit } from "./_strategies.ts";
import { Color, averageColor, colorGradient, interpolateColorByHsl, invertColor } from "../src/core/color.ts";

const color = () => fc.tuple(unit(), unit(), unit(), unit()).map(([r, g, b, a]) => new Color(r, g, b, a));
const byte = () => fc.integer({ min: 0, max: 255 });
const channels = (c: Color) => [c.r, c.g, c.b, c.a];
const near = (a: Color, b: Color, eps = 1e-9) => assert.ok(channels(a).every((v, i) => Math.abs(v - channels(b)[i]) <= eps), `${channels(a)} is not ${channels(b)}`);
const inside = (c: Color) => assert.ok(channels(c).every((v) => v >= -1e-12 && v <= 1 + 1e-12), `${channels(c)}`);

test("a colour in whole bytes comes back from hex, integer, css and bytes", async () => {
  await check(fc.property(byte(), byte(), byte(), byte(), (r, g, b, a) => {
    const c = Color.fromIntRgba([r, g, b, a]);
    assert.deepEqual(c.toIntRgba(), [r, g, b, a]);
    near(Color.parse(c.toHex(true)), c);
    near(Color.parse(c.toHex().toUpperCase()), c.withAlpha(1));
    near(Color.parse(c.toRGBAString()), c);
    assert.equal(c.toInteger(), r * 65536 + g * 256 + b);
    assert.equal(Color.fromHex(c.toInteger().toString(16).padStart(6, "0")).toHex(), c.toHex());
  }));
});

test("the short hex forms are the long ones with each digit twice", async () => {
  await check(fc.property(fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 3, maxLength: 4 }), (digits) => {
    const hex = digits.map((d) => d.toString(16));
    near(Color.parse(`#${hex.join("")}`), Color.parse(`#${hex.map((d) => d + d).join("")}`));
  }));
});

test("HSV and HSL give the colour back, and stay in [0, 1]", async () => {
  await check(fc.property(color(), (c) => {
    const hsv = c.toHsv(), hsl = c.toHsl();
    for (const v of [...hsv, ...hsl]) assert.ok(v >= 0 && v <= 1 + 1e-12, `${hsv} ${hsl}`);
    near(Color.fromHsv(...hsv, c.a), c, 1e-6);
    near(Color.fromHsl(...hsl, c.a), c, 1e-6);
  }));
});

test("the hue wraps, and every HSV and HSL value is a colour", async () => {
  await check(fc.property(unit(), unit(), unit(), fc.integer({ min: -3, max: 3 }), (h, s, v, turns) => {
    inside(Color.fromHsv(h, s, v));
    inside(Color.fromHsl(h, s, v));
    near(Color.fromHsv(h + turns, s, v), Color.fromHsv(h, s, v), 1e-9);
    near(Color.fromHsl(h + turns, s, v), Color.fromHsl(h, s, v), 1e-9);
  }));
});

test("lerp: the ends, between them, and the same from the other side", async () => {
  await check(fc.property(color(), color(), unit(), (a, b, t) => {
    near(Color.lerp(a, b, 0), a);
    near(Color.lerp(a, b, 1), b);
    const c = Color.lerp(a, b, t);
    channels(c).forEach((v, i) => {
      const [x, y] = [channels(a)[i], channels(b)[i]];
      assert.ok(v >= Math.min(x, y) - 1e-12 && v <= Math.max(x, y) + 1e-12);
    });
    near(c, Color.lerp(b, a, 1 - t));
    near(interpolateColorByHsl(a, b, 0), a, 1e-6);
    near(interpolateColorByHsl(a, b, 1), b, 1e-6);
    inside(interpolateColorByHsl(a, b, t));
  }));
});

test("lighter goes to white and darker to black, and neither goes back", async () => {
  await check(fc.property(color(), unit(), (c, amount) => {
    const light = c.lighter(amount), dark = c.darker(amount);
    for (const i of [0, 1, 2]) {
      assert.ok(channels(light)[i] >= channels(c)[i] - 1e-12);
      assert.ok(channels(dark)[i] <= channels(c)[i] + 1e-12);
    }
    near(c.lighter(1), new Color(1, 1, 1, c.a));
    near(c.darker(1), new Color(0, 0, 0, c.a));
    assert.ok(Math.abs(light.a - c.a) < 1e-12 && Math.abs(dark.a - c.a) < 1e-12, "alpha is kept");
  }));
});

test("a gradient has the length asked for, the ends given, and each given colour when the steps fit", async () => {
  await check(fc.property(fc.array(color(), { minLength: 1, maxLength: 6 }), fc.integer({ min: 1, max: 40 }), (stops, length) => {
    const g = colorGradient(stops, length);
    assert.equal(g.length, length);
    near(g[0], stops[0]);
    if (length > 1) near(g[length - 1], stops[stops.length - 1]);
    g.forEach(inside);
    if (stops.length > 1) {
      const per = 4, fitting = colorGradient(stops, (stops.length - 1) * per + 1);
      stops.forEach((c, i) => near(fitting[i * per], c, 1e-9));
    }
  }));
});

test("inverting twice gives the colour back, and the average lies between the colours in any order", async () => {
  await check(fc.property(fc.array(color(), { minLength: 1, maxLength: 6 }), (all) => {
    for (const c of all) {
      near(c.invert().invert(), c);
      near(c.invert(true).invert(true), c);
      near(invertColor(c), c.invert());
    }
    const mean = averageColor(...all);
    inside(mean);
    near(averageColor(...[...all].reverse()), mean);
    near(averageColor(all[0], all[0]), all[0]);
  }));
});
