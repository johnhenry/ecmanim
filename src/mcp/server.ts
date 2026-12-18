// The ecmanim MCP server. This module statically imports the optional peers (`@modelcontextprotocol/server`, `zod`), so
// nothing in the core library, the browser entries or the bin's other commands may import it at load time: `ecmanim mcp`
// loads it lazily (see cli.ts) and prints an install hint when a peer is missing.
//
// Safety model, in one place:
//  * Everything an agent names is a path relative to ONE declared project root (confine.ts).
//  * Tools that run scene code (inspect, render) are listed but refuse to run unless the person who started the
//    server opted in (--allow-render or ECMANIM_MCP_ALLOW_RENDER=1). They run in a child process (runner.ts) with a
//    fixed argv, a scrubbed environment, a hard timeout and capped output. There is no sandbox: scene code is code.
//  * Renders write only to <root>/ecmanim-mcp-out/, never overwrite, and are capped in size, resolution, fps and time.
//  * A coordinator URL/token come from the server's environment only and are never returned.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, lstatSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { nodeSkillFiles } from "@modelcontextprotocol/server/ext/skills/node";
import { z } from "zod";
import { validateTimeline } from "../timeline/validate.ts";
import { ConfinementError, ensureOutputDir, looksLikePng, openRoot, readRegularFileCapped, resolveInRoot, toRel } from "./confine.ts";
import { CoordinatorError, JOB_ID_RE, JOB_STATE_VALUES, coordinatorFromEnv, type CoordinatorClient } from "./jobs.ts";
import { renderChildEntry, runCli, type RunResult } from "./runner.ts";

/** The skills folder shipped with the package. src/mcp/ and dist/mcp/ are both two levels below the package root. */
export const skillsDir: string = fileURLToPath(new URL("../../skills", import.meta.url));
const PKG = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8")) as { name: string; version: string };

export type SkillsCatalog = Awaited<ReturnType<typeof SkillsExtension.load>>;

/** Load the bundled skills. Strict: a malformed skill fails loudly instead of being skipped. */
export function loadSkillCatalog(): Promise<SkillsCatalog> {
  return SkillsExtension.load(nodeSkillFiles(skillsDir), { strict: true });
}

/** Hard limits. Not configurable by the agent; the person running the server can only turn the whole feature on or off. */
export const LIMITS = {
  maxWidth: 1280,
  maxHeight: 720,
  minDimension: 16,
  defaultWidth: 640,
  defaultHeight: 360,
  maxFps: 30,
  defaultFps: 15,
  maxTimeoutSeconds: 300,
  defaultTimeoutSeconds: 120,
  maxOutputBytes: 64 * 1024 * 1024,
  maxTimelineBytes: 5 * 1024 * 1024,
  /** A PNG still at or under this size is returned inline as MCP image content; larger files are returned by path only. */
  maxInlineImageBytes: 1024 * 1024,
} as const;

/** The only directory renders write to, directly under the project root. */
export const OUTPUT_DIR = "ecmanim-mcp-out";

export interface EcmanimMcpOptions {
  /** The project directory every path is confined to (required). */
  root: string;
  /** Allow tools that run scene code. Default: ECMANIM_MCP_ALLOW_RENDER=1 in `env`, else off. */
  allowRender?: boolean;
  /** The environment the server reads its opt-in and coordinator settings from. Default: process.env. */
  env?: NodeJS.ProcessEnv;
  /** Lower the inline-image cap for PNG stills (bytes). Cannot exceed LIMITS.maxInlineImageBytes (1 MiB). */
  maxInlineImageBytes?: number;
  /** A catalog from loadSkillCatalog() to reuse across servers; loaded when omitted. */
  skills?: SkillsCatalog;
}

// ---- result helpers ---------------------------------------------------------------------------------------

