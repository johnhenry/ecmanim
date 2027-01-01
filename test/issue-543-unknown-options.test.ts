// An option that a command does not have is an error, and so is one without its value (#543). Both were ignored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startCoordinator } from "../src/service/coordinator.ts";

const CLI = fileURLToPath(new URL("../bin/ecmanim.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "ecm-543-")));
test.after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "scene.mjs"), `console.log("the scene was loaded"); export default async (s) => { await s.wait(0.2); };`);
const run = (args: string[], env = {}) => spawnSync(process.execPath, ["--no-warnings", CLI, ...args], { encoding: "utf8", cwd: dir, timeout: 60_000, env: { ...process.env, ...env } });

test("an option that the command does not have ends it, before anything is done", () => {
  const scene = ["render", "scene.mjs"];
  for (const [args, message] of [
    [[...scene, "--nonsense"], "render: there is no option --nonsense"],
    [[...scene, "--nonsense", "5"], "render: there is no option --nonsense"],
    [[...scene, "--nonsense=1"], "render: there is no option --nonsense"],
    [[...scene, "--=5"], "render: there is no option --"],
    [[...scene, "--__proto__", "5"], "render: there is no option --__proto__"],
    [[...scene, "-x"], "render: there is no option -x"],
    [[...scene, "-sx"], "render: there is no option -x"],
    [[...scene, "--ouput", "a.mp4"], "render: there is no option --ouput (did you mean --output?)"],
    [[...scene, "--transparant"], "render: there is no option --transparant (did you mean --transparent?)"],
    [[...scene, "--sed=3"], "render: there is no option --sed (did you mean --seed?)"],
    [[...scene, "--out=x.mp4"], "render: there is no option --out (here it is --output)"],
    [[...scene, "--frame_rate", "30"], "render: there is no option --frame_rate (here it is --fps)"],
    [[...scene, "--no-open"], "render: there is no option --no-open (here it is --open=false)"],
    [[...scene, "--no-log-to-file"], "render: there is no option --no-log-to-file (here it is --log_to_file=false)"],
    [[...scene, "--no-output"], "render: there is no option --no-output"],
    [[...scene, "-g"], "render: there is no option -g (here it is --format png)"],
    [[...scene, "--save_pngs"], "render: there is no option --save_pngs (here it is --format png)"],
    [[...scene, "-w"], "render: there is no option -w (a video is written anyway)"],
    [[...scene, "--write_to_movie"], "render: there is no option --write_to_movie (a video is written anyway)"],
    [[...scene, "--config_file", "a.cfg"], "render: there is no option --config_file (here it is --config)"],
    [[...scene, "--high_quality"], "render: there is no option --high_quality (here it is --quality high)"],
    [[...scene, "--scene", ""], "render: --scene needs a value"],
    [["submit", "scene.mjs", "--webhook-secret", "example"], "submit: --webhook-secret needs --webhook <url>"],
    [[...scene, "-i"], "render: there is no option -i (here it is --format gif)"],
    [[...scene, "--project", "."], "render: there is no option --project"],
    [["plan", "scene.mjs", "-t"], "plan: there is no option -t"],
    [["cfg", "--wirte"], "cfg: there is no option --wirte (did you mean --write?)"],
    [["cache", "list", "--output_dir", "out"], "cache: there is no option --output_dir"],
    [["init", "--forced"], "init: there is no option --forced (did you mean --force?)"],
    [["plugins", "--json"], "plugins: there is no option --json"],
    [["checkhealth", "--json"], "checkhealth: there is no option --json"],
    [["validate-timeline", "--strict", "a.json"], "validate-timeline: there is no option --strict"],
    [["serve", "--project", ".", "--prot", "1"], "serve: there is no option --prot (did you mean --port?)"],
    [["worker", "--project", ".", "--coordinater=x"], "worker: there is no option --coordinater (did you mean --coordinator?)"],
    [["submit", "scene.mjs", "--wiat"], "submit: there is no option --wiat (did you mean --wait?)"],
    [["jobs", "--state", "done"], "jobs: there is no option --state (did you mean --status?)"],
    [[...scene, "--output"], "render: --output needs a value"],
    [[...scene, "-o"], "render: -o needs a value"],
    [[...scene, "-q"], "render: -q needs a value"],
    [[...scene, "--media-dir"], "render: --media-dir needs a value"],
    [["jobs", "--status"], "jobs: --status needs a value"],
  ] as Array<[string[], string]>) {
    const r = run(args);
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, "", `${message}\n`], args.join(" "));
  }
  for (const [args, message] of [
    [["--output"], "inspect: --output needs a value"], [["--scene", "--json"], "inspect: --scene needs a value"], [["-t"], "inspect: -t needs a value"], [["--from"], "inspect: --from needs a value"],
    [["--json="], "--json= needs a value"], [["--json=5"], "--json takes true or false, not 5"], [["--no-json"], "inspect: there is no option --no-json (here it is --json=false)"],
  ] as Array<[string[], string]>) {
    const r = run(["inspect", "scene.mjs", ...args]);
    assert.deepEqual([r.status, r.stdout, r.stderr], [2, "", `${message}\n`], args.join(" "));
  }
  for (const [flag, hint] of [["--time", " (did you mean --times?)"], ["--min_text_px=3", " (did you mean --min-text-px?)"], ["-x", ""]]) {
    const r = run(["inspect", "scene.mjs", flag]);
    assert.deepEqual([r.status, r.stdout, r.stderr], [2, "", `inspect: there is no option ${flag}${hint}\n`]);
  }
  assert.deepEqual(readdirSync(dir), ["scene.mjs"]);
});

