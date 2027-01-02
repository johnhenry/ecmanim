// Subtitles that turn and are sung, slides with lists in lists, and the arrows of a graph after an animated layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadVectorFont } from "../src/renderer/fonts-node.ts";
import { DiGraph, Scene, Text, deckFromMarkdown, loadASS } from "../src/index.ts";

await loadVectorFont();

const script = (text: string, style = "2"): string => `[Script Info]
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, Alignment, MarginL, MarginR, MarginV
Style: Default,Arial,80,&H00FFFFFF,&H000000FF,${style},20,20,20

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:04.00,Default,,0,0,0,,${text}
`;
const texts = (subs: any): any[] => [...subs.getFamily()].filter((m: any) => m instanceof Text);
const near = (a: number[], b: number[], by = 1e-6): boolean => a.every((x, i) => Math.abs(x - b[i]) <= by);
const at = (text: string, tMs = 0, style?: string): any => loadASS(script(text, style), { width: 14 }).setTime(tMs);

test("a line that starts to turn does not jump", () => {
  const subs = at("{\\t(0,4000,\\frz30)}gap Apy");
  const centers = [0, 1].map((t) => texts(subs.setTime(t)).map((m) => m.getCenter()));
  centers[0].forEach((c, i) => assert.ok(near(c, centers[1][i], 0.002), `${c} to ${centers[1][i]}`));
});

test("a turned line turns as one, about \\pos or \\org", () => {
  for (const [org, x] of [["", 960], ["\\org(600,540)", 600]] as const) {
    const flat = texts(at(`{\\an5\\pos(960,540)${org}}one two three`)), turned = texts(at(`{\\an5\\pos(960,540)${org}\\frz90}one two three`));
    assert.equal(turned.length, 3);
    const px = (x - 960) * (14 / 1920);
    flat.forEach((m, i) => {
      const [a, b] = m.getCenter();
      assert.ok(near(turned[i].getCenter(), [px - b, a - px, 0], 1e-3), `${turned[i].getCenter()}`);
    });
  }
});

test("karaoke: \\pos, \\N, and the text before the first \\k", () => {
  const subs = at("{\\an5\\pos(480,270)}la {\\k50}one\\N{\\k50}two", 600), all = texts(subs);
  assert.deepEqual(all.map((m) => m.text), ["la ", "one", "two"]);
  const box = subs.getBoundingBox(), center = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
  assert.ok(near(center, [-3.5, (14 * 1080) / 1920 / 4], 0.1), `${center}`);
  assert.ok(all[2].getTop()[1] < all[1].getBottom()[1], "the second row is below the first");
  const red = (m: any): boolean => m.fillColor.g < 0.5;
  assert.deepEqual(texts(subs.setTime(0)).map(red), [false, false, true]);
  assert.deepEqual(texts(subs.setTime(600)).map(red), [false, false, false]);
});

test("karaoke stays in the frame at each alignment", () => {
  const halfHeight = (14 * 1080) / 1920 / 2;
  for (let an = 1; an <= 9; an++) for (const text of ["{\\k50}Ap{\\k50}gy", "{\\kf200}Apgy"]) {
    // Of the text alone: the mask of a sweep is higher, and not seen.
    const boxes = texts(at(text, 250, String(an))).map((m) => m.getBoundingBox()), min = [0, 1].map((i) => Math.min(...boxes.map((b) => b.min[i]))), max = [0, 1].map((i) => Math.max(...boxes.map((b) => b.max[i])));
    assert.ok(max[1] <= halfHeight && min[1] >= -halfHeight && min[0] >= -7 && max[0] <= 7, `\\an${an}: ${min} ${max}`);
    // In the same place as the line without karaoke.
    const plain = at("Apgy", 250, String(an)).getBoundingBox();
    assert.ok(Math.abs(plain.min[1] - min[1]) < 0.05 && Math.abs(plain.min[0] - min[0]) < 0.1, `\\an${an}: ${plain.min} ${min}`);
  }
});

test("\\fscx and \\fscy scale the text", () => {
  const [plain] = texts(at("wide")), [scaled] = texts(at("{\\fscx200\\fscy50}wide"));
  assert.ok(Math.abs(scaled.getWidth() / plain.getWidth() - 2) < 1e-6 && Math.abs(scaled.getHeight() / plain.getHeight() - 0.5) < 1e-6);
});

const slide = async (md: string): Promise<any[]> => {
  const scene = new Scene();
  await deckFromMarkdown(md, { holdTime: 0.01, fragmentRunTime: 0.01 })(scene);
  return scene.mobjects;
};

test("slides: a list in a list is further in, and one without is where it was", async () => {
  const [, ...items] = await slide("# List\n- one\n  - a longer item that is in the first\n    - three\n- four");
  const left = items.map((m) => m.getLeft()[0] as number);
  assert.ok(near([left[1] - left[0], left[2] - left[1], left[3] - left[0]], [0.5, 0.5, 0], 1e-6), `${left}`);
  const flat = await slide("# List\n- one\n- a longer one");
  assert.ok(flat.every((m) => Math.abs(m.getCenter()[0]) < 1e-9));
});

test("slides: a long one fits in the frame, and code does not cover what is above it", async () => {
  const many = Array.from({ length: 16 }, (_, i) => `- item ${i}`).join("\n"), code = "```js\n" + Array.from({ length: 14 }, (_, i) => `const value${i} = ${i};`).join("\n") + "\n```";
  for (const md of [`# Long\n${many}`, `# Code\n- one\n- two\n\n${code}`, "```js\n" + "x".repeat(200) + "\n```"]) {
    const boxes = (await slide(md)).map((m) => m.getBoundingBox());
    for (const [i, b] of boxes.entries()) {
      assert.ok(b.min[1] > -4 && b.max[1] < 4 && b.min[0] > -7.1 && b.max[0] < 7.1, `${i}: ${b.min} ${b.max}`);
      if (i) assert.ok(b.max[1] < boxes[i - 1].min[1], `${i} covers ${i - 1}`);
    }
  }
});

test("the arrows of a graph get their width back after animated layouts", async () => {
  const g: any = new DiGraph([1, 2, 3], [[1, 2], [2, 3]], { layout: "circular", layout_scale: 2 });
  const [edge] = g.getEdgeMobjects(), width = edge.strokeWidth, scene = new Scene();
  scene.add(g);
  await scene.play(g.animate.changeLayout("circular", { layout_scale: 0.2 }));
  assert.ok(edge.strokeWidth < width);
  await scene.play(g.animate.changeLayout("circular", { layout_scale: 2 }));
  assert.ok(Math.abs(edge.strokeWidth - width) < 1e-6, `${edge.strokeWidth}`);
  // A width that somebody sets stays.
  edge.strokeWidth = 1;
  g.changeLayout("circular", { layout_scale: 3 });
  assert.equal(edge.strokeWidth, 1);
});

test("a new tipLength of an edge is there after updateEdges()", () => {
  const g: any = new DiGraph([1, 2], [[1, 2]], { layout: "circular" }), [edge] = g.getEdgeMobjects();
  edge.tipLength = 0.15;
  g.updateEdges();
  assert.ok(Math.abs(edge.tip.length - 0.15) < 1e-6, `${edge.tip.length}`);
});
