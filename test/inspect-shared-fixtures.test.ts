// Structural inspection fixtures for other libraries (#172, constrain#32).
//
// `test/fixtures/inspect/shared/inspect-cases.json` is plain JSON: for each case, the camera-space rectangles
// of the painted items (Rect = min corner, Y up, centered, scene units) and the problems ecmanim reports,
// by object NAME (ids carry a process-wide counter, so they are left out). A consumer such as Constrain can
// load the file and check that its own placement or overlap logic reaches the same verdicts. This test pins the
// file: run with ECMANIM_UPDATE_FIXTURES=1 to rewrite it after a deliberate change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Text } from "../src/mobject/text/Text.ts";
import { Line, Rectangle } from "../src/mobject/geometry.ts";
import { loadVectorFont, resolveFontPath } from "../src/node.ts";
import { inspectFrame, snapshotFrame } from "../src/measure/index.ts";

// Recorded with DejaVu Sans. Text rectangles depend on the font, so they are compared only when that font is what
// loaded; the verdicts (which checks fire on which named objects) are compared always.
const pinned = !!resolveFontPath("DejaVu Sans")?.endsWith("DejaVuSans.ttf");
await loadVectorFont(pinned ? "DejaVu Sans" : "sans-serif");

const FILE = new URL("./fixtures/inspect/shared/inspect-cases.json", import.meta.url);

function named<T extends { name: string }>(m: T, name: string): T { m.name = name; return m; }
const round = (n: number) => Math.round(n * 1000) / 1000;

function build() {
  const label = () => named(new Text("Revenue", { fontSize: 0.6 }), "label");
  const cases: Array<{ name: string; description: string; mobjects: any[] }> = [
    { name: "clean", description: "a label with a line well above it", mobjects: [label(), named(new Line([-2, 1.5, 0], [2, 1.5, 0]), "rule")] },
    { name: "crossing", description: "a line through the label's ink", mobjects: [label(), named(new Line([-2, 0, 0], [2, 0, 0]), "strike")] },
    { name: "covered", description: "an opaque rectangle drawn after the label", mobjects: [label(), named(new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 }), "cover")] },
    { name: "backdrop", description: "the same rectangle drawn BEFORE the label is a backdrop, not a problem", mobjects: [named(new Rectangle({ width: 5, height: 2, fillColor: "#00ff00", fillOpacity: 1 }), "cover"), label()] },
  ];
  return cases.map((c) => {
    const snap = snapshotFrame(c.mobjects);
    const rep = inspectFrame(c.mobjects);
    const nameOf = new Map(snap.items.map((i) => [i.id, i.name]));
    return {
      name: c.name,
      description: c.description,
      items: snap.items.filter((i) => i.rect.ok).map((i) => {
        const r = (i.rect as any).rect;
        return { name: i.name, order: i.order, rect: { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) } };
      }),
      problems: rep.problems.map((p) => ({ check: p.check, severity: p.severity, objects: p.objects.map((o) => nameOf.get(o.id) ?? o.name).sort() })).sort((a, b) => (a.check < b.check ? -1 : 1)),
    };
  });
}

test("the shared structural inspection fixtures match what ecmanim reports", () => {
  const doc = {
    _comment: "Structural inspection fixtures for other libraries (constrain#32). Rects: min corner, Y up, camera space (centered), scene units. Regenerate: ECMANIM_UPDATE_FIXTURES=1 node --test test/inspect-shared-fixtures.test.ts",
    version: 1,
    space: { name: "camera", units: "scene", origin: "center", yAxis: "up" },
    cases: build(),
  };
  if (process.env.ECMANIM_UPDATE_FIXTURES === "1") {
    mkdirSync(dirname(fileURLToPath(FILE)), { recursive: true });
    writeFileSync(FILE, JSON.stringify(doc, null, 2) + "\n");
  }
  const recorded = JSON.parse(readFileSync(FILE, "utf8"));
  const actual = JSON.parse(JSON.stringify(doc));
  if (pinned) assert.deepEqual(recorded, actual);
  else {
    const verdicts = (d: any) => d.cases.map((c: any) => ({ name: c.name, items: c.items.map((i: any) => i.name), problems: c.problems }));
    assert.deepEqual(verdicts(recorded), verdicts(actual), "verdicts hold with any font (rectangles are compared only with DejaVu Sans)");
  }
  const byName = new Map(doc.cases.map((c) => [c.name, c]));
  assert.deepEqual(byName.get("clean")!.problems, []);
  assert.deepEqual(byName.get("crossing")!.problems.map((p) => p.check), ["crossing"]);
  assert.deepEqual(byName.get("covered")!.problems.map((p) => p.check), ["covered"]);
  assert.deepEqual(byName.get("backdrop")!.problems, []);
});
