// docs/colors-and-constants.md lists values; each must be the exported one, and each colour must be listed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as M from "../src/index.ts";

const text = readFileSync(new URL("../docs/colors-and-constants.md", import.meta.url), "utf8");
const all = M as Record<string, any>;
const names = (cell: string) => [...cell.matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map((m) => m[1]);
const HEX = /^#[0-9A-F]{6}$/;

test("the colour tables hold every colour constant, with its value", () => {
  const listed = new Map<string, string>();
  for (const [, name, hex] of text.matchAll(/`([A-Z]+_[A-E])` `(#[0-9A-F]{6})`/g)) listed.set(name, hex);
  for (const [, cell, hex] of text.matchAll(/^\| ([^|]+) \| `(#[0-9A-F]{6})` \|$/gm)) for (const n of names(cell)) listed.set(n, hex);
  for (const [name, hex] of listed) assert.equal(all[name], hex, name);
  // Said in words: a family's bare name is its _C shade, and GREY is GRAY.
  for (const family of ["BLUE", "TEAL", "GREEN", "YELLOW", "GOLD", "RED", "MAROON", "PURPLE", "GRAY"]) {
    assert.equal(all[family], all[`${family}_C`], family);
    listed.set(family, all[family]);
  }
  for (const shade of ["", "_A", "_B", "_C", "_D", "_E"]) {
    assert.equal(all[`GREY${shade}`], all[`GRAY${shade}`]);
    listed.set(`GREY${shade}`, all[`GREY${shade}`]);
  }
  const exported = Object.keys(all).filter((n) => typeof all[n] === "string" && HEX.test(all[n]));
  assert.deepEqual(exported.filter((n) => !listed.has(n)), []);
});

test("the constants, palette sizes and quality presets are as listed", () => {
  const round = (v: any): any => (Array.isArray(v) ? v.map(round) : Math.round(v * 1000) / 1000);
  let checked = 0;
  for (const line of text.split("\n")) {
    const [, first, second] = line.split("|").map((c) => c.trim());
    if (!first || !second) continue;
    const values = [...second.matchAll(/`(\[[-\d., ]+\]|-?\d[\d.e-]*)`/g)].map((m) => JSON.parse(m[1]));
    const constants = names(first);
    if (!values.length || !constants.length) continue;
    constants.forEach((n, i) => {
      if (n === "EPSILON") assert.equal(all[n], values[0]);
      else assert.deepEqual(round(all[n]), values[i], n);
      checked++;
    });
  }
  assert.ok(checked >= 30, `${checked} constants checked`);
  for (const [, name, count] of text.matchAll(/^\| `([A-Z0-9]+)` \| (\d+) \|/gm)) assert.equal(Object.keys(all[name]).length, Number(count), name);
  const presets = Object.fromEntries([...text.matchAll(/^\| `(\w+)`[^|]*\| (\d+) x (\d+) \| (\d+) \|/gm)]
    .map(([, name, w, h, fps]) => [name, { pixelWidth: +w, pixelHeight: +h, fps: +fps }]));
  assert.deepEqual(presets, M.QUALITIES);
});

test("the examples give what their comments say", () => {
  assert.equal(M.Color.parse(M.BLUE_C).lighter(0.3).toHex(), "#8ad6e7");
  assert.equal(M.Color.parse("RED").toHex(), "#fc6255");
  assert.equal(M.Color.parse("red").toHex(), "#ff0000");
  assert.equal(M.Color.parse("X11_CORAL").toHex(), M.X11.CORAL.toLowerCase());
  assert.equal(M.interpolateTurbo(0.5), "#95fb51");
  assert.equal(M.makeInterpolator(["#000000", "#ff0000", "#ffffff"])(0.75), "#ff8080");
  assert.equal(M.interpolateHcl("#ff0000", "#0000ff")(0.5), "#fa0080");
  assert.equal(M.fontSizePt(M.DEFAULT_FONT_SIZE), new M.Text("a").fontSize);
  assert.deepEqual(M.colorGradient(["#000000", "#ffffff"], 3).map((c) => c.toHex()), ["#000000", "#808080", "#ffffff"]);
  // getShadedRgb: half way to white facing the light, half dark facing away.
  const shade = (z: number) => M.getShadedRgb([0.4, 0.4, 0.4], [0, 0, 0], [0, 0, z], [0, 0, 5]).map((v) => Math.round(v * 1e6) / 1e6);
  assert.deepEqual([shade(1), shade(-1)], [[0.7, 0.7, 0.7], [0.2, 0.2, 0.2]]);
});
