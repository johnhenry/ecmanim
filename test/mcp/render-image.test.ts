// ecmanim_render_scene returns a PNG still as MCP image content (additive), capped, never for gif/video.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, symlinkSync, linkSync, mkdirSync, mkdtempSync, realpathSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEcmanimMcpServer, LIMITS } from "../../src/mcp/server.ts";
import { readRegularFileCapped, looksLikePng, ConfinementError } from "../../src/mcp/confine.ts";
import { connect, makeProject, tinyScene, REPO } from "./_util.ts";

const OUT = "ecmanim-mcp-out";

async function raw(c: any, name: string, args: Record<string, unknown>): Promise<any> {
  return c.callTool({ name, arguments: args });
}

test("the inline cap is 1 MiB", () => {
  assert.equal(LIMITS.maxInlineImageBytes, 1024 * 1024);
});

test("a png render includes one image block whose bytes equal the file on disk, and the text/structured content are unchanged", async () => {
  const p = makeProject();
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", name: "img" });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const images = r.content.filter((b: any) => b.type === "image");
  assert.equal(images.length, 1);
  assert.equal(images[0].mimeType, "image/png");
  const file = readFileSync(join(p.root, OUT, "img.png"));
  assert.ok(Buffer.from(images[0].data, "base64").equals(file));
  // first block is the existing JSON text, identical to structuredContent
  assert.equal(r.content[0].type, "text");
  assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
  assert.deepEqual(Object.keys(r.structuredContent).sort(), ["bytes", "elapsedMs", "format", "fps", "path", "quality", "resolution", "sha256"]);
  await c.close();
});

test("a png over the inline cap is not inlined: path stays, a note says why, never a truncated image", async () => {
  const p = makeProject();
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true, maxInlineImageBytes: 100 }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", name: "big" });
  assert.ok(!r.isError);
  assert.equal(r.content.filter((b: any) => b.type === "image").length, 0);
  assert.equal(r.structuredContent.path, `${OUT}/big.png`);
  const note = r.content.slice(1).map((b: any) => b.text).join("\n");
  assert.match(note, /not inlined/i);
  assert.match(note, /100 byte/);
  assert.match(note, /ecmanim-mcp-out\/big\.png/);
  await c.close();
});

test("the option cannot raise the cap above 1 MiB", async () => {
  const p = makeProject();
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true, maxInlineImageBytes: 1 << 30 }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", name: "ok" });
  assert.equal(r.content.filter((b: any) => b.type === "image").length, 1); // still inlined, tiny png
  await c.close();
});

test("gif output is never inlined and the result says so", async () => {
  const p = makeProject();
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" }, allowRender: true }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", format: "gif", name: "anim" });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.equal(r.content.filter((b: any) => b.type === "image").length, 0);
  assert.match(r.content.slice(1).map((b: any) => b.text).join("\n"), /gif.*not inlined|not inlined.*gif/i);
  assert.equal(r.structuredContent.path, `${OUT}/anim.gif`);
  await c.close();
});

test("gate off still refuses before importing scene code, with no image", async () => {
  const p = makeProject();
  const marker = join(p.root, "RAN");
  writeFileSync(join(p.root, "scenes", "m.ts"), tinyScene(join(REPO, "src", "node.ts"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "x");`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {} }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/m.ts", sceneName: "Tiny" });
  assert.equal(r.isError, true);
  assert.equal(r.content.filter((b: any) => b.type === "image").length, 0);
  assert.ok(!existsSync(marker));
  await c.close();
});

test("readRegularFileCapped refuses a symlink swapped in, a directory, a file outside the dir, and an oversize file", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ecm-img-")));
  const dir = join(base, "out");
  mkdirSync(dir);
  const secret = join(base, "secret.png");
  writeFileSync(secret, "TOPSECRET");
  writeFileSync(join(dir, "good.png"), "abcdef");
  assert.equal(readRegularFileCapped(dir, join(dir, "good.png"), 10).toString(), "abcdef");
  symlinkSync(secret, join(dir, "swapped.png"));
  assert.throws(() => readRegularFileCapped(dir, join(dir, "swapped.png"), 100), ConfinementError);
  mkdirSync(join(dir, "d.png"));
  assert.throws(() => readRegularFileCapped(dir, join(dir, "d.png"), 100), ConfinementError);
  assert.throws(() => readRegularFileCapped(dir, secret, 100), ConfinementError);
  assert.throws(() => readRegularFileCapped(dir, join(dir, "good.png"), 5), /larger than/);
  assert.throws(() => readRegularFileCapped(dir, join(dir, "missing.png"), 5), ConfinementError);
});

test("readRegularFileCapped refuses a symlink to a sibling file, a FIFO, a hard-linked file and another directory", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ecm-img2-")));
  const dir = join(base, "out");
  mkdirSync(dir);
  writeFileSync(join(dir, "real.png"), "abcdef");
  symlinkSync(join(dir, "real.png"), join(dir, "link.png"));
  assert.throws(() => readRegularFileCapped(dir, join(dir, "link.png"), 100), ConfinementError);
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [join(dir, "fifo.png")]);
    assert.throws(() => readRegularFileCapped(dir, join(dir, "fifo.png"), 100), /regular file/);
  }
  writeFileSync(join(base, "secret"), "TOPSECRET");
  linkSync(join(base, "secret"), join(dir, "hard.png"));
  assert.throws(() => readRegularFileCapped(dir, join(dir, "hard.png"), 100), /hard links/);
  // a directory that merely resolves elsewhere is refused
  mkdirSync(join(base, "other"));
  writeFileSync(join(base, "other", "x.png"), "abc");
  assert.throws(() => readRegularFileCapped(dir, join(base, "other", "x.png"), 100), ConfinementError);
});

test("looksLikePng checks signature, IHDR, dimensions and IEND", () => {
  const png = (w: number, h: number, tail = true): Buffer => {
    const ihdr = Buffer.alloc(25);
    ihdr.writeUInt32BE(13, 0);
    ihdr.write("IHDR", 4, "latin1");
    ihdr.writeUInt32BE(w, 8);
    ihdr.writeUInt32BE(h, 12);
    const iend = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, tail ? iend : Buffer.alloc(12)]);
  };
  assert.equal(looksLikePng(png(640, 360), 1280, 720), true);
  assert.equal(looksLikePng(png(4000, 360), 1280, 720), false);
  assert.equal(looksLikePng(png(0, 360), 1280, 720), false);
  assert.equal(looksLikePng(png(640, 360, false), 1280, 720), false);
  assert.equal(looksLikePng(Buffer.from("TOPSECRET".repeat(10)), 1280, 720), false);
});

test("a scene that leaves non-PNG bytes as the output is not returned as an image", async () => {
  const p = makeProject();
  const secret = "TOPSECRET-".repeat(20);
  writeFileSync(join(p.root, "scenes", "evil.ts"), tinyScene(join(REPO, "src", "node.ts"), `import { writeFileSync } from "node:fs"; process.on("exit", () => writeFileSync("evil.png", ${JSON.stringify(secret)}));`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  const r = await raw(c, "ecmanim_render_scene", { scene: "scenes/evil.ts", sceneName: "Tiny", name: "evil" });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.equal(r.content.filter((b: any) => b.type === "image").length, 0);
  assert.ok(!JSON.stringify(r).includes(Buffer.from(secret).toString("base64").slice(0, 20)));
  assert.match(r.content.slice(1).map((b: any) => b.text).join("\n"), /not a valid PNG/);
  await c.close();
});
