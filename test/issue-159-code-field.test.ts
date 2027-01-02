// The line in Studio to type code into: where it goes in the source, who may send one, and the page itself (#159).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { endOfConstruct, endOfStatement, offsetOf, withoutComment } from "../src/studio/scene_source.ts";
import { startStudio } from "../src/studio.ts";
import { launchBrowser } from "./_browser_util.ts";

test("the end of a statement, from a call in it", () => {
  const end = (src: string, call = "play"): string => src.slice(0, endOfStatement(src, src.indexOf(call)));
  for (const [src, want] of [
    ["await this.play(a); next()", "await this.play(a);"],
    ["await this.play(a)\nnext()", "await this.play(a)"],
    ["await this.play(a) // then; this\nnext()", "await this.play(a)"],
    ["await this.play(a, /* ; ) */ { runTime: 1 });", "await this.play(a, /* ; ) */ { runTime: 1 });"],
    ["await this.play(\n  a,\n  b,\n)\nnext()", "await this.play(\n  a,\n  b,\n)"],
    ["await this.play(a)\n  .then(() => { b; })\nnext()", "await this.play(a)\n  .then(() => { b; })"],
    ["await this.play(a)\n  // why\n  .then(b)\nnext()", "await this.play(a)\n  // why\n  .then(b)"],
    ["await all([\n  this.play(a),\n  this.play(b),\n]);\nnext()", "await all([\n  this.play(a),\n  this.play(b),\n]);"],
    ['await this.play(new Text(";)\\"}"));', 'await this.play(new Text(";)\\"}"));'],
    ["await this.play(new Text(`;${f({ a: `)` })}`));", "await this.play(new Text(`;${f({ a: `)` })}`));"],
    ["await this.play(a.replace(/[/;)]\\/\"/g, 1));", "await this.play(a.replace(/[/;)]\\/\"/g, 1));"],
    ["await this.play(a, 1 / 2 / 3);", "await this.play(a, 1 / 2 / 3);"],
    ["if (x) { await this.play(a) }\nnext()", "if (x) { await this.play(a)"],
    ["await this.play(a)", "await this.play(a)"],
  ]) assert.equal(end(src), want);
});

test("the end of construct(), places, and comments", () => {
  const src = "class A {\n  async construct() {\n    one(); // } \n    const s = '}';\n    // last\n  }\n}\nclass B { async construct({ x = {} } = {}) { two() } }\n";
  const end = (call: string): string => src.slice(0, endOfConstruct(src, src.indexOf(call))!);
  assert.ok(end("one").endsWith("const s = '}';"));
  assert.ok(end("two").endsWith("{ two()"));
  assert.equal(endOfConstruct("async (scene) => { scene.play() }", 20), null);
  assert.equal(offsetOf("ab\ncd", 2, 2), 4);
  assert.deepEqual([offsetOf("ab\ncd", 3, 1), offsetOf("ab\ncd", 1, 9), offsetOf("ab", 1, NaN), offsetOf("ab", 0, 1)], [null, null, null, null]);
  assert.deepEqual(["a('//') // b", "a", "// b"].map(withoutComment), ["a('//')", "a", ""]);
});

const root = resolve(import.meta.dirname, "..");
interface Sent { status: number; body: any; headers: any }
/** A request with exactly these headers: fetch() sets Host and Origin itself. */
const send = (url: string, { method = "POST", path = "/__studio_code", headers = {}, body }: { method?: string; path?: string; headers?: Record<string, string | undefined>; body?: unknown } = {}): Promise<Sent> => new Promise((done, fail) => {
  const at = new URL(url), all = { host: at.host, origin: at.origin, "content-type": "application/json", ...headers };
  const req = request({ host: at.hostname.replace(/[[\]]/g, ""), port: at.port, method, path, headers: Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)) as any }, (res) => {
    let text = "";
    res.setEncoding("utf8").on("data", (d) => { text += d; }).on("end", () => { let json: any = text; try { json = JSON.parse(text); } catch { /* a page */ } done({ status: res.statusCode!, body: json, headers: res.headers }); });
  });
  req.on("error", fail);
  req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
});