test("every option in the help and in the docs is one that its command has", () => {
  const source = readFileSync(CLI, "utf8"), docs = readFileSync(new URL("../docs/cli.md", import.meta.url), "utf8");
  const help = source.slice(source.indexOf("Render options:"), source.indexOf("Render service:"));
  const table = docs.slice(docs.indexOf("### Options"), docs.indexOf("### Examples"));
  const service = docs.slice(docs.indexOf("ecmanim serve  --project"), docs.indexOf("- **`serve`** starts"));
  const names = (text: string): string[] => [...new Set([...text.matchAll(/--[a-z][a-z_-]+/g)].map(([name]) => name))];
  const known = (command: string): string[] => source.match(new RegExp(`^  "?${command}"?: [\`"]([^\`"]*)`, "m"))![1].split(/[\s|]+/);
  const has = (command: string, name: string): boolean => ["help", "preview"].includes(name) || known(command).some((key) => key.replaceAll("-", "_") === name.replaceAll("-", "_"));
  for (const name of [...names(help), ...names(table)]) assert.ok(has("render", name.slice(2)) || ["--webm", "--ouput", "--myopt"].includes(name), `render ${name}`);
  for (const line of service.split(/\n(?=ecmanim)/)) {
    const command = /^ecmanim (\w+)/.exec(line)?.[1];
    if (command) for (const name of names(line)) assert.ok(has(command, name.slice(2)), `${command} ${name}`);
  }
});

test("-p and --preview are --open, as in Manim", { skip: process.platform === "win32" && "the opener here is a script with a #! line" }, async () => {
  const opener = join(dir, "opener.mjs"), note = join(dir, "opened");
  writeFileSync(opener, `#!${process.execPath}\nimport { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(note)}, process.argv[2] + "\\n");`, { mode: 0o755 });
  const env = { ECMANIM_OPENER: opener };
  for (const flags of [["-spql"], ["-s", "--preview"]]) assert.equal(run(["render", "scene.mjs", ...flags, "-r", "64x36", "-o", "a.png"], env).status, 0);
  // The opener goes on by itself.
  const opened = (): number => { try { return readFileSync(note, "utf8").trim().split("\n").length; } catch { return 0; } };
  for (let i = 0; i < 100 && opened() < 2; i++) await new Promise((done) => setTimeout(done, 100));
  assert.equal(opened(), 2);
});

