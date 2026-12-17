// Real stdio: spawn the BUILT CLI (`dist/bin/ecmanim.js mcp`) from an unrelated working directory and talk to it with
// the SDK client. Skipped, loudly, when dist/ is not built (CI builds before it tests).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { REPO, makeProject, call } from "./_util.ts";

const BIN = join(REPO, "dist", "bin", "ecmanim.js");
const SKIP = existsSync(BIN) && existsSync(join(REPO, "dist", "mcp", "server.js")) ? false : "dist/ is not built (run `npm run build` first): stdio test skipped";
const unrelatedCwd = () => realpathSync(mkdtempSync(join(tmpdir(), "ecmanim-mcp-cwd-")));

async function open(args: string[], opts: { modern?: boolean; env?: Record<string, string>; project?: ReturnType<typeof makeProject> } = {}) {
  const project = opts.project ?? makeProject(join(REPO, "dist", "node.js"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN, "mcp", "--project", project.root, ...args],
    cwd: unrelatedCwd(),
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...(opts.env ?? {}) },
    stderr: "pipe",
  });
  const client = new Client({ name: "ecmanim-stdio-test", version: "0.0.0" }, opts.modern ? { versionNegotiation: { mode: "auto" } } : undefined);
  await client.connect(transport);
  return { client, project, close: () => client.close() };
}

for (const modern of [false, true]) {
  const era = modern ? "2026-07-28 client" : "2025-era client";

  test(`stdio: tools/list and skills/list from an unrelated cwd (${era})`, { skip: SKIP }, async () => {
    const s = await open([], { modern });
    const { tools } = await s.client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "ecmanim_describe_skill", "ecmanim_get_job", "ecmanim_inspect_scene", "ecmanim_list_files", "ecmanim_list_jobs",
      "ecmanim_list_skills", "ecmanim_project_info", "ecmanim_render_scene", "ecmanim_validate_timeline",
    ]);
    const skills = new SkillsClient(s.client);
    assert.equal(skills.supported, true);
    assert.equal((await skills.list()).skills.length, 14);
    const info = await call(s.client, "ecmanim_project_info");
    assert.equal(info.data.renderEnabled, false);
    const v = await call(s.client, "ecmanim_validate_timeline", { path: "timelines/ok.json" });
    assert.equal(v.data.valid, true);
    await s.close();
  });
}

test("stdio: confinement refusals and the closed render gate", { skip: SKIP }, async () => {
  const s = await open([]);
  for (const path of ["/etc/passwd", "../outside/ok.json", "escape-dir/ok.json"]) assert.equal((await call(s.client, "ecmanim_validate_timeline", { path })).isError, true, path);
  const r = await call(s.client, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny" });
  assert.equal(r.isError, true);
  assert.match(r.text, /disabled/);
  assert.ok(!existsSync(join(s.project.root, "ecmanim-mcp-out")));
  await s.close();
});

test("stdio: --allow-render renders a PNG into the output directory", { skip: SKIP }, async () => {
  const s = await open(["--allow-render"]);
  assert.equal((await call(s.client, "ecmanim_project_info")).data.renderEnabled, true);
  const r = await call(s.client, "ecmanim_render_scene", { scene: "scenes/tiny.ts", sceneName: "Tiny", name: "viastdio" });
  assert.equal(r.isError, false, r.text);
  assert.equal(r.data.path, "ecmanim-mcp-out/viastdio.png");
  assert.equal(readFileSync(join(s.project.root, r.data.path)).subarray(1, 4).toString(), "PNG");
  await s.close();
});

test("stdio: ECMANIM_MCP_ALLOW_RENDER=1 in the server's environment enables it; other values do not", { skip: SKIP }, async () => {
  const on = await open([], { env: { ECMANIM_MCP_ALLOW_RENDER: "1" } });
  assert.equal((await call(on.client, "ecmanim_project_info")).data.renderEnabled, true);
  await on.close();
  const off = await open([], { env: { ECMANIM_MCP_ALLOW_RENDER: "yes" } });
  assert.equal((await call(off.client, "ecmanim_project_info")).data.renderEnabled, false);
  await off.close();
});

test("stdio: refuses to start without --project, with a bad project or an unknown flag, and prints nothing on stdout", { skip: SKIP }, () => {
  const run = (args: string[]) => spawnSync(process.execPath, [BIN, "mcp", ...args], { cwd: unrelatedCwd(), encoding: "utf8", input: "" });
  for (const [args, re] of [[[], /--project/], [["--project", join(tmpdir(), "ecmanim-nope-xyz")], /does not exist/], [["--project"], /needs a directory/], [["--allow-render"], /--project/], [["--bogus"], /unknown argument/]] as const) {
    const r = run([...args]);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, re);
    assert.equal(r.stdout, "", "nothing may be written to stdout (it is the protocol channel)");
  }
});