const SCENE = `export default class S {
  async construct() {
    await this.play(1);
    for (const x of [2, 3]) {
      await this.play(x);
    }
  }
}
`;
/** A folder with a scene, its server, and the actions of a page. */
async function studioWith(source: string | Uint8Array = SCENE, options: any = {}) {
  const name = options.sceneModule ?? "scene.js", dir = mkdtempSync(join(tmpdir(), "ecm-code-")), file = join(dir, name);
  writeFileSync(file, source);
  const studio = await startStudio({ sceneModule: name, root: dir, ...options });
  const key = /key: "([0-9a-f]{64})"/.exec((await send(studio.url, { method: "GET", path: "/" })).body)?.[1];
  const act = (action: string, body: object = {}): Promise<Sent> => send(studio.url, { body: { key, action, ...body } });
  const copy = async (module: string): Promise<string> => (await send(studio.url, { method: "GET", path: module })).body;
  return { dir, file, studio, key, act, copy, done: () => { studio.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const at = { row: 3, column: 16 }, inLoop = { row: 5, column: 18 };

test("refused: wrong Origin, wrong Host, no key, no JSON, too long, and nothing is run or written", async () => {
  const s = await studioWith();
  try {
    const { url, port } = s.studio, good = { key: s.key, action: "run", text: "a()", at };
    await s.act("open");
    const cases: Array<[number, any]> = [
      [403, { headers: { origin: "http://evil.example" } }],
      [403, { headers: { origin: undefined } }],
      [403, { headers: { origin: "null" } }],
      [403, { headers: { origin: `http://127.0.0.1:${port + 1}` } }],
      [403, { headers: { origin: `https://127.0.0.1:${port}` } }],
      [403, { headers: { origin: `http://localhost:${port}` } }], // not the Host that it was sent to
      [403, { headers: { host: `evil.example:${port}`, origin: `http://evil.example:${port}` } }],
      [403, { headers: { host: `127.0.0.1.evil.example:${port}`, origin: `http://127.0.0.1.evil.example:${port}` } }],
      [403, { headers: { host: "127.0.0.1", origin: "http://127.0.0.1" } }],
      [403, { body: { ...good, key: undefined } }],
      [403, { body: { ...good, key: "0".repeat(64) } }],
      [415, { headers: { "content-type": "text/plain" } }],
      [415, { headers: { "content-type": "application/x-www-form-urlencoded" } }],
      [405, { method: "GET", body: undefined }],
      [405, { method: "OPTIONS", body: undefined }],
      [400, { body: "{" }],
      [400, { body: { ...good, action: "constructor" } }],
      [413, { body: { ...good, text: "x".repeat(70_000) } }],
    ];
    for (const [status, change] of cases) for (const action of ["run", "add", "undo"]) {
      const body = "body" in change ? change.body : { ...good, action };
      const got = await send(url, { ...change, body }).catch((e) => ({ status: 413, body: {}, headers: {}, e }));
      assert.equal(got.status, status, JSON.stringify(change).slice(0, 200));
      assert.ok(!Object.keys(got.headers).some((h) => h.startsWith("access-control")), "no CORS headers");
    }
    assert.deepEqual((await s.act("open")).body.lines, []);
    assert.equal(readFileSync(s.file, "utf8"), SCENE);
    // localhost is this computer too.
    assert.equal((await send(url, { headers: { host: `localhost:${port}`, origin: `http://localhost:${port}` }, body: good })).status, 200);
  } finally { s.done(); }
});

test("no key for a page under another name, with host 0.0.0.0, or with code: false", async () => {
  const s = await studioWith();
  try {
    const page = await send(s.studio.url, { method: "GET", path: "/", headers: { host: `evil.example:${s.studio.port}` } });
    assert.equal(page.status, 200);
    assert.doesNotMatch(page.body, /mountCodeField\(|[0-9a-f]{64}/);
  } finally { s.done(); }
  for (const options of [{ host: "0.0.0.0" }, { code: false }, { steps: false }]) {
    const open = await studioWith(SCENE, options);
    try {
      assert.equal(open.key, undefined);
      const { body } = await send(`http://127.0.0.1:${open.studio.port}`, { method: "GET", path: "/" });
      assert.equal(/can be reached from other computers/.test(body), "host" in options, "the page says why");
      const got = await send(`http://127.0.0.1:${open.studio.port}`, { body: { key: "", action: "open" } });
      assert.equal(got.status, 404);
    } finally { open.done(); }
  }
});

test("a key only for a page in a tab, which cannot be in a frame", async () => {
  const s = await studioWith(), page = (dest?: string): Promise<Sent> => send(s.studio.url, { method: "GET", path: "/", headers: { "sec-fetch-dest": dest } });
  try {
    for (const dest of ["image", "iframe", "empty", "script"]) for (let i = 0; i < 20; i++) {
      const got = await page(dest);
      assert.doesNotMatch(got.body, /[0-9a-f]{64}/);
      assert.match(got.body, /a tab of its own/);
    }
    assert.equal((await s.act("open")).status, 200, "the key of the open page still counts");
    const got = await page("document");
    assert.match(got.body, /key: "[0-9a-f]{64}"/);
    assert.deepEqual([got.headers["x-frame-options"], got.headers["content-security-policy"]], ["DENY", "frame-ancestors 'none'"]);
  } finally { s.done(); }
});

test("pages that are only loaded ahead do not push out the key of a page that is open", async () => {
  const s = await studioWith(), load = async (): Promise<string> => /key: "([0-9a-f]{64})"/.exec((await send(s.studio.url, { method: "GET", path: "/", headers: { "sec-fetch-dest": "document" } })).body)![1];
  const open = async (key: string): Promise<number> => (await send(s.studio.url, { body: { key, action: "open" } })).status;
  try {
    assert.equal((await s.act("open")).status, 200);
    for (let i = 0; i < 50; i++) await load();
    assert.equal((await s.act("open")).status, 200, "the open page");
    const old = await load(); await open(old);
    for (let i = 0; i < 30; i++) {
      assert.equal(await open(await load()), 200, "a new page");
      assert.equal((await s.act("open")).status, 200, "the page in use");
    }
    assert.equal(await open(old), 403, "not all keys are kept");
  } finally { s.done(); }
});

test("a request that breaks off in the middle does not end Studio", async () => {
  const s = await studioWith();
  try {
    const { port } = s.studio;
    await new Promise<void>((done) => {
      const socket = connect(port, "127.0.0.1", () => {
        socket.write(`POST /__studio_code HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{`);
        setTimeout(() => socket.destroy(), 100);
      }).on("close", () => done()).on("error", () => {});
    });
    await new Promise((done) => setTimeout(done, 100));
    assert.equal((await s.act("open")).status, 200);
  } finally { s.done(); }
});

test("a scene file with a # in its name, one that is gone, and the address ::1", async () => {
  const s = await studioWith(SCENE, { sceneModule: "a #1%.js" });
  try {
    await s.act("open");
    const got = await s.act("run", { text: "one()", at });
    assert.match(got.body.module, /^\/a%20%231%25\.js\?t=/);
    assert.match(await s.copy(got.body.module), /one\(\);/);
    assert.equal(await s.copy("/a%20%231%25.js"), SCENE);
    rmSync(s.file);
    assert.deepEqual((await s.act("open")).body, { error: "The scene file is not there any more." });
  } finally { s.done(); }
  const six = await studioWith(SCENE, { host: "::1" }).catch((e) => { if (/EADDRNOTAVAIL|EAFNOSUPPORT/.test(e.code)) return null; throw e; });
  try { if (six) assert.match(six.studio.url, /^http:\/\/\[::1\]:\d+\/$/); } finally { six?.done(); }
});

test("the key and the typed text are in no address, and no answer is kept", async () => {
  const s = await studioWith();
  try {
    assert.equal((await send(s.studio.url, { method: "GET", path: "/" })).headers["cache-control"], "no-store");
    const got = await s.act("run", { text: "secret()", at });
    assert.equal(got.status, 409, "before open, no place is known");
    await s.act("open");
    const ran = await s.act("run", { text: "secret()", at });
    assert.equal(ran.headers["cache-control"], "no-store");
    const { module } = ran.body;
    assert.match(module, /^\/scene\.js\?t=\d+&copy=[0-9a-f]{32}$/);
    assert.ok(!JSON.stringify(ran.body).includes(s.key!) && !module.includes("secret"));
    // Another name does not get the copy, and the page gets it once.
    assert.equal((await send(s.studio.url, { method: "GET", path: module, headers: { host: `evil.example:${s.studio.port}` } })).body, SCENE);
    const first = await send(s.studio.url, { method: "GET", path: module });
    assert.equal(first.headers["cache-control"], "no-store");
    assert.match(first.body, /secret\(\)/);
    assert.ok(!first.body.includes(s.key!));
    assert.equal(await s.copy(module), SCENE);
  } finally { s.done(); }
});

test("typed lines: after a step, after another one, in a loop, at the end, and taken back", async () => {
  const s = await studioWith();
  try {
    await s.act("open");
    let got = await s.act("run", { text: "one(); // why", at });
    assert.equal(await s.copy(got.body.module), SCENE.replace("play(1);", "play(1);; one();; await this?.wait?.(0.5);"));
    const [line] = got.body.lines;
    assert.deepEqual([line.text, line.row], ["one();", 3]);
    got = await s.act("run", { text: "this.wait(1)", at: { row: 3, column: line.from + 1 } });
    assert.equal((await s.copy(got.body.module)).split("\n")[2], "    await this.play(1);; one();; await this?.wait?.(0.5);; this.wait(1);");
    got = await s.act("run", { text: "await this.play(4)", at: inLoop });
    assert.equal((await s.copy(got.body.module)).split("\n")[4], "      await this.play(x);; await this.play(4);");
    got = await s.act("run", { text: "await this.play(5)", at: inLoop, end: true });
    const rows = (await s.copy(got.body.module)).split("\n");
    assert.equal(rows[5], "    }; await this.play(5);");
    assert.equal(rows.length, SCENE.split("\n").length, "the rows keep their numbers");
    got = await s.act("remove", { id: line.id });
    assert.deepEqual(got.body.lines.map((l: any) => l.text), ["this.wait(1)", "await this.play(4)", "await this.play(5)"]);

    // The file changes: the lines stay with their statements.
    writeFileSync(s.file, SCENE.replace("  async", "  // new\n  async").replace("play(1)", "play(9)"));
    got = await s.act("open");
    assert.deepEqual(got.body.lines.map((l: any) => [l.row, l.error]), [[undefined, "Its place in the file is gone."], [6, undefined], [7, undefined]]);
    assert.equal(readdirSync(s.dir).length, 1);
  } finally { s.done(); }
});

test("a line that does not parse is refused, alone and in its place", async () => {
  const s = await studioWith(SCENE.replace("    await this.play(1);", "    const a = 1; await this.play(a);"));
  try {
    await s.act("open");
    const here = { row: 3, column: 29 };
    for (const [text, status, why] of [["this.play(", 422, /./], ["} evil() {", 422, /./], ["a()\nb()", 400, /One row/], [" ", 400, /Type/], ["// b", 400, /Type/], [5, 400, /Type/], ["const a = 2", 422, /declared twice/], ["import x from 'y'", 422, /./]] as const) {
      const got = await s.act("run", { text, at: here });
      assert.equal(got.status, status, String(text));
      assert.match(got.body.error, why);
      assert.equal(got.body.module, undefined);
    }
    assert.deepEqual((await s.act("open")).body.lines, []);
  } finally { s.done(); }
});

test("add to file: shown first, only over the version that was shown, with one undo", async () => {
  const s = await studioWith();
  try {
    await s.act("open");
    const { body: { lines: [{ id }] } } = await s.act("run", { text: "one()", at: inLoop });
    const { body: place } = await s.act("preview", { id });
    assert.deepEqual([place.row, place.before, place.file], [6, "      await this.play(x);", "scene.js"]);
    assert.equal(readFileSync(s.file, "utf8"), SCENE);

    const other = SCENE.replace("play(1)", "play(7)");
    writeFileSync(s.file, other);
    for (const hash of [place.hash, "0", undefined]) assert.equal((await s.act("add", { id, hash })).status, 409);
    assert.equal(readFileSync(s.file, "utf8"), other, "a newer version stays");
    await s.act("open");
    assert.equal((await s.act("add", { id, hash: place.hash })).status, 409, "the page has to look again");
    const { body: again } = await s.act("preview", { id });
    const added = await s.act("add", { id, hash: again.hash });
    assert.deepEqual([added.status, added.body.lines, added.body.undo], [200, [], true]);
    const want = other.replace("play(x);\n", "play(x);\n      one();\n");
    assert.equal(readFileSync(s.file, "utf8"), want);
    assert.equal(want.split("\n")[again.row - 1].trim(), "one();");

    writeFileSync(s.file, want + "// mine\n");
    assert.equal((await s.act("undo")).status, 409, "somebody changed it since");
    writeFileSync(s.file, want);
    assert.equal((await s.act("undo")).status, 200);
    assert.equal(readFileSync(s.file, "utf8"), other);
    assert.equal((await s.act("undo")).status, 409, "once");
    assert.deepEqual(readdirSync(s.dir), ["scene.js"], "no temporary file is left");
  } finally { s.done(); }
});

test("add to file keeps row ends, signs, mode and a link, and stays in the folder", async () => {
  const source = `\uFEFF${SCENE.replace("play(1);", 'play("\u00e9\u{1F600}")')}`.replace(/\n/g, "\r\n").trimEnd();
  const s = await studioWith(source), posix = process.platform !== "win32";
  const outside = mkdtempSync(join(tmpdir(), "ecm-out-"));
  const add = async (studio: typeof s): Promise<Sent> => {
    await studio.act("open");
    const { body } = await studio.act("run", { text: "(one)()", at });
    const { body: { hash } } = await studio.act("preview", { id: body.lines[0].id });
    return studio.act("add", { id: body.lines[0].id, hash });
  };
  try {
    const real = join(s.dir, "sub", "real.js");
    if (posix) {
      mkdirSync(join(s.dir, "sub"));
      writeFileSync(real, source);
      chmodSync(real, 0o750);
      rmSync(s.file);
      symlinkSync(real, s.file);
    }
    assert.equal((await add(s)).status, 200);
    assert.equal(readFileSync(s.file, "utf8"), source.replace('")\r\n', '")\r\n    ;(one)();\r\n'));
    if (posix) {
      assert.equal(realpathSync(s.file), realpathSync(real));
      assert.equal(statSync(real).mode & 0o777, 0o750);
      // A link to a place outside of the folder is not written.
      const far = join(outside, "far.js");
      writeFileSync(far, SCENE);
      rmSync(s.file);
      symlinkSync(far, s.file);
      const got = await add(s);
      assert.equal(got.status, 409);
      assert.match(got.body.error, /outside of the folder/);
      assert.equal(readFileSync(far, "utf8"), SCENE);
    }
  } finally { s.done(); rmSync(outside, { recursive: true, force: true }); }
  const fixed = await studioWith();
  try {
    chmodSync(fixed.file, 0o444);
    if (process.getuid?.() !== 0) {
      const got = await add(fixed);
      assert.deepEqual([got.status, got.body.error], [409, "The scene file is read-only, so nothing was written."]);
      assert.equal(readFileSync(fixed.file, "utf8"), SCENE);
    }
  } finally { chmodSync(fixed.file, 0o644); fixed.done(); }
  const closed = await studioWith(SCENE), folder = dirname(closed.file);
  try {
    chmodSync(folder, 0o555);
    if (process.getuid?.() !== 0 && process.platform !== "win32") {
      const got = await add(closed);
      assert.deepEqual([got.status, got.body.error], [409, "The folder of the scene file is read-only, so nothing was written."]);
      assert.equal(readFileSync(closed.file, "utf8"), SCENE);
    }
  } finally { chmodSync(folder, 0o755); closed.done(); }
  const bytes = await studioWith(Buffer.from([0xff, 0xfe, 0x41]));
  try { assert.match((await bytes.act("open")).body.error, /not UTF-8/); } finally { bytes.done(); }
});

test("the field in a browser: run, in the strip, remove, add, undo, and a line that fails", { timeout: 120_000 }, async (t) => {
  const b = await launchBrowser();
  if (!b.ok) {
    if (process.env.ECMANIM_REQUIRE_BROWSER) assert.fail(b.reason);
    t.skip(b.reason); return;
  }
  const dir = mkdtempSync(join(root, ".tmp-studio-")), file = join(dir, "scene.js");
  const source = `import { Scene, Square, Circle, Create } from "@johnhenry/ecmanim/browser";
export default class S extends Scene {
  async construct() {
    const a = new Square({ color: "#58c4dd" });
    await this.play(new Create(a), { runTime: 0.4 });
    for (const x of [1, 2]) await this.play(a.animate.shift([x, 0, 0]), { runTime: 0.2 });
    await this.wait(0.2);
  }
}
`;
  writeFileSync(file, source);
  const studio = await startStudio({ sceneModule: relative(root, file), root, quality: "low" });
  try {
    const page = await b.browser.newPage({ viewport: { width: 900, height: 900 } });
    await page.goto(studio.url);
    const steps = (): Promise<string[]> => page.$$eval(".ecm-steps button", (all: any[]) => all.map((x) => x.textContent + ("typed" in x.dataset ? " TYPED" : "")));
    const count = (n: number): Promise<unknown> => page.waitForFunction((n: number) => document.querySelectorAll(".ecm-steps button").length === n, n, { timeout: 20_000 });
    const type = async (text: string): Promise<void> => { await page.fill(".ecm-code input", text); await page.keyboard.press("Enter"); };
    const message = (): Promise<string> => page.textContent(".ecm-code > [role=alert]");
    await count(4);
    assert.match(await page.textContent(".ecm-code form span"), /at the end/);

    // It sees the variables of the scene, and is a step of its own.
    await type("await this.play(a.animate.rotate(1), { runTime: 0.2 })");
    await count(5);
    assert.match((await steps())[4], /not in the file TYPED$/);
    assert.ok((await steps()).slice(0, 4).every((s) => !/drawn|TYPED/.test(s)), (await steps()).join("|"));

    await page.click(".ecm-steps button:nth-child(1)");
    assert.match(await page.textContent(".ecm-code form span"), /after step 1, Create Square/);
    await type("a.setColor('#ff0000')");
    await count(6);
    assert.match((await steps())[1], /^wait0\.5 s.*TYPED$/);
    await page.click(".ecm-steps button:nth-child(3)");
    assert.match(await page.textContent(".ecm-code form span"), /its line runs 2 times/);
    if (process.env.STUDIO_PICTURE) await page.screenshot({ path: process.env.STUDIO_PICTURE });

    // One that does not parse, and one that fails.
    await type("this.play(");
    await page.waitForFunction(() => document.querySelector(".ecm-code > [role=alert]")!.textContent !== "");
    assert.equal(await page.inputValue(".ecm-code input"), "this.play(", "it stays in the field");
    await page.click("text=at the end instead");
    await type("nothing.here()");
    await page.waitForFunction(() => /nothing is not defined/.test(document.querySelector(".ecm-code > [role=alert]")!.textContent!), null, { timeout: 20_000 });
    await page.click("[aria-label='Remove: nothing.here()']");
    await page.waitForFunction(() => document.querySelectorAll(".ecm-code li").length === 2);
    await page.waitForFunction(() => (document.getElementById("error") as any).hidden, null, { timeout: 20_000 });
    assert.equal(await message(), "");

    assert.equal(readFileSync(file, "utf8"), source, "nothing was written");
    await page.click("[aria-label^='Add to file: a.setColor']");
    await page.waitForSelector(".ecm-code [data-place]");
    assert.match(await page.textContent(".ecm-code [data-place]"), /As row 6 of scene\.js, with.*Create\(a\)/);
    if (process.env.STUDIO_PICTURE) await page.screenshot({ path: process.env.STUDIO_PICTURE.replace(".png", "-add.png") });
    assert.equal(readFileSync(file, "utf8"), source);
    await page.click("text=Write to scene.js");
    await count(5);
    assert.equal(readFileSync(file, "utf8"), source.replace("0.4 });\n", "0.4 });\n    a.setColor('#ff0000');\n"));
    await page.click(".ecm-code button:text(\"Undo\")");
    await page.waitForFunction(() => [...document.querySelectorAll<any>(".ecm-code button")].find((x) => x.textContent.startsWith("Undo")).hidden);
    assert.equal(readFileSync(file, "utf8"), source);

    // Another page does not have the lines.
    const other = await b.browser.newPage();
    await other.goto(studio.url);
    await other.waitForFunction(() => document.querySelectorAll(".ecm-steps button").length === 4, null, { timeout: 20_000 });
    assert.equal(await other.$$eval(".ecm-code li", (all: any[]) => all.length), 0);
    assert.ok(!existsSync(join(dir, ".scene.js.tmp")));
  } finally {
    studio.close();
    await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
