// MCP server tests over an in-memory transport, for a 2025-era client and a 2026-07-28 client.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { createEcmanimMcpServer, skillsDir } from "../../src/mcp/server.ts";
import { startCoordinator } from "../../src/service/coordinator.ts";
import { connect, call, makeProject, tinyScene, REPO } from "./_util.ts";

const READ_ONLY = ["ecmanim_project_info", "ecmanim_list_files", "ecmanim_validate_timeline", "ecmanim_list_skills", "ecmanim_describe_skill", "ecmanim_list_jobs", "ecmanim_get_job"];
const GATED = ["ecmanim_inspect_scene", "ecmanim_render_scene"];
const OUT = "ecmanim-mcp-out";

async function server(over: Record<string, unknown> = {}) {
  const p = makeProject();
  const s = await createEcmanimMcpServer({ root: p.root, env: {}, ...over });
  return { p, s };
}

// ---- tools/list ---------------------------------------------------------------------------------------------

for (const modern of [false, true]) {
  const era = modern ? "2026-07-28 client" : "2025-era client";

  test(`tools/list names and honest annotations (${era})`, async () => {
    const { s } = await server();
    const c = await connect(s, modern);
    const { tools } = await c.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...READ_ONLY, ...GATED].sort());
    for (const t of tools) {
      assert.ok((t.description ?? "").length > 40, `${t.name} has a real description`);
      const a: any = t.annotations ?? {};
      if (READ_ONLY.includes(t.name)) {
        assert.equal(a.readOnlyHint, true, `${t.name} readOnlyHint`);
        assert.equal(a.destructiveHint, false, `${t.name} destructiveHint`);
        assert.equal(a.idempotentHint, true, `${t.name} idempotentHint`);
      } else {
        assert.equal(a.readOnlyHint, false, `${t.name} readOnlyHint`);
        assert.equal(a.destructiveHint, true, `${t.name} runs unsandboxed scene code`);
        assert.equal(a.idempotentHint, false, `${t.name} idempotentHint`);
      }
      // coordinator tools call out; scene-running tools execute unsandboxed code that can reach the network
      assert.equal(a.openWorldHint, t.name === "ecmanim_list_jobs" || t.name === "ecmanim_get_job" || GATED.includes(t.name), `${t.name} openWorldHint`);
    }
    // the gated tools never take a free-form command, argv, env, output path or coordinator detail
    for (const t of tools.filter((x) => GATED.includes(x.name))) {
      const props = Object.keys((t.inputSchema as any).properties ?? {});
      for (const bad of ["argv", "args", "command", "cmd", "env", "output", "outputPath", "cwd", "config", "coordinator", "token", "url"]) assert.ok(!props.includes(bad), `${t.name} has no ${bad} parameter`);
      assert.equal((t.inputSchema as any).additionalProperties, false, `${t.name} rejects unknown keys`);
    }
    await c.close();
  });
}

test("the server is not created without a project root", async () => {
  await assert.rejects(createEcmanimMcpServer({ root: undefined as any, env: {} }), /--project/);
  await assert.rejects(createEcmanimMcpServer({ root: "", env: {} }), /--project/);
});

// ---- read-only tools and path confinement -------------------------------------------------------------------

test("project_info reports limits and the gate state without leaking the absolute root", async () => {
  const { p, s } = await server();
  const c = await connect(s);
  const r = await call(c, "ecmanim_project_info");
  assert.equal(r.isError, false);
  assert.equal(r.data.renderEnabled, false);
  assert.equal(r.data.coordinatorConfigured, false);
  assert.equal(r.data.outputDir, OUT);
  assert.ok(r.data.limits.maxWidth <= 1280 && r.data.limits.maxFps <= 30 && r.data.limits.maxTimeoutSeconds <= 300);
  assert.ok(!r.text.includes(p.root), "absolute root is not echoed");
  await c.close();
});

