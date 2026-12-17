// Shared helpers for the MCP server tests: a throwaway project root, a tiny scene, and SDK clients.
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";

export const REPO = resolve(import.meta.dirname, "..", "..");

/** A scene that renders in about a second. `entry` is the node entry the scene imports (src for dev tests, dist for built ones). */
export function tinyScene(entry: string, extra = ""): string {
  return `import { Scene, Circle, Create, BLUE } from ${JSON.stringify(pathToFileURL(entry).href)};
${extra}
export class Tiny extends Scene {
  async construct() {
    const c = new Circle({ radius: 1, color: BLUE });
    await this.play(new Create(c), { runTime: 0.2 });
  }
}
`;
}

export const VALID_TIMELINE = { schemaVersion: "0.1.0", fps: 30, duration: 0, markers: [], layers: [] };

export interface Project {
  /** realpath of the project root */
  root: string;
  /** a directory OUTSIDE the root holding a scene and a timeline, used by the escape tests */
  outside: string;
}

export function makeProject(entry = join(REPO, "src", "node.ts")): Project {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "ecmanim-mcp-test-")));
  const root = join(base, "project");
  const outside = join(base, "outside");
  for (const d of [root, outside, join(root, "scenes"), join(root, "timelines"), join(root, "node_modules", "dep")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(root, "scenes", "tiny.ts"), tinyScene(entry));
  writeFileSync(join(root, "node_modules", "dep", "hidden.ts"), "export {};\n");
  writeFileSync(join(root, "timelines", "ok.json"), JSON.stringify(VALID_TIMELINE));
  writeFileSync(join(root, "timelines", "bad.json"), JSON.stringify({ schemaVersion: "0.1.0", fps: -1 }));
  writeFileSync(join(root, "timelines", "notjson.json"), "{ nope");
  writeFileSync(join(root, "notes.txt"), "not a scene\n");
  writeFileSync(join(outside, "scene.ts"), tinyScene(entry));
  writeFileSync(join(outside, "ok.json"), JSON.stringify(VALID_TIMELINE));
  symlinkSync(outside, join(root, "escape-dir"));
  symlinkSync(join(outside, "scene.ts"), join(root, "escape-file.ts"));
  symlinkSync(join(root, "scenes", "tiny.ts"), join(root, "inside-link.ts"));
  return { root, outside };
}

/** Connect an SDK client to a server over an in-memory pair. `modern` selects the 2026-07-28 protocol era; the default client speaks the 2025 era. */
export async function connect(server: { connect(t: any): Promise<void> }, modern = false): Promise<Client> {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "ecmanim-test", version: "0.0.0" }, modern ? { versionNegotiation: { mode: "auto" } } : undefined);
  await client.connect(ct);
  return client;
}

export interface ToolOut {
  isError: boolean;
  text: string;
  data: any;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolOut> {
  const r: any = await client.callTool({ name, arguments: args });
  const text = (r.content ?? []).map((c: any) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return { isError: Boolean(r.isError), text, data: r.structuredContent };
}