test("what comes after -- is no option of the command", () => {
  assert.equal(run(["inspect", "--json", "--", "scene.mjs"]).status, 0);
  writeFileSync(join(dir, "own.mjs"), `export async function Intro(s) { console.log(process.argv.slice(-2).join(" ")); await s.wait(0.2); } export default Intro;`);
  for (const name of [[], ["Intro"]]) {
    const r = run(["render", "own.mjs", ...name, "-s", "-r", "64x36", "-o", "own.png", "--", "--myopt", "5"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /--myopt 5/);
    assert.doesNotMatch(r.stdout + r.stderr, /not used|warning/i);
  }
});

test("submit sends the secret of the option, or that of the environment", async () => {
  let body = "";
  const server = createServer((req, res) => { body = ""; req.on("data", (d) => { body += d; }).on("end", () => { res.writeHead(201); res.end(JSON.stringify({ job: { id: "1", scene: "s" } })); }); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const submit = async (args: string[], env = {}): Promise<unknown> => {
    const child = spawn(process.execPath, ["--no-warnings", CLI, "submit", "scene.mjs", "--coordinator", `http://127.0.0.1:${(server.address() as any).port}`, ...args], { env: { ...process.env, ...env } });
    assert.equal(await new Promise((done) => child.on("exit", done)), 0);
    return JSON.parse(body).webhook;
  };
  const url = "http://127.0.0.1:9/", fromEnv = { ECMANIM_WEBHOOK_SECRET: "other" };
  assert.deepEqual(await submit(["--webhook", url, "--webhook-secret", "example"], fromEnv), { url, secret: "example" });
  assert.deepEqual(await submit(["--webhook", url], fromEnv), { url, secret: "other" });
  assert.deepEqual(await submit(["--webhook", url]), { url });
  assert.equal(await submit([], fromEnv), undefined);
  server.close();
});

test("the queue database is for its owner only, also one that was there", { skip: process.platform === "win32" && "no such modes there" }, async () => {
  const mode = (...path: string[]): string => (statSync(join(dir, ...path)).mode & 0o777).toString(8);
  const start = async (options = {}): Promise<void> => {
    const service = await startCoordinator({ projectDir: dir, port: 0, apiToken: "a", workerToken: "b", ...options });
    for (const file of readdirSync((options as any).dataDir ?? join(dir, ".ecmanim-service")).filter((name) => name.startsWith("queue.db"))) assert.equal(mode((options as any).dataDir ? "data" : ".ecmanim-service", file), "600", file);
    await service.close();
  };
  await start();
  assert.deepEqual([mode(".ecmanim-service"), mode(".ecmanim-service", "queue.db")], ["700", "600"]);
  chmodSync(join(dir, ".ecmanim-service"), 0o755); chmodSync(join(dir, ".ecmanim-service", "queue.db"), 0o644);
  await start();
  assert.deepEqual([mode(".ecmanim-service"), mode(".ecmanim-service", "queue.db")], ["700", "600"]);
  mkdirSync(join(dir, "data"), { mode: 0o755 });
  await start({ dataDir: join(dir, "data") });
  assert.deepEqual([mode("data"), mode("data", "queue.db")], ["755", "600"], "a folder that was there keeps its mode");
});

test("a database or folder whose mode cannot be changed gives a warning, and the service starts", { skip: process.platform === "win32" && "no such modes there" }, async (t) => {
  const project = join(dir, "others"), data = join(project, ".ecmanim-service"), says = t.mock.method(console, "error", () => {});
  mkdirSync(data, { recursive: true });
  const start = async (): Promise<void> => (await startCoordinator({ projectDir: project, port: 0, apiToken: "a", workerToken: "b" })).close();
  await start();
  assert.equal(says.mock.callCount(), 0);
  // As for what belongs to another user, which a test cannot make.
  const chmod = t.mock.method(fs, "chmodSync", (path: string) => { throw new Error(`EPERM: operation not permitted, chmod '${path}'`); });
  syncBuiltinESMExports();
  try { await start(); } finally { chmod.mock.restore(); syncBuiltinESMExports(); }
  const told = says.mock.calls.map((call) => String(call.arguments[0]));
  for (const path of [data, join(data, "queue.db")]) assert.ok(told.some((line) => line.startsWith(`warning: other users may be able to read ${path}: EPERM`)), path);
});