test("list_files finds scenes and timelines, skips node_modules, and stays in the root", async () => {
  const { s } = await server();
  const c = await connect(s);
  const r = await call(c, "ecmanim_list_files");
  assert.equal(r.isError, false);
  assert.ok(r.data.scenes.includes("scenes/tiny.ts"));
  assert.ok(!r.data.scenes.some((f: string) => f.includes("node_modules")));
  assert.ok(!r.data.scenes.includes("escape-dir/scene.ts"), "symlinked directories are not followed");
  assert.ok(r.data.timelines.includes("timelines/ok.json"));
  const sub = await call(c, "ecmanim_list_files", { dir: "scenes" });
  assert.deepEqual(sub.data.scenes, ["scenes/tiny.ts"]);
  for (const dir of ["..", "/etc", "escape-dir", "../outside"]) assert.equal((await call(c, "ecmanim_list_files", { dir })).isError, true, dir);
  await c.close();
});

test("validate_timeline: valid, invalid, unreadable", async () => {
  const { s } = await server();
  const c = await connect(s);
  const ok = await call(c, "ecmanim_validate_timeline", { path: "timelines/ok.json" });
  assert.equal(ok.isError, false);
  assert.equal(ok.data.valid, true);
  assert.equal(ok.data.schemaVersion, "0.1.0");
  const bad = await call(c, "ecmanim_validate_timeline", { path: "timelines/bad.json" });
  assert.equal(bad.isError, false, "an invalid document is a result, not a tool failure");
  assert.equal(bad.data.valid, false);
  assert.ok(bad.data.errors.length > 0 && typeof bad.data.errors[0].path === "string");
  const junk = await call(c, "ecmanim_validate_timeline", { path: "timelines/notjson.json" });
  assert.equal(junk.isError, true);
  assert.match(junk.text, /not valid JSON/);
  await c.close();
});

test("every path-taking tool refuses absolute, '..', symlink-escape and missing paths", async () => {
  const { p, s } = await server({ allowRender: true });
  const c = await connect(s);
  const bad = [join(p.outside, "ok.json"), "../outside/ok.json", "escape-dir/ok.json", "escape-file.ts", "nope.json", ""];
  for (const path of bad) {
    const r = await call(c, "ecmanim_validate_timeline", { path });
    assert.equal(r.isError, true, `validate_timeline ${path}`);
    assert.ok(!r.text.includes(p.root) && !r.text.includes(p.outside), "error text does not leak absolute paths");
  }
  for (const scene of [join(p.outside, "scene.ts"), "../outside/scene.ts", "escape-dir/scene.ts", "escape-file.ts", "scenes/missing.ts", "notes.txt", "timelines/ok.json"]) {
    for (const tool of ["ecmanim_inspect_scene", "ecmanim_render_scene"]) {
      const r = await call(c, tool, { scene });
      assert.equal(r.isError, true, `${tool} ${scene}`);
    }
  }
  assert.ok(!existsSync(join(p.root, OUT)), "a refused request creates nothing");
  await c.close();
});

// ---- the render gate ----------------------------------------------------------------------------------------

