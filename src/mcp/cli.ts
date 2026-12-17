// `ecmanim mcp`: parse flags and start the stdio server. This file imports nothing from the optional peers at load
// time; it loads ./server.ts lazily so a missing `@modelcontextprotocol/server` or `zod` becomes an install hint.

export const MCP_USAGE = `Usage: ecmanim mcp --project <dir> [--allow-render]

Serve ecmanim to an MCP client over stdio.

  --project <dir>   Required. The only directory the server reads from or writes to.
  --allow-render    Let the agent run scene code (inspect and render tools). Off by default.
                    Same as ECMANIM_MCP_ALLOW_RENDER=1. Scene code is not sandboxed.

Environment (read by the server, never by tool arguments):
  ECMANIM_MCP_ALLOW_RENDER=1    same as --allow-render
  ECMANIM_COORDINATOR_URL       render coordinator for the job tools (\`ecmanim serve\`)
  ECMANIM_API_TOKEN             bearer token for that coordinator

Needs the optional packages: npm install @modelcontextprotocol/server zod`;

export const INSTALL_HINT =
  "ecmanim mcp needs two optional packages that are not installed: @modelcontextprotocol/server and zod.\n" +
  "Install them next to ecmanim:  npm install @modelcontextprotocol/server zod";

export interface ParsedMcpArgs {
  project?: string;
  allowRender: boolean;
  help: boolean;
}

/** Strict parser: an unknown flag is an error, so a typo never silently changes what the server allows. */
export function parseMcpArgs(argv: string[]): ParsedMcpArgs | { error: string } {
  const out: ParsedMcpArgs = { allowRender: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--allow-render") out.allowRender = true;
    else if (a === "--project") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("-")) return { error: "--project needs a directory" };
      out.project = v;
    } else if (a.startsWith("--project=")) out.project = a.slice("--project=".length);
    else return { error: `unknown argument: ${a}` };
  }
  return out;
}

const isMissingPeer = (e: unknown): boolean => {
  const err = e as { code?: string; message?: string };
  return err?.code === "ERR_MODULE_NOT_FOUND" && /@modelcontextprotocol\/|['"]zod['"]/.test(err.message ?? "");
};

/** Returns the process exit code (the server itself runs until stdin closes). */
export async function runMcpCommand(argv: string[]): Promise<number> {
  const args = parseMcpArgs(argv);
  if ("error" in args) {
    process.stderr.write(`ecmanim mcp: ${args.error}\n\n${MCP_USAGE}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(MCP_USAGE + "\n");
    return 0;
  }
  if (!args.project) {
    process.stderr.write(`ecmanim mcp: --project <dir> is required (the server only touches files inside it)\n\n${MCP_USAGE}\n`);
    return 2;
  }
  let server: typeof import("./server.ts");
  try {
    server = await import("./server.ts");
  } catch (e) {
    if (isMissingPeer(e)) {
      process.stderr.write(INSTALL_HINT + "\n");
      return 2;
    }
    throw e;
  }
  try {
    await server.serveEcmanimMcpStdio({ root: args.project, ...(args.allowRender ? { allowRender: true } : {}) });
  } catch (e) {
    process.stderr.write(`ecmanim mcp: ${(e as Error).message}\n`);
    return 2;
  }
  return 0;
}
