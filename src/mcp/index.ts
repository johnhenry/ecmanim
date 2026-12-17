// `@johnhenry/ecmanim/mcp`: the ecmanim MCP server as a library. Needs the optional peers
// `@modelcontextprotocol/server` and `zod`. Not re-exported from any other entry point.
export { createEcmanimMcpServer, serveEcmanimMcpStdio, loadSkillCatalog, skillsDir, LIMITS, OUTPUT_DIR } from "./server.ts";
export type { EcmanimMcpOptions, SkillsCatalog } from "./server.ts";