interface ToolResult {
  [x: string]: unknown;
  content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const ok = (data: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

const SAFE_ERRORS = [ConfinementError, CoordinatorError];
function failFrom(e: unknown): ToolResult {
  if (SAFE_ERRORS.some((c) => e instanceof c)) return fail((e as Error).message);
  return fail("internal error while running the tool; the server's stderr has details");
}

const PKG_ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
/** Keep absolute paths out of anything returned to the agent: the project root, this install and the home directory. */
const redact = (text: string, root: string): string => {
  let out = text.split(root).join("<project>");
  if (PKG_ROOT.length > 1) out = out.split(PKG_ROOT).join("<ecmanim>");
  const home = homedir();
  if (home.length > 1) out = out.split(home).join("~");
  return out;
};
const tail = (text: string, n: number): string => (text.length > n ? "..." + text.slice(text.length - n) : text);

// ---- input schemas ----------------------------------------------------------------------------------------

const SCENE_EXT = new Set([".ts", ".js", ".mjs", ".mts"]);
const sceneNameSchema = z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/, "an exported name: letters, digits, _ and $").optional();
const timeoutSchema = z.number().int().min(1).max(LIMITS.maxTimeoutSeconds).default(LIMITS.defaultTimeoutSeconds);
const TIMES_RE = /^(?:\d+(?:\.\d+)?|end)(?:,(?:\d+(?:\.\d+)?|end))*$/;

// "run" tools execute unsandboxed scene code, which can reach the network and run programs: open world.
const annotations = (kind: "read" | "run", openWorld = false) =>
  kind === "read"
    ? { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: openWorld }
    : { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

const REFUSED =
  "Running scene code is disabled on this server. This tool executes the scene's own code, so the person who started the server must opt in; " +
  "ask the person whether to allow it. Do not try to work around this. The read-only tools (project_info, list_files, validate_timeline, skills, jobs) still work.";

// ---- server -----------------------------------------------------------------------------------------------

export async function createEcmanimMcpServer(opts: EcmanimMcpOptions): Promise<McpServer> {
  const env = opts.env ?? process.env;
  const root = openRoot(opts.root);
  const inlineCap = Math.max(0, Math.min(Math.floor(opts.maxInlineImageBytes ?? LIMITS.maxInlineImageBytes), LIMITS.maxInlineImageBytes));
  const renderEnabled = opts.allowRender ?? env.ECMANIM_MCP_ALLOW_RENDER === "1";
  let coordinator: CoordinatorClient | null = null;
  let coordinatorError: string | null = null;
  try {
    coordinator = coordinatorFromEnv(env);
  } catch (e) {
    coordinatorError = (e as Error).message;
  }
  const catalog = opts.skills ?? (await loadSkillCatalog());

  const server = new McpServer(
    { name: "ecmanim", version: PKG.version },
    {
      instructions:
        "ecmanim MCP server. Start with ecmanim_project_info, then ecmanim_list_files and ecmanim_validate_timeline (read-only). " +
        "ecmanim_inspect_scene and ecmanim_render_scene run scene code and only work when the person who started the server enabled them; " +
        "if they are refused, ask the person, do not look for a workaround. Read the ecmanim-mcp skill (ecmanim_describe_skill or skills/get) for the workflow.",
    },
  );
  catalog.attach(server);

  let busy = false;
  const gate = (): ToolResult | null => (renderEnabled ? null : fail(REFUSED));

  // -- project_info
  server.registerTool(
    "ecmanim_project_info",
    {
      title: "Project info",
      description:
        "Report this server's project name, whether the scene-running tools are enabled, the output directory and hard limits, and whether a render coordinator is configured. Call this first.",
      inputSchema: z.object({}).strict(),
      annotations: annotations("read"),
    },
    () =>
      ok({
        server: PKG.name,
        version: PKG.version,
        project: basename(root),
        renderEnabled,
        outputDir: OUTPUT_DIR,
        limits: {
          maxWidth: LIMITS.maxWidth,
          maxHeight: LIMITS.maxHeight,
          maxFps: LIMITS.maxFps,
          maxTimeoutSeconds: LIMITS.maxTimeoutSeconds,
          maxOutputBytes: LIMITS.maxOutputBytes,
          qualities: ["low", "medium"],
          formats: ["png", "gif", "mp4", "webm"],
        },
        coordinatorConfigured: coordinator !== null,
        ...(coordinatorError ? { coordinatorProblem: coordinatorError } : {}),
      }),
  );

  // -- list_files
  server.registerTool(
    "ecmanim_list_files",
    {
      title: "List scene and timeline files",
      description:
        "List scene source files (.ts, .js, .mjs, .mts) and JSON files that may be timelines under the project root (or a subdirectory). Skips node_modules, dot-directories, the output directory and symlinks. Reads no file contents and runs no code.",
      inputSchema: z.object({ dir: z.string().optional().describe("subdirectory, relative to the project root") }).strict(),
      annotations: annotations("read"),
    },
    ({ dir }) => {
      try {
        const start = dir === undefined || dir === "" || dir === "." ? root : resolveInRoot(root, dir, { kind: "dir" });
        const scenes: string[] = [];
        const timelines: string[] = [];
        const CAP = 500;
        const walk = (d: string, depth: number): void => {
          if (depth > 6) return;
          for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
            if (e.isSymbolicLink()) continue;
            const full = join(d, e.name);
            if (e.isDirectory()) {
              if (e.name === "node_modules" || e.name.startsWith(".") || (d === root && e.name === OUTPUT_DIR)) continue;
              walk(full, depth + 1);
            } else if (e.isFile()) {
              const ext = extname(e.name);
              if (SCENE_EXT.has(ext) && !e.name.endsWith(".d.ts") && scenes.length < CAP) scenes.push(toRel(root, full));
              else if (ext === ".json" && !/^(package(-lock)?|tsconfig.*|.*\.config)\.json$/.test(e.name) && timelines.length < CAP) timelines.push(toRel(root, full));
            }
          }
        };
        walk(start, 0);
        return ok({ scenes, timelines, truncated: scenes.length >= CAP || timelines.length >= CAP });
      } catch (e) {
        return failFrom(e);
      }
    },
  );

  // -- validate_timeline
  server.registerTool(
    "ecmanim_validate_timeline",
    {
      title: "Validate a timeline",
      description:
        "Check a timeline JSON file (as written by `ecmanim render --timeline`) against the timeline schema. Pure data check: no scene code runs. An invalid document is a normal result with valid=false and the errors by JSON pointer.",
      inputSchema: z.object({ path: z.string().describe("timeline JSON file, relative to the project root") }).strict(),
      annotations: annotations("read"),
    },
    ({ path }) => {
      try {
        if (extname(path).toLowerCase() !== ".json") return fail("a timeline is a .json file");
        const file = resolveInRoot(root, path, { kind: "file" });
        if (statSync(file).size > LIMITS.maxTimelineBytes) return fail(`timeline is larger than ${LIMITS.maxTimelineBytes} bytes`);
        let doc: any;
        try {
          doc = JSON.parse(readFileSync(file, "utf8"));
        } catch (e) {
          // V8's parse errors quote the start of the text; never echo file content back to the agent.
          return fail(`${path} is not valid JSON`);
        }
        const { valid, errors } = validateTimeline(doc);
        return ok({ path, valid, schemaVersion: doc?.schemaVersion ?? null, errorCount: errors.length, errors: errors.slice(0, 50) });
      } catch (e) {
        return failFrom(e);
      }
    },
  );

  // -- skills tools (for clients without the Skills extension)
  server.registerTool(
    "ecmanim_list_skills",
    {
      title: "List ecmanim skills",
      description: "List the ecmanim authoring skills bundled with this server: name, one-line description and URI. The same skills are served over the MCP Skills extension (skills/list).",
      inputSchema: z.object({}).strict(),
      annotations: annotations("read"),
    },
    () =>
      ok({
        skills: catalog.entries.map((s) => ({ name: String(s.frontmatter.name), description: String(s.frontmatter.description), uri: s.uri })),
      }),
  );

  server.registerTool(
    "ecmanim_describe_skill",
    {
      title: "Read an ecmanim skill",
      description: "Return one bundled skill's SKILL.md (frontmatter fields and full text) by name. Use ecmanim_list_skills for the names; start with ecmanim-mcp.",
      inputSchema: z.object({ name: z.string().max(100) }).strict(),
      annotations: annotations("read"),
    },
    ({ name }) => {
      const entry = catalog.entries.find((s) => String(s.frontmatter.name) === name);
      if (!entry) return fail(`no such skill: ${JSON.stringify(name.slice(0, 60))}. Call ecmanim_list_skills for the names.`);
      const body = readFileSync(join(skillsDir, String(entry.frontmatter.name), "SKILL.md"), "utf8");
      return ok({ name, description: String(entry.frontmatter.description), uri: entry.uri, body });
    },
  );

  // -- coordinator tools (read-only)
  const needCoordinator = (): { client: CoordinatorClient } | { refusal: ToolResult } => {
    if (coordinator) return { client: coordinator };
    return { refusal: fail(coordinatorError ?? "No render coordinator is configured. The person running this server sets ECMANIM_COORDINATOR_URL (and ECMANIM_API_TOKEN) in the server's environment; they cannot be passed as tool arguments.") };
  };

  server.registerTool(
    "ecmanim_list_jobs",
    {
      title: "List coordinator jobs",
      description:
        "List render jobs on the configured ecmanim coordinator (`ecmanim serve`), optionally by state. Each job shows its state, scene, progress and whether an artifact exists. Read-only; the coordinator address and token come from the server's environment and are never shown.",
      inputSchema: z.object({ state: z.enum(JOB_STATE_VALUES as [string, ...string[]]).optional() }).strict(),
      annotations: annotations("read", true),
    },
    async ({ state }) => {
      const c = needCoordinator();
      if ("refusal" in c) return c.refusal;
      try {
        const jobs = await c.client.listJobs(state);
        return ok({ count: jobs.length, jobs });
      } catch (e) {
        return failFrom(e);
      }
    },
  );

  server.registerTool(
    "ecmanim_get_job",
    {
      title: "Get a coordinator job",
      description: "Get one render job from the configured coordinator by id: state, progress, error and the artifact's API path when done. Read-only; does not download the artifact.",
      inputSchema: z.object({ id: z.string().regex(JOB_ID_RE, "a job id as returned by ecmanim_list_jobs") }).strict(),
      annotations: annotations("read", true),
    },
    async ({ id }) => {
      const c = needCoordinator();
      if ("refusal" in c) return c.refusal;
      try {
        return ok({ job: await c.client.getJob(id) });
      } catch (e) {
        return failFrom(e);
      }
    },
  );

  // -- gated: inspect_scene
  const withRun = async (fn: () => Promise<ToolResult>): Promise<ToolResult> => {
    if (busy) return fail("another scene run is in progress on this server; wait for it to finish");
    busy = true;
    try {
      return await fn();
    } catch (e) {
      return failFrom(e);
    } finally {
      busy = false;
    }
  };
  const describeFailure = (what: string, r: RunResult, timeoutSeconds: number): ToolResult => {
    if (r.timedOut) return fail(`${what} timed out after ${timeoutSeconds} s and was killed. Simplify the scene or raise timeoutSeconds (the maximum is ${LIMITS.maxTimeoutSeconds}).`);
    const msg = redact(tail(r.stderr.trim(), 2000), root);
    return fail(`${what} failed (exit ${r.code ?? r.signal}).${msg ? "\n" + msg : ""}`);
  };

  server.registerTool(
    "ecmanim_inspect_scene",
    {
      title: "Inspect a scene (runs scene code)",
      description:
        "Run a scene without encoding and report layout problems (cut off, off-screen, text overlap, small text, crossing, covered) by object name and file:line. " +
        "THIS EXECUTES THE SCENE FILE'S CODE with no sandbox, so it is disabled unless the person who started the server enabled it; if refused, ask the person, do not work around it.",
      inputSchema: z
        .object({
          scene: z.string().describe("scene file (.ts .js .mjs .mts), relative to the project root"),
          sceneName: sceneNameSchema.describe("exported scene class or function name; default export or first scene when omitted"),
          times: z.string().max(100).regex(TIMES_RE, 'scene times in seconds, comma separated, or "end", e.g. "1.5,8,end"').optional(),
          fps: z.number().int().min(1).max(LIMITS.maxFps).default(LIMITS.defaultFps),
          timeoutSeconds: timeoutSchema,
        })
        .strict(),
      annotations: annotations("run"),
    },
    ({ scene, sceneName, times, fps, timeoutSeconds }) => {
      const refused = gate();
      if (refused) return refused;
      return withRun(async () => {
        const file = resolveInRoot(root, scene, { kind: "file" });
        if (!SCENE_EXT.has(extname(file))) return fail("scene must be a .ts, .js, .mjs or .mts file");
        const argv = ["inspect", file, ...(sceneName ? [sceneName] : []), "--json", "--fps", String(fps), ...(times ? ["-t", times] : [])];
        const r = await runCli(argv, { cwd: root, timeoutMs: timeoutSeconds * 1000, env });
        if (r.timedOut || (r.code !== 0 && r.code !== 1)) return describeFailure("inspect", r, timeoutSeconds);
        if (r.stdoutTruncated) return fail("the inspection report is too large; narrow it with times");
        let report: any;
        try {
          report = JSON.parse(r.stdout);
        } catch {
          return fail("inspect did not produce a JSON report");
        }
        const problems: unknown[] = Array.isArray(report.problems) ? report.problems : [];
        return ok({
          ok: report.ok === true,
          exit: r.code === 0 ? "clean" : "problems",
          counts: report.counts,
          sceneDuration: report.sceneDuration ?? null,
          fps: report.fps,
          framesMeasured: Array.isArray(report.samples) ? report.samples.length : 0,
          ...(JSON.parse(redact(JSON.stringify({
            problems: problems.slice(0, 30),
            problemsTruncated: problems.length > 30,
            notes: Array.isArray(report.notes) ? report.notes.slice(0, 10) : [],
            proof: report.proof?.note ?? null,
          }), root)) as Record<string, unknown>),
        });
      });
    },
  );

  // -- gated: render_scene
  server.registerTool(
    "ecmanim_render_scene",
    {
      title: "Render a scene (runs scene code)",
      description:
        `Render a scene to a still PNG, GIF, MP4 or WebM inside the project's ${OUTPUT_DIR}/ directory and return its path, size and SHA-256. A PNG still of at most ${LIMITS.maxInlineImageBytes} bytes is also returned inline as an image so you can look at it; GIF, MP4 and WebM are never inlined. Capped at ${LIMITS.maxWidth}x${LIMITS.maxHeight}, ${LIMITS.maxFps} fps, low or medium quality, ${LIMITS.maxTimeoutSeconds} s; never overwrites. ` +
        "THIS EXECUTES THE SCENE FILE'S CODE with no sandbox, so it is disabled unless the person who started the server enabled it; if refused, ask the person, do not work around it.",
      inputSchema: z
        .object({
          scene: z.string().describe("scene file (.ts .js .mjs .mts), relative to the project root"),
          sceneName: sceneNameSchema.describe("exported scene class or function name; default export or first scene when omitted"),
          format: z.enum(["png", "gif", "mp4", "webm"]).default("png").describe("png renders only the final frame"),
          quality: z.enum(["low", "medium"]).default("low"),
          width: z.number().int().min(LIMITS.minDimension).max(LIMITS.maxWidth).optional().describe(`default ${LIMITS.defaultWidth}; give width and height together`),
          height: z.number().int().min(LIMITS.minDimension).max(LIMITS.maxHeight).optional(),
          fps: z.number().int().min(1).max(LIMITS.maxFps).default(LIMITS.defaultFps),
          name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, "letters, digits, - and _ only, no extension").optional().describe("output file name without extension; defaults to <scene>-<SceneName>"),
          timeoutSeconds: timeoutSchema,
        })
        .strict(),
      annotations: annotations("run"),
    },
    ({ scene, sceneName, format, quality, width, height, fps, name, timeoutSeconds }) => {
      const refused = gate();
      if (refused) return refused;
      if ((width === undefined) !== (height === undefined)) return fail("give width and height together, or neither");
      return withRun(async () => {
        const file = resolveInRoot(root, scene, { kind: "file" });
        if (!SCENE_EXT.has(extname(file))) return fail("scene must be a .ts, .js, .mjs or .mts file");
        const w = width ?? LIMITS.defaultWidth;
        const h = height ?? LIMITS.defaultHeight;
        const stem = (name ?? `${basename(file, extname(file))}-${sceneName ?? "default"}`).replace(/[^A-Za-z0-9_-]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64) || "render";
        const outDir = ensureOutputDir(root, OUTPUT_DIR);
        const outFile = join(outDir, `${stem}.${format}`);
        // lstat, not exists: a dangling symlink planted at this name would otherwise be written through.
        let taken = true;
        try { lstatSync(outFile); } catch { taken = false; }
        if (taken) return fail(`${OUTPUT_DIR}/${stem}.${format} already exists; pick another name (renders never overwrite)`);
        const before = new Set(readdirSync(outDir));
        // A failed or killed render can leave partial files (encoder temp files); remove what this run created.
        const cleanup = (keep?: string): void => {
          for (const n of readdirSync(outDir)) if (!before.has(n) && join(outDir, n) !== keep) rmSync(join(outDir, n), { force: true, recursive: true });
        };
        const childOptions = JSON.stringify({ output: outFile, quality, format, width: w, height: h, fps });
        const t0 = Date.now();
        const r = await runCli([file, sceneName ?? "", childOptions], { script: renderChildEntry(), cwd: outDir, timeoutMs: timeoutSeconds * 1000, env });
        if (r.timedOut || r.code !== 0) {
          cleanup();
          return describeFailure("render", r, timeoutSeconds);
        }
        let st;
        try { st = lstatSync(outFile); } catch { cleanup(); return fail("the render finished but produced no output; check that the file exports a Scene with that sceneName"); }
        if (!st.isFile()) { cleanup(); return fail("the render did not produce a regular file"); }
        if (st.size > LIMITS.maxOutputBytes) {
          cleanup();
          return fail(`the output was larger than ${LIMITS.maxOutputBytes} bytes and was deleted; use a shorter scene, lower fps or a smaller size`);
        }
        const bytes = readFileSync(outFile);
        cleanup(outFile); // leftovers next to the finished file, if any
        const result = ok({
          path: toRel(root, outFile),
          format,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
          resolution: [w, h],
          fps,
          quality,
          elapsedMs: Date.now() - t0,
        });
        // Additive: the text block and structuredContent above are unchanged; extra blocks follow them.
        const rel = toRel(root, outFile);
        if (format !== "png") {
          result.content.push({ type: "text", text: `${format} output is not inlined: only PNG stills are returned as images. The file is at ${rel}.` });
        } else if (bytes.length > inlineCap) {
          result.content.push({ type: "text", text: `The PNG is ${bytes.length} bytes, over the ${inlineCap} byte inline limit, so it is not inlined. The file is at ${rel}; render a smaller size to see it.` });
        } else {
          try {
            // Re-open the file defensively (not the earlier path-based read): regular file, directly in the output dir, size-capped.
            const img = readRegularFileCapped(outDir, outFile, inlineCap);
            if (!img.equals(bytes)) throw new ConfinementError("the output changed after it was written");
            if (!looksLikePng(img, LIMITS.maxWidth, LIMITS.maxHeight)) throw new ConfinementError("the file is not a valid PNG");
            result.content.push({ type: "image", data: img.toString("base64"), mimeType: "image/png" });
          } catch (e) {
            const why = e instanceof ConfinementError ? e.message : "it could not be read";
            result.content.push({ type: "text", text: `The PNG was not inlined (${why}). The file is at ${rel}.` });
          }
        }
        return result;
      });
    },
  );

  return server;
}

/** Serve over stdio (both protocol eras). Resolves when the connection ends. */
export async function serveEcmanimMcpStdio(opts: EcmanimMcpOptions): Promise<void> {
  const skills = opts.skills ?? (await loadSkillCatalog());
  const root = openRoot(opts.root); // fail before connecting, not on the first tool call
  const renderOn = opts.allowRender ?? (opts.env ?? process.env).ECMANIM_MCP_ALLOW_RENDER === "1";
  // stdout belongs to the protocol: everything human-readable goes to stderr.
  process.stderr.write(`ecmanim mcp: serving ${basename(root)}/ over stdio; scene-running tools ${renderOn ? "ENABLED" : "disabled"}\n`);
  await new Promise<void>((resolveServe) => {
    const handle = serveStdio(() => createEcmanimMcpServer({ ...opts, skills }), {
      onerror: (e) => process.stderr.write(`ecmanim mcp: ${e.message}\n`),
    });
    process.stdin.once("end", () => { void handle.close().finally(resolveServe); });
    process.stdin.once("close", () => { void handle.close().finally(resolveServe); });
  });
}
