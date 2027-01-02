// The servers that listen on this computer: who gets an answer, for which files, and that no request ends them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { get } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { asksLocal, fromElsewhere, onlyLocal, requestPath, servedFile } from "../src/core/local_server.ts";
import { startCoordinator } from "../src/service/coordinator.ts";
import { startStudio } from "../src/studio.ts";

/** The status and the body of the answer to these exact lines. */
const send = (port: number, line: string, headers: string[] = [`Host: 127.0.0.1:${port}`], body = ""): Promise<{ status: number; text: string }> => new Promise((done, fail) => {
  let text = "";
  const socket = connect(port, "127.0.0.1", () => socket.write([`${line} HTTP/1.1`, ...headers, `Content-Length: ${body.length}`, "Connection: close", "", body].join("\r\n")));
  socket.setEncoding("utf8").on("data", (d) => { text += d; }).on("error", fail).on("end", () => { socket.destroy(); done({ status: Number(text.split(" ")[1]), text }); });
});
const host = (name: string): string[] => [`Host: ${name}`];

test("names of this computer, paths and files", () => {
  const at = (address: string) => ({ address: () => ({ address }) });
  for (const name of ["127.0.0.1", "127.0.1.1", "::1", "::ffff:127.0.0.1"]) assert.ok(onlyLocal(at(name)), name);
  for (const name of ["0.0.0.0", "::", "192.168.1.4", "::ffff:192.168.1.4"]) assert.ok(!onlyLocal(at(name)), name);
  assert.ok(!onlyLocal({ address: () => null }));
  assert.ok(asksLocal({ headers: { host: "MyBox:80" } }, "mybox") && !asksLocal({ headers: { host: "mybox" } }));
  const from = (method: string, headers: Record<string, string>): boolean => fromElsewhere({ method, headers: { host: "127.0.0.1:5990", ...headers } });
  for (const headers of [{}, { "content-length": "2", "content-type": "application/json; charset=utf-8" }, { origin: "http://127.0.0.1:5990" }, { origin: "https://127.0.0.1:5990", "content-type": "text/plain" }] as any[]) assert.ok(!from("POST", headers), JSON.stringify(headers));
  for (const headers of [{ "content-length": "2" }, { "transfer-encoding": "chunked" }, { "content-type": "text/plain" }, { "content-type": "application/jsonx" }, { origin: "null" }, { origin: "http://localhost:3000", "content-type": "application/json" }, { origin: "http://127.0.0.1:59901" }] as any[]) assert.ok(from("POST", headers), JSON.stringify(headers));
  for (const name of ["localhost", "LOCALHOST:80", "127.0.0.1:5173", "[::1]:1"]) assert.ok(asksLocal({ headers: { host: name } }), name);
  for (const name of [undefined, "", "evil.example:5173", "localhost.evil.example", "127.0.0.1.evil.example:1", "localhost@evil.example", "evil.example#localhost", "localhost:x", "::1", "localhost."]) assert.ok(!asksLocal({ headers: { host: name } }), name);
  assert.deepEqual([requestPath("/a%20b?c=%"), requestPath("/%"), requestPath("/%E0%A4%A"), requestPath(undefined)], ["/a b", null, null, "/"]);
  for (const p of [path.posix, path.win32]) {
    const root = p === path.win32 ? "C:\\proj" : "/proj", file = (url: string, own?: string): string | null => servedFile(p, root, url, own ? [p.join(root, own)] : []);
    assert.equal(file("/a/b.js"), p.join(root, "a/b.js"));
    for (const url of ["/.env", "/.git/config", "/a/.env", "/a/.b/c.js", "/../proj-other/x", "/../x", "/a/../.env"]) assert.equal(file(url), null, url);
    if (p === path.win32) for (const url of ["/a\\.env", "/..\\proj-other\\x", "/GIT~1/config", "/ENV~1"]) assert.equal(file(url), null, url);
    assert.equal(file("/.tmp/s/b.js", ".tmp/s/scene.js"), p.join(root, ".tmp/s/b.js"));
    for (const url of ["/.tmp/s/.env", "/.env", "/.tmp/c.js"]) assert.equal(file(url, ".tmp/s/scene.js"), null, url);
  }
});

