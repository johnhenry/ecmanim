// SVG files with many rules, clips or levels: the same drawing, and within limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/node.ts";

const svg = (body: string): any => new E.SVGMobject(`<svg viewBox="0 0 100 100">${body}</svg>`, { fidelity: "svg" });
const repeat = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i)).join("");

function warnings(run: () => void): string[] {
  const seen: string[] = [], warn = console.warn;
  console.warn = (text: string) => { seen.push(String(text)); };
  try { run(); } finally { console.warn = warn; }
  return seen;
}

test("rules apply in the order of the cascade, however an element is found", () => {
  const style = "<style>rect{fill:#111}.a{fill:#222}*{stroke:#010101}.b.a{fill:#333}#x{fill:#444}.b{stroke:#020202}g rect.c{fill:#555}rect.c{stroke:#030303}circle.a{fill:#666}</style>";
  const m = svg(`${style}<rect width="9" height="9"/><rect class="a" width="9" height="9"/><rect class="b a" width="9" height="9"/><rect class="a b" id="x" width="9" height="9"/><g><rect class="c a a" width="9" height="9"/></g>`);
  const shade = (n: number) => E.Color.parse(`#${String(n).repeat(3)}`).r;
  assert.deepEqual(m.submobjects.map((s: any) => s.fillColor.r), [1, 2, 3, 4, 5].map(shade));
  assert.deepEqual(m.submobjects.map((s: any) => Math.round(s.strokeColor.r * 255)), [1, 1, 2, 2, 3]);
});

test("many rules and many elements", () => {
  let m: any;
  assert.deepEqual(warnings(() => { m = svg(`<style>${repeat(3000, (i) => `.c${i}{fill:#${String(i).padStart(6, "0")}}`)}</style>${repeat(3000, (i) => `<rect class="c${i}" width="9" height="9"/>`)}`); }), []);
  assert.equal(m.submobjects.length, 3000);
  assert.deepEqual(m.submobjects[2999].fillColor, E.Color.parse("#002999"));
  const seen = warnings(() => { m = svg(`<style>${repeat(3000, () => "rect{fill:#fff}")}</style>${repeat(3000, () => '<rect width="9" height="9"/>')}`); });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /<style>/);
  assert.equal(m.submobjects.length, 3000);
  assert.equal(m.submobjects[0].fillColor.r, 1);
});

test("clips: a few are computed, and past the limit they are left out with one warning", () => {
  const zigzag = (n: number) => `M0 0${repeat(n, (i) => `L${(i * 37) % 97} ${(i * 53) % 89}`)}Z`;
  const clip = (d: string) => `<clipPath id="c"><path d="${d}"/></clipPath>`;
  const square = "M10 10H50V50H10Z";
  let m: any;
  assert.deepEqual(warnings(() => { m = svg(`${clip(square)}<rect width="90" height="90" clip-path="url(#c)"/><g transform="translate(5)"><rect width="90" height="90" clip-path="url(#c)"/></g><rect x="60" width="9" height="9" clip-path="url(#c)"/>`); }), []);
  assert.equal(m.submobjects.length, 2, "one is outside of its clip");
  assert.deepEqual(m.submobjects.map((s: any) => Math.round(s.getWidth() * 50)), [40, 40]);
  assert.ok(Math.abs(m.submobjects[1].getCenter()[0] - m.submobjects[0].getCenter()[0] - 0.1) < 1e-9, "each with its own transform");
  const seen = warnings(() => { m = svg(`${clip(zigzag(1500))}${repeat(300, () => '<rect width="90" height="90" clip-path="url(#c)"/>')}`); });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /clip-path/);
  assert.equal(m.submobjects.length, 300);
  // A comment, text and spaces do not raise the limit.
  const clipped = (more: string): number => {
    const seen = warnings(() => { m = svg(`${more}${clip(zigzag(500))}${repeat(300, () => '<rect width="90" height="90" clip-path="url(#c)"/>')}`); });
    assert.equal(seen.length, 1);
    return m.submobjects.slice(-300).filter((s: any) => s.points.length > 100).length;
  };
  const some = clipped(""), padding = " ".repeat(1_000_000);
  assert.ok(some > 0 && some < 300);
  assert.equal(clipped(`<!--${padding}--><desc>${padding}</desc><path d="M0 0H1${padding}"/>`), some);
});

test("clips: a plotted line with 20,000 points is within the limit", () => {
  const line = repeat(20_000, (i) => `L${(i / 200).toFixed(3)} ${(50 + 45 * Math.sin(i / 1000)).toFixed(3)}`);
  assert.deepEqual(warnings(() => { svg(`<clipPath id="c"><rect x="5" y="8" width="80" height="80"/></clipPath><path d="M0 50${line}" clip-path="url(#c)"/>`); }), []);
});

test("copies and inherited values are read once, with the same result", () => {
  const path = `M0 0H9V9Z${"M0 0".repeat(20_000)}`;
  const m = svg(`<path id="a" transform="translate(1)" d="M1 1H9V9Z"/><use href="#a"/><use href="#a" x="3"/>`);
  assert.equal(m.submobjects.length, 3);
  assert.deepEqual(m.submobjects[1].points, m.submobjects[0].points);
  assert.notEqual(m.submobjects[1]._closed, m.submobjects[2]._closed);
  const start = performance.now();
  svg(`<path id="a" transform="${"scale(1)".repeat(5000)}" d="${path}"/>${'<use href="#a" />'.repeat(20)}`);
  const color = `rgb(255,${" ".repeat(100_000)}0, ${"0".repeat(100_000)})`;
  const c = svg(`<g fill="${color}" stroke-width="2${" ".repeat(1000)}" stroke="red">${'<rect width="9" height="9"/>'.repeat(2000)}</g>`).submobjects[1999];
  assert.deepEqual([c.fillColor.r, c.fillColor.g, c.fillColor.b, c.strokeWidth], [1, 0, 0, 2]);
  svg(`<style>rect{fill:rgb(${"1 ".repeat(75_000)})}</style>${'<rect width="9" height="9"/>'.repeat(5000)}`);
  svg(`<radialGradient id="a" gradientTransform="${"scale(1)".repeat(18_000)}"><stop/><stop offset="1"/></radialGradient>${repeat(1500, (i) => `<radialGradient id="g${i}" href="#a"/><rect width="9" height="9" fill="url(#g${i})"/>`)}`);
  assert.ok(performance.now() - start < 20_000);
});

test("the depth of a file has no limit", () => {
  const m = svg(`${"<g>".repeat(20_000)}<rect width="9" height="9"/>${"</g>".repeat(20_000)}<rect width="9" height="9"/>`);
  assert.equal(m.submobjects.length, 2);
  assert.equal(E.parseXML("<a>".repeat(20_000)).children.length, 1);
});
