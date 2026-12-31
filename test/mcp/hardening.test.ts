// Regression tests for the review of the MCP server: leaks, partial outputs, runaway children and coordinator caps.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createEcmanimMcpServer } from "../../src/mcp/server.ts";
import { connect, call, makeProject, tinyScene, REPO } from "./_util.ts";

const OUT = "ecmanim-mcp-out";
const SRC_ENTRY = join(REPO, "src", "node.ts");

test("validate_timeline reads only .json files and never echoes file content in a parse error", async () => {
  const p = makeProject();
  writeFileSync(join(p.root, ".env"), "API_KEY=sk-topsecret\n");
  writeFileSync(join(p.root, "creds.json"), "API_KEY=sk-topsecret-in-json\n");
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {} }));
  const env = await call(c, "ecmanim_validate_timeline", { path: ".env" });
  assert.equal(env.isError, true);
  assert.ok(!/sk-topsecret|API_KEY/.test(env.text), env.text);
  const json = await call(c, "ecmanim_validate_timeline", { path: "creds.json" });
  assert.equal(json.isError, true);
  assert.ok(!/sk-topsecret|API_KEY/.test(json.text), json.text);
  await c.close();
});

test("a failed or killed mp4 render leaves no partial files, so the name stays usable", async () => {
  const p = makeProject();
  writeFileSync(join(p.root, "scenes", "slow.ts"), tinyScene(SRC_ENTRY).replace("runTime: 0.2", "runTime: 400"));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: { PATH: process.env.PATH ?? "" }, allowRender: true })); // ffmpeg needs PATH
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/slow.ts", sceneName: "Tiny", format: "mp4", name: "slow", timeoutSeconds: 4 });
  assert.match(r.text, /timed out/);
  assert.deepEqual(readdirSync(join(p.root, OUT)), []);
  await c.close();
});

test("a dangling symlink planted at the output name is refused, not written through", async () => {
  const p = makeProject();
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  mkdirSync(join(p.root, OUT));
  const target = join(p.outside, "planted.png");
  symlinkSync(target, join(p.root, OUT, "x.png"));
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", name: "x" });
  assert.equal(r.isError, true);
  assert.match(r.text, /already exists/);
  assert.ok(!existsSync(target), "nothing was written outside the project");
  await c.close();
});

/** The ways in which a folder can be written, in lower case: plain, with slashes, in JSON, as a file URL. */
const forms = (dir: string): string[] => [...new Set([dir, dir.replaceAll("\\", "/"), JSON.stringify(dir).slice(1, -1), pathToFileURL(dir).href])].map((x) => x.toLowerCase());

test("a path that a long message would cut in two is replaced before the cut", async () => {
  const p = makeProject(), c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  // Folder names one after the other, so that the cut at 2000 characters is in one of them.
  writeFileSync(join(p.root, "scenes", "long.ts"), tinyScene(SRC_ENTRY, `import { writeSync } from "node:fs"; writeSync(2, (${JSON.stringify(p.root)} + " ").repeat(60)); process.exit(3);`));
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/long.ts", sceneName: "Tiny" });
  assert.equal(r.isError, true);
  assert.match(r.text, /^[^\n]*\n(<project> ?)+$/);
  await c.close();
});

test("scene errors do not reveal absolute paths of the project, this install or the home directory", async () => {
  const p = makeProject();
  writeFileSync(join(p.root, "scenes", "boom.ts"), tinyScene(SRC_ENTRY, `throw new Error("boom");`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  for (const tool of ["ecmanim_render_scene", "ecmanim_inspect_scene"]) {
    const r = await call(c, tool, { scene: "scenes/boom.ts", sceneName: "Tiny" });
    assert.equal(r.isError, true, tool);
    for (const form of forms(p.root)) assert.ok(!r.text.toLowerCase().includes(form), `${tool}: project root as ${form}`);
    for (const form of forms(REPO)) assert.ok(!r.text.toLowerCase().includes(form), `${tool}: install path as ${form}`);
  }
  await c.close();
});

test("the coordinator client returns only the public job fields and caps the answer size", async () => {
  const srv = http.createServer((q, r) => {
    r.writeHead(200, { "content-type": "application/json" });
    if (q.url?.startsWith("/api/v1/jobs/huge")) {
      r.write('{"job":{"id":"huge","note":"');
      const iv = setInterval(() => r.write("a".repeat(1 << 20)), 1);
      r.on("close", () => clearInterval(iv));
      return;
    }
    r.end(JSON.stringify({ job: { id: "j1", state: "done", authToken: "tok-leak", artifactUrl: "http://x/?sig=1", scene: "a.ts", error: "e".repeat(900) } }));
  });
  await new Promise<void>((res) => srv.listen(0, "127.0.0.1", res));
  try {
    const p = makeProject();
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    const c = await connect(await createEcmanimMcpServer({ root: p.root, env: { ECMANIM_COORDINATOR_URL: url, ECMANIM_API_TOKEN: "t" } }));
    const ok = await call(c, "ecmanim_get_job", { id: "j1" });
    assert.equal(ok.isError, false);
    assert.ok(!/tok-leak|artifactUrl|authToken/.test(ok.text), ok.text);
    assert.equal(ok.data.job.error.length, 500);
    const t0 = Date.now();
    const huge = await call(c, "ecmanim_get_job", { id: "huge" });
    assert.equal(huge.isError, true);
    assert.match(huge.text, /too large/);
    assert.ok(Date.now() - t0 < 5000);
    await c.close();
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("when the client goes away mid-run the server takes the scene process down with it", async () => {
  const p = makeProject(join(REPO, "dist", "node.js"));
  if (!existsSync(join(REPO, "dist", "bin", "ecmanim.js"))) return; // needs the built bin
  const pidFile = join(p.root, "pid");
  writeFileSync(join(p.root, "scenes", "hang.ts"), tinyScene(join(REPO, "dist", "node.js"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000); await new Promise(() => {});`));
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(REPO, "dist", "bin", "ecmanim.js"), "mcp", "--project", p.root, "--allow-render"], env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" }, stderr: "pipe" });
  const client = new Client({ name: "t", version: "0" });
  await client.connect(transport);
  void client.callTool({ name: "ecmanim_render_scene", arguments: { scene: "scenes/hang.ts", sceneName: "Tiny", timeoutSeconds: 300 } }).catch(() => {});
  for (let i = 0; i < 100 && !existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(existsSync(pidFile), "the scene started");
  const pid = Number(readFileSync(pidFile, "utf8"));
  await client.close();
  for (let i = 0; i < 50; i++) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 100));
  }
  try { process.kill(-pid, "SIGKILL"); } catch { /* ignore */ }
  assert.fail("the scene process outlived the server");
});
