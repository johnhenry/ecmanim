// registerFont (#137, slice 1): a family-name registry for vector text, and in
// Node the same family queued for the canvas so raster text matches.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import opentype from "opentype.js";
import { Text } from "../src/mobject/text/Text.ts";
import { VText, registerFont as registerVectorFont, registerFontSync as registerVectorFontSync, getRegisteredFont, unregisterFont } from "../src/mobject/vectorized_text.ts";
import { VectorDecimalNumber } from "../src/mobject/vector_value_tracker.ts";
import {
  loadVectorFont, resolveFontPath, registerFont, registerFontSync, registeredFontEntries, restoreRegisteredFonts,
  applyRegisteredFonts, autoRegisterFonts,
} from "../src/renderer/fonts-node.ts";

before(async () => { await loadVectorFont(); });

// A tiny synthetic font: every "A" is a plain box, unlike any system font.
function boxFontBytes(): ArrayBuffer {
  const notdef = new opentype.Glyph({ name: ".notdef", unicode: 0, advanceWidth: 650, path: new opentype.Path() });
  const box = (w: number) => { const p = new opentype.Path(); p.moveTo(0, 0); p.lineTo(0, 700); p.lineTo(w, 700); p.lineTo(w, 0); p.close(); return p; };
  const glyphs = [notdef];
  for (const ch of "A1.") glyphs.push(new opentype.Glyph({ name: `g${ch.charCodeAt(0)}`, unicode: ch.charCodeAt(0), advanceWidth: 600, path: box(500) }));
  const font = new opentype.Font({ familyName: "EcmBox", styleName: "Regular", unitsPerEm: 1000, ascender: 800, descender: -200, glyphs });
  return font.toArrayBuffer();
}

const pts = (m: any): number[][][] => m.getFamily().filter((x: any) => x.points?.length).map((x: any) => x.points.map((p: number[]) => [...p]));

test("an unregistered family name renders exactly as before (the default font)", () => {
  const plain = pts(new Text("Ag"));
  assert.deepEqual(pts(new Text("Ag", { font: "No Such Family 137" })), plain);
  assert.deepEqual(pts(new Text("Ag", { font: "sans-serif" })), plain);
  assert.equal(new Text("Ag", { font: "No Such Family 137" }).fontFamily, "No Such Family 137");
  assert.equal(getRegisteredFont("No Such Family 137"), undefined);
});

test("registerFont (core): a registered family changes the glyph outlines of Text, VText and VectorDecimalNumber", async () => {
  const before = pts(new Text("A"));
  const font = await registerVectorFont(boxFontBytes(), "Ecm Box");
  assert.equal(getRegisteredFont("ecm box"), font, "lookup is case-insensitive");
  const boxed = pts(new Text("A", { font: "Ecm Box" }));
  assert.notDeepEqual(boxed, before);
  // The box glyph is 4 straight edges; the system "A" has more outline than that.
  assert.ok(boxed[0].length < before[0].length, `box ${boxed[0].length} points vs ${before[0].length}`);
  assert.deepEqual(pts(new Text("A", { font: "ECM BOX" })), boxed);
  assert.deepEqual(pts(new Text("A")), before, "text without a font option is unaffected");

  assert.notDeepEqual(pts(new VText("A", { font: "Ecm Box" })), pts(new VText("A")));
  assert.notDeepEqual(pts(new VectorDecimalNumber(1, { font: "Ecm Box", numDecimalPlaces: 0 })), pts(new VectorDecimalNumber(1, { numDecimalPlaces: 0 })));

  assert.equal(unregisterFont("Ecm Box"), true);
  assert.equal(unregisterFont("Ecm Box"), false);
  assert.deepEqual(pts(new Text("A", { font: "Ecm Box" })), before, "after unregistering the name falls back again");
});

test("registerFontSync (core) takes a parsed font and validates its arguments", () => {
  const font = opentype.parse(boxFontBytes());
  assert.equal(registerVectorFontSync(font, "Ecm Sync"), font);
  assert.equal(getRegisteredFont("Ecm Sync"), font);
  assert.throws(() => registerVectorFontSync(font, ""), /family must be a non-empty string/);
  assert.throws(() => registerVectorFontSync("/some/path.ttf" as any, "X"), /parsed opentype\.js font/);
  unregisterFont("Ecm Sync");
});

test("registerFont (Node): reads a path, registers vector outlines and queues the canvas registration", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ecm-font-"));
  const path = join(dir, "EcmBox.otf");
  writeFileSync(path, Buffer.from(boxFontBytes()));
  const before = pts(new Text("A"));
  await registerFont(path, "Ecm Node Box");
  assert.notDeepEqual(pts(new Text("A", { font: "Ecm Node Box" })), before);

  const entry = registeredFontEntries().find((e) => e.family === "Ecm Node Box");
  assert.ok(entry && entry.path === path, "queued by path");

  // Applied once per GlobalFonts object, where the canvas is set up.
  const calls: any[] = [];
  const fake = { registerFromPath: (p: string, n: string) => calls.push(["path", p, n]), register: (_b: any, n: string) => calls.push(["bytes", n]) };
  assert.ok(applyRegisteredFonts(fake) >= 1);
  assert.ok(calls.some((c) => c[0] === "path" && c[1] === path && c[2] === "Ecm Node Box"));
  assert.equal(applyRegisteredFonts(fake), 0, "not registered twice with the same GlobalFonts");

  // Bytes are queued as bytes; registering a family again replaces its entry.
  registerFontSync(new Uint8Array(boxFontBytes()), "Ecm Node Box");
  const again = registeredFontEntries().filter((e) => e.family === "Ecm Node Box");
  assert.equal(again.length, 1);
  assert.ok(again[0].bytes instanceof Uint8Array && !again[0].path);
  assert.equal(applyRegisteredFonts(fake), 1);
  assert.deepEqual(calls.at(-1), ["bytes", "Ecm Node Box"]);

  assert.throws(() => registerFontSync(join(dir, "missing.ttf"), "X"), /font file not found/);
  await assert.rejects(() => registerFont(path, ""), /family must be a non-empty string/);
  unregisterFont("Ecm Node Box");
});

test("registerFont (Node): the real canvas knows the family after its fonts are set up", async (t) => {
  const sys = resolveFontPath();
  if (!sys) return t.skip("no system font file to register");
  const { GlobalFonts } = await import("@napi-rs/canvas");
  assert.equal(GlobalFonts.has("Ecm Canvas Family 137"), false);
  registerFontSync(sys, "Ecm Canvas Family 137");
  autoRegisterFonts(GlobalFonts); // what render(), frame seekers, workers and the CLI call
  assert.equal(GlobalFonts.has("Ecm Canvas Family 137"), true);
  unregisterFont("Ecm Canvas Family 137");
});

test("restoreRegisteredFonts re-creates another thread's registrations (parallel workers)", () => {
  const entries = [{ family: "Ecm Restored", bytes: new Uint8Array(boxFontBytes()) }, { family: "Ecm Broken", path: "/no/such/font.ttf" }];
  restoreRegisteredFonts(structuredClone(entries));
  assert.ok(getRegisteredFont("Ecm Restored"));
  assert.equal(getRegisteredFont("Ecm Broken"), undefined);
  assert.ok(registeredFontEntries().some((e) => e.family === "Ecm Restored"));
  unregisterFont("Ecm Restored");
});