test("with the opt-in off, inspect and render are refused before any scene code runs", async () => {
  const p = makeProject();
  const marker = join(p.root, "RAN");
  writeFileSync(join(p.root, "scenes", "marks.ts"), tinyScene(join(REPO, "src", "node.ts"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran");`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {} }));
  for (const [tool, args] of [["ecmanim_inspect_scene", { scene: "scenes/marks.ts", sceneName: "Tiny" }], ["ecmanim_render_scene", { scene: "scenes/marks.ts", sceneName: "Tiny" }]] as const) {
    const r = await call(c, tool, args);
    assert.equal(r.isError, true, tool);
    assert.match(r.text, /disabled/i);
    assert.match(r.text, /ask the person/i);
    assert.doesNotMatch(r.text, /ECMANIM_MCP_ALLOW_RENDER=1/, "the refusal does not hand the agent the switch");
  }
  assert.ok(!existsSync(marker), "the scene was never imported");
  assert.ok(!existsSync(join(p.root, OUT)), "no output directory was created");
  await c.close();
});

test("the opt-in is exactly ECMANIM_MCP_ALLOW_RENDER=1 or the allowRender option", async () => {
  const p = makeProject();
  for (const [env, want] of [[{ ECMANIM_MCP_ALLOW_RENDER: "1" }, true], [{ ECMANIM_MCP_ALLOW_RENDER: "true" }, false], [{ ECMANIM_MCP_ALLOW_RENDER: "0" }, false], [{ ECMANIM_MCP_ALLOW_RENDER: "" }, false], [{}, false]] as const) {
    const c = await connect(await createEcmanimMcpServer({ root: p.root, env }));
    assert.equal((await call(c, "ecmanim_project_info")).data.renderEnabled, want, JSON.stringify(env));
    await c.close();
  }
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  assert.equal((await call(c, "ecmanim_project_info")).data.renderEnabled, true);
  await c.close();
});

test("inspect runs a scene when the opt-in is on and reports counts", async () => {
  const { s } = await server({ allowRender: true });
  const c = await connect(s);
  const r = await call(c, "ecmanim_inspect_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.exit, "clean");
  assert.deepEqual(r.data.counts, { error: 0, warning: 0, note: 0 });
  assert.ok(r.data.sceneDuration > 0);
  const missing = await call(c, "ecmanim_inspect_scene", { scene: "scenes/tiny.ts", sceneName: "Nope" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /No scene named Nope/);
  await c.close();
});

test("inspect gives the report also when the scene prints, or asks for more messages (#146)", async () => {
  const p = makeProject(), node = join(REPO, "src", "node.ts");
  writeFileSync(join(p.root, "scenes", "loud.ts"), tinyScene(node, `import { config } from ${JSON.stringify(pathToFileURL(node).href)}; config.verbosity = "DEBUG"; console.log("loading");`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: process.env, allowRender: true }));
  const r = await call(c, "ecmanim_inspect_scene", { scene: "scenes/loud.ts", sceneName: "Tiny" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.exit, "clean");
  await c.close();
});

test("render writes a PNG inside the dedicated output directory and returns path and metadata", async () => {
  const { p, s } = await server({ allowRender: true });
  const c = await connect(s);
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", format: "png", name: "first" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.path, `${OUT}/first.png`);
  assert.equal(r.data.format, "png");
  assert.deepEqual(r.data.resolution, [640, 360]);
  const file = join(p.root, r.data.path);
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  assert.equal(r.data.bytes, bytes.length);
  assert.equal(r.data.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.ok(!r.text.includes(p.root), "absolute root is not echoed");
  // nothing was written outside the output directory (the root only gained OUT)
  const before = new Set(["scenes", "timelines", "node_modules", "notes.txt", "escape-dir", "escape-file.ts", "inside-link.ts", OUT]);
  assert.deepEqual(readdirSync(p.root).filter((n) => !before.has(n)), []);
  assert.deepEqual(readdirSync(join(p.root, "..", "outside")).sort(), ["ok.json", "scene.ts"]);
  // an existing output is never overwritten
  const again = await call(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", format: "png", name: "first" });
  assert.equal(again.isError, true);
  assert.match(again.text, /already exists/);
  assert.deepEqual(readFileSync(file), bytes);
  await c.close();
});

test("render with a sceneName the file does not export is an error, never a different scene", async () => {
  const { p, s } = await server({ allowRender: true });
  const c = await connect(s);
  const r = await call(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Nope", name: "wrong" });
  assert.equal(r.isError, true);
  assert.match(r.text, /No scene named Nope .*\(found: Tiny\)/);
  assert.ok(!r.text.includes(p.root), "absolute root is redacted");
  assert.ok(!existsSync(join(p.root, OUT, "wrong.png")));
  // with no sceneName the first exported scene is used
  const ok = await call(c, "ecmanim_render_scene", { scene: "scenes/tiny.ts", name: "implicit" });
  assert.equal(ok.isError, false, ok.text);
  await c.close();
});

test("render caps: schema refuses over-limit quality, resolution, fps, timeout, formats and unsafe names", async () => {
  const { p, s } = await server({ allowRender: true });
  const c = await connect(s);
  const base = { scene: "scenes/tiny.ts", sceneName: "Tiny", format: "png" };
  const cases: Array<[string, Record<string, unknown>]> = [
    ["quality", { quality: "production" }],
    ["width", { width: 3840, height: 2160 }],
    ["tiny width", { width: 2, height: 2 }],
    ["fps", { fps: 120 }],
    ["timeout", { timeoutSeconds: 3600 }],
    ["format", { format: "mov" }],
    ["name slash", { name: "../x" }],
    ["name dotfile", { name: ".hidden" }],
    ["name ext", { name: "a.sh" }],
    ["scene name injection", { sceneName: "Tiny; rm -rf /" }],
    ["unknown key", { output: "/tmp/x.png" }],
    ["unknown key argv", { argv: ["--config", "x"] }],
  ];
  for (const [label, extra] of cases) {
    const r = await call(c, "ecmanim_render_scene", { ...base, ...extra });
    assert.equal(r.isError, true, label);
  }
  assert.ok(!existsSync(join(p.root, OUT)) || readdirSync(join(p.root, OUT)).length === 0, "nothing rendered");
  await c.close();
});

test("a render that does not finish is killed at the timeout and nothing is left behind", async () => {
  const p = makeProject();
  const pidFile = join(p.root, "pid");
  writeFileSync(join(p.root, "scenes", "hang.ts"), tinyScene(join(REPO, "src", "node.ts"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000); await new Promise(() => {});`));
  const c = await connect(await createEcmanimMcpServer({ root: p.root, env: {}, allowRender: true }));
  // On a loaded machine the child can be killed before it has loaded the scene, and then there is no pid to check
  // (#247). Such a run says nothing about the child, so try again with more time until the scene has started.
  const started = () => existsSync(pidFile) && readFileSync(pidFile, "utf8") !== "";
  for (const timeoutSeconds of [2, 8, 32, 120]) {
    const t0 = Date.now();
    const r = await call(c, "ecmanim_render_scene", { scene: "scenes/hang.ts", sceneName: "Tiny", format: "png", timeoutSeconds });
    assert.equal(r.isError, true);
    assert.ok(r.text.includes(`timed out after ${timeoutSeconds} s`), r.text);
    assert.ok(Date.now() - t0 < timeoutSeconds * 1000 + 13_000, "returns at the timeout");
    if (started()) break;
  }
  assert.ok(started(), "the scene started within the longest timeout");
  const pid = Number(readFileSync(pidFile, "utf8"));
  const gone = () => { try { process.kill(pid, 0); return false; } catch (e: any) { assert.equal(e.code, "ESRCH"); return true; } };
  for (const end = Date.now() + 10_000; !gone() && Date.now() < end;) await new Promise((r2) => setTimeout(r2, 20));
  assert.ok(gone(), "the child process is gone");
  assert.deepEqual(readdirSync(join(p.root, OUT)), [], "no partial output is left");
  await c.close();
});

test("scene code runs without the coordinator token or other secrets from the server's environment", async () => {
  const p = makeProject();
  const dump = join(p.root, "env.json");
  writeFileSync(join(p.root, "scenes", "env.ts"), tinyScene(join(REPO, "src", "node.ts"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(dump)}, JSON.stringify(Object.keys(process.env)));`));
  const keep = { ...process.env };
  process.env.ECMANIM_API_TOKEN = "sekrit-token";
  process.env.ECMANIM_COORDINATOR_URL = "http://127.0.0.1:1";
  process.env.SOME_SERVICE_API_KEY = "sekrit-key";
  process.env.GITHUB_TOKEN = "sekrit-gh";
  try {
    const c = await connect(await createEcmanimMcpServer({ root: p.root, env: process.env, allowRender: true }));
    const r = await call(c, "ecmanim_inspect_scene", { scene: "scenes/env.ts", sceneName: "Tiny" });
    assert.equal(r.isError, false, r.text);
    const keys: string[] = JSON.parse(readFileSync(dump, "utf8"));
    for (const k of ["ECMANIM_API_TOKEN", "ECMANIM_COORDINATOR_URL", "SOME_SERVICE_API_KEY", "GITHUB_TOKEN", "ECMANIM_MCP_ALLOW_RENDER"]) assert.ok(!keys.includes(k), `${k} leaked into the scene process`);
    assert.ok(keys.includes("PATH"));
    await c.close();
  } finally {
    for (const k of ["ECMANIM_API_TOKEN", "ECMANIM_COORDINATOR_URL", "SOME_SERVICE_API_KEY", "GITHUB_TOKEN"]) delete process.env[k];
    Object.assign(process.env, Object.fromEntries(Object.entries(keep).filter(([k]) => process.env[k] === undefined)));
  }
});

// ---- coordinator tools (real coordinator, env-only credentials) ---------------------------------------------

test("jobs tools: unconfigured, authorised, wrong token, bad id; the URL and token are never echoed", async () => {
  const p = makeProject();
  const none = await connect(await createEcmanimMcpServer({ root: p.root, env: {} }));
  const r0 = await call(none, "ecmanim_list_jobs");
  assert.equal(r0.isError, true);
  assert.match(r0.text, /ECMANIM_COORDINATOR_URL/);
  await none.close();

  const co = await startCoordinator({ projectDir: p.root, dataDir: join(p.root, "..", "svc"), port: 0, apiToken: "tok-123", workerToken: "w-456" });
  try {
    const submit = await fetch(`${co.url}/api/v1/jobs`, { method: "POST", headers: { authorization: "Bearer tok-123", "content-type": "application/json" }, body: JSON.stringify({ scene: "scenes/tiny.ts", exportName: "Tiny" }) });
    assert.equal(submit.status, 201);
    const id = ((await submit.json()) as any).job.id as string;

    const env = { ECMANIM_COORDINATOR_URL: co.url, ECMANIM_API_TOKEN: "tok-123" };
    const c = await connect(await createEcmanimMcpServer({ root: p.root, env }));
    assert.equal((await call(c, "ecmanim_project_info")).data.coordinatorConfigured, true);
    const list = await call(c, "ecmanim_list_jobs", { state: "queued" });
    assert.equal(list.isError, false, list.text);
    assert.equal(list.data.jobs.length, 1);
    assert.equal(list.data.jobs[0].id, id);
    assert.equal(list.data.jobs[0].scene, "scenes/tiny.ts");
    const one = await call(c, "ecmanim_get_job", { id });
    assert.equal(one.data.job.state, "queued");
    assert.equal((await call(c, "ecmanim_list_jobs", { state: "bogus" })).isError, true);
    assert.equal((await call(c, "ecmanim_get_job", { id: "../../etc" })).isError, true);
    assert.equal((await call(c, "ecmanim_get_job", { id: "job-does-not-exist" })).isError, true);
    for (const t of [list.text, one.text, JSON.stringify(list.data)]) {
      assert.ok(!t.includes("tok-123") && !t.includes(co.url) && !t.includes(String(co.port)), "no token or URL in results");
    }
    await c.close();

    const wrong = await connect(await createEcmanimMcpServer({ root: p.root, env: { ECMANIM_COORDINATOR_URL: co.url, ECMANIM_API_TOKEN: "nope-999" } }));
    const rw = await call(wrong, "ecmanim_list_jobs");
    assert.equal(rw.isError, true);
    assert.match(rw.text, /401|unauthori[sz]ed|token/i);
    assert.ok(!rw.text.includes("nope-999") && !rw.text.includes(co.url));
    await wrong.close();

    for (const url of ["file:///etc/passwd", "ftp://x", "http://user:pw@127.0.0.1:1/", "not a url"]) {
      const bad = await connect(await createEcmanimMcpServer({ root: p.root, env: { ECMANIM_COORDINATOR_URL: url } }));
      const rb = await call(bad, "ecmanim_list_jobs");
      assert.equal(rb.isError, true, url);
      assert.ok(!rb.text.includes("pw@"), "credentials in a URL are not echoed");
      await bad.close();
    }
  } finally {
    await co.close();
  }
});

// ---- skills over MCP ----------------------------------------------------------------------------------------

const EXPECTED_SKILLS = [
  "ecmanim", "ecmanim-authoring-pipeline", "ecmanim-captions-audio", "ecmanim-dataviz", "ecmanim-interchange", "ecmanim-mcp", "ecmanim-physics",
  "ecmanim-practical-authoring", "ecmanim-presentation", "ecmanim-render-cli", "ecmanim-studio", "ecmanim-subtitles", "ecmanim-timeline", "ecmanim-voiceover",
];

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

test("skillsDir is the package's skills folder and holds exactly the 14 expected skills", () => {
  assert.equal(skillsDir, join(REPO, "skills"));
  assert.deepEqual(readdirSync(skillsDir!).filter((n) => statSync(join(skillsDir!, n)).isDirectory()).sort(), EXPECTED_SKILLS);
});

for (const modern of [false, true]) {
  const era = modern ? "2026-07-28 client" : "2025-era client";

  test(`skills/list returns all 14 skills with manifests that match the bytes on disk (${era})`, async () => {
    const { s } = await server();
    const c = await connect(s, modern);
    const skills = new SkillsClient(c);
    assert.equal(skills.supported, true);
    const { skills: entries } = await skills.list();
    assert.deepEqual(entries.map((e) => String(e.frontmatter.name)).sort(), EXPECTED_SKILLS);
    for (const e of entries) {
      const name = String(e.frontmatter.name);
      assert.ok(String(e.frontmatter.description).length > 20);
      assert.equal(e.uri, `skill://${name}/SKILL.md`);
      const prefix = `skill://${name}/`;
      const res = e.resources as Array<{ uri: string; size: number; digest: string }>;
      assert.ok(Array.isArray(res));
      for (const r of res) {
        const bytes = readFileSync(join(skillsDir!, name, r.uri.slice(prefix.length)));
        assert.equal(r.size, bytes.length, `${r.uri} size`);
        assert.equal(r.digest, `sha256:${sha256(bytes)}`, `${r.uri} digest`);
      }
      const onDisk = walk(join(skillsDir!, name)).map((f) => relative(join(skillsDir!, name), f).split("\\").join("/")).sort();
      assert.deepEqual(res.map((r) => r.uri.slice(prefix.length)).sort(), onDisk, `${name} manifest lists every file and nothing else`);
    }
    await c.close();
  });

  test(`skills/get and resources/read serve files identical to disk (${era})`, async () => {
    const { s } = await server();
    const c = await connect(s, modern);
    const skills = new SkillsClient(c);
    const { skills: entries } = await skills.list();
    for (const e of entries) {
      const name = String(e.frontmatter.name);
      const { skill } = await skills.get(e.uri);
      assert.deepEqual(skill, e);
      const prefix = `skill://${name}/`;
      for (const r of e.resources as Array<{ uri: string }>) {
        const rel = r.uri.slice(prefix.length);
        const f = await skills.read(e, rel);
        assert.equal(f.verified, true);
        assert.deepEqual(Buffer.from(f.bytes), readFileSync(join(skillsDir!, name, rel)));
        const raw = await c.readResource({ uri: r.uri });
        const content: any = raw.contents[0];
        if (typeof content.text === "string") assert.equal(content.text, readFileSync(join(skillsDir!, name, rel), "utf8"));
        else assert.deepEqual(Buffer.from(content.blob, "base64"), readFileSync(join(skillsDir!, name, rel)));
      }
    }
    await c.close();
  });
}

test("skills tools list the same 14 skills and describe one", async () => {
  const { s } = await server();
  const c = await connect(s);
  const list = await call(c, "ecmanim_list_skills");
  assert.deepEqual(list.data.skills.map((x: any) => x.name).sort(), EXPECTED_SKILLS);
  const d = await call(c, "ecmanim_describe_skill", { name: "ecmanim-mcp" });
  assert.equal(d.isError, false);
  assert.equal(d.data.name, "ecmanim-mcp");
  assert.equal(d.data.body, readFileSync(join(skillsDir!, "ecmanim-mcp", "SKILL.md"), "utf8"));
  assert.equal(d.data.uri, "skill://ecmanim-mcp/SKILL.md");
  for (const name of ["../x", "nope", "ecmanim/../x", ""]) assert.equal((await call(c, "ecmanim_describe_skill", { name })).isError, true, name);
  await c.close();
});

test("each createEcmanimMcpServer call yields an independent server (one skills extension per instance)", async () => {
  const p = makeProject();
  const [a, b] = [await createEcmanimMcpServer({ root: p.root, env: {} }), await createEcmanimMcpServer({ root: p.root, env: {} })];
  assert.notEqual(a, b);
  const [ca, cb] = [await connect(a), await connect(b)];
  assert.equal((await new SkillsClient(ca).list()).skills.length, 14);
  assert.equal((await new SkillsClient(cb).list()).skills.length, 14);
  await ca.close();
  await cb.close();
});