test("Studio: another name gets nothing, files with a dot are not given, and no address ends it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ecm-local-"));
  writeFileSync(path.join(dir, "scene.js"), "export default 1;");
  writeFileSync(path.join(dir, ".env"), "SECRET=1");
  mkdirSync(path.join(dir, "sub"));
  const studio = await startStudio({ sceneModule: "scene.js", root: dir }), { port } = studio;
  try {
    for (const url of ["/", "/scene.js", "/.env", "/__studio_events", "/__studio_code"]) for (const name of ["evil.example", `evil.example:${port}`, "localhost.evil.example"]) {
      const got = await send(port, `GET ${url}`, host(name));
      assert.equal(got.status, 403, `${name}${url}`);
      assert.doesNotMatch(got.text, /SECRET|export default/);
    }
    for (const name of [`localhost:${port}`, `[::1]:${port}`, "localhost:9000"]) assert.equal((await send(port, "GET /scene.js", host(name))).status, 200, name);
    assert.equal((await send(port, "GET /scene.js", [])).status, 400);
    assert.equal((await send(port, "GET /.env")).status, 404);
    for (const [url, status] of [["/%", 400], ["/%E0%A4%A", 400], ["//", 404], ["//[", 404], ["/%00", 404], ["/sub", 404], ["/sub/", 404], ["/scene.js/x", 404], ["http://[/", 404], ["*", 404], ["/scene.js?copy=%", 200], [`/${"a".repeat(5000)}`, 404]] as const) {
      assert.equal((await send(port, `GET ${url}`)).status, status, url.slice(0, 30));
    }
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      chmodSync(path.join(dir, "scene.js"), 0);
      assert.equal((await send(port, "GET /scene.js")).status, 500);
    }
    assert.equal((await send(port, "GET /")).status, 200, "it is still there");
  } finally { studio.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("Studio for a whole network answers to every name, still without files with a dot", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ecm-local-"));
  writeFileSync(path.join(dir, "scene.js"), "export default 1;");
  writeFileSync(path.join(dir, ".env"), "SECRET=1");
  const studio = await startStudio({ sceneModule: "scene.js", root: dir, host: "0.0.0.0" });
  try {
    assert.equal((await send(studio.port, "GET /scene.js", host("mybox:1"))).status, 200);
    assert.equal((await send(studio.port, "GET /.env", host("mybox:1"))).status, 404);
    assert.equal((await send(studio.port, "GET /%", host("mybox:1"))).status, 400);
  } finally { studio.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("the render service: another name or site needs a token, and no address ends it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ecm-local-"));
  writeFileSync(path.join(dir, "scene.js"), "");
  const open = await startCoordinator({ projectDir: dir, port: 0 });
  try {
    const { port } = open, here = `Host: 127.0.0.1:${port}`;
    for (const url of ["//", "http://["]) assert.equal((await send(port, `GET ${url}`)).status, 400, url);
    for (const call of ["GET /api/v1/jobs", "POST /api/v1/jobs", "GET /api/v1/events", "POST /api/v1/worker/claim"]) {
      const json = "Content-Type: application/json";
      const other = call.startsWith("POST /api/v1/jobs") ? [[here], [here, "Content-Type: text/plain;charset=UTF-8"]] : [];
      for (const headers of [[...host(`evil.example:${port}`), json], [here, json, "Origin: http://evil.example"], [here, json, "Origin: null"], [here, json, "Origin: http://localhost:3000"], ...other]) assert.equal((await send(port, call, headers, "{}")).status, 403, `${call} ${headers}`);
    }
    assert.equal((await send(port, "GET /api/v1/jobs")).status, 200);
    assert.equal((await send(port, "GET /api/v1/jobs", [here, `Origin: http://127.0.0.1:${port}`])).status, 200);
    for (const headers of [["Host: localhost:9000", "Origin: https://localhost:9000"], [here]]) assert.equal((await send(port, "POST /api/v1/jobs", [...headers, "Content-Type: application/json"], JSON.stringify({ scene: "scene.js" }))).status, 201, `${headers}`);
    assert.equal((await send(port, "GET /healthz", host("proxy.example"))).status, 200);
  } finally { await open.close(); }
  const closed = await startCoordinator({ projectDir: dir, port: 0, apiToken: "a", workerToken: "b" });
  try {
    assert.equal((await send(closed.port, "GET /api/v1/jobs", [...host("render.example"), "Authorization: Bearer a"])).status, 200, "behind a proxy");
    assert.equal((await send(closed.port, "GET /api/v1/jobs", host("render.example"))).status, 401);
  } finally { await closed.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("other spellings of this computer as host have the same check", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ecm-local-"));
  writeFileSync(path.join(dir, "scene.js"), "export default 1;");
  for (const name of ["127.1", "2130706433", "::ffff:127.0.0.1", "0:0:0:0:0:0:0:1"]) {
    const studio = await startStudio({ sceneModule: "scene.js", root: dir, host: name }).catch(() => null);
    if (!studio) continue; // not every system has each of them
    try {
      const ask = (as: string): Promise<number> => new Promise((done, fail) => get({ host: name.startsWith("0:") ? "::1" : "127.0.0.1", port: studio.port, path: "/scene.js", headers: { host: as } }, (res) => { res.resume(); done(res.statusCode!); }).on("error", fail));
      assert.deepEqual([await ask("evil.example"), await ask(`127.0.0.1:${studio.port}`)], [403, 200], name);
    } finally { studio.close(); }
  }
  rmSync(dir, { recursive: true, force: true });
});

test("the server of the compositor example goes on after every address", async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "../examples/compositor/serve.ts")], { cwd: path.join(import.meta.dirname, ".."), env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise<void>((done, fail) => { child.stdout.once("data", () => done()); child.once("exit", () => fail(new Error("it ended"))); });
    for (const url of ["/%", "/%00", "//", "/examples", "/.git/config", "/../x", "*"]) assert.equal((await send(port, `GET ${url}`)).status, 404, url);
    assert.equal((await send(port, "GET /", host("evil.example"))).status, 403);
    assert.equal((await send(port, "GET /")).status, 200);
  } finally { child.kill(); }
});
