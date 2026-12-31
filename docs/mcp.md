---
title: "MCP server: ecmanim for agents over stdio"
description: "ecmanim mcp serves read-only project tools, an opt-in inspect and render, and the bundled skills to any MCP client, confined to one project directory."
---

# MCP server

`ecmanim mcp` serves ecmanim to an [MCP](https://modelcontextprotocol.io) client over stdio. An agent can list a
project's scenes, validate timelines, read the bundled authoring skills, look at render jobs on a coordinator,
and, only if the person who started the server allows it, inspect and render scenes.

It is built on `@modelcontextprotocol/server` 2.x. That package and `zod` are **optional peer dependencies**: the
core install does not include them, no library entry point or browser bundle imports them, and only the `mcp`
subcommand loads them (it prints the install command when they are missing).

## Start it

```bash
npm install @johnhenry/ecmanim @modelcontextprotocol/server zod
npx -p @johnhenry/ecmanim ecmanim mcp --project .
```

```json
{ "mcpServers": { "ecmanim": { "command": "npx", "args": ["-y", "-p", "@johnhenry/ecmanim", "ecmanim", "mcp", "--project", "."] } } }
```

| Flag or variable | Meaning |
|---|---|
| `--project <dir>` | Required. The only directory the server reads or writes. Startup fails without it. |
| `--allow-render` | Enable the two tools that run scene code. Same as `ECMANIM_MCP_ALLOW_RENDER=1` (exactly `1`). Off by default. |
| `ECMANIM_COORDINATOR_URL`, `ECMANIM_API_TOKEN` | Point the job tools at a coordinator (`ecmanim serve`). Read from the server's environment only. |

The server speaks both MCP protocol eras (2025-era clients and 2026-07-28 clients). Nothing but protocol messages is
written to stdout; one status line goes to stderr.

## Tools

| Tool | Runs scene code | Annotations |
|---|---|---|
| `ecmanim_project_info` | no | read-only |
| `ecmanim_list_files` | no | read-only |
| `ecmanim_validate_timeline` | no | read-only |
| `ecmanim_list_skills`, `ecmanim_describe_skill` | no | read-only |
| `ecmanim_list_jobs`, `ecmanim_get_job` | no | read-only, open-world (they call the coordinator) |
| `ecmanim_inspect_scene` | **yes** | not read-only, destructive, not idempotent, open-world (scene code is unsandboxed and can reach the network) |
| `ecmanim_render_scene` | **yes** | not read-only, destructive, not idempotent, open-world (same reason) |

Results are structured JSON (also as text). Failures are `isError` results with a message the agent can act on.

## The render gate

`ecmanim_inspect_scene` and `ecmanim_render_scene` import the scene file and run it. A scene is code, and the server
does **not** sandbox it. So both tools are listed but refuse to run, before importing anything, unless the person
who started the server opted in. The refusal tells the agent to ask the person; the agent cannot enable it from a
tool call. Turning it on is a decision about trusting every scene file under `--project`.

When it is on, each run is a child process that:

- gets a fixed argument list built from validated fields (never agent-supplied argv, a config path or an output path)
  and an environment limited to `PATH`, `HOME`, locale, temp and font variables, so no token or API key is inherited;
- is killed, with everything it started, at `timeoutSeconds` (default 120, at most 300), and also when the server exits
  (a client that disconnects mid-run does not leave a scene running). A scene that starts a process in a new session
  escapes this: scene code is not sandboxed. So does a scene on Linux and macOS when the server itself gets `SIGKILL`;
- runs one at a time per server.

The limits are fixed (`LIMITS` in the library entry): width at most 1280 and height at most 720 (default 640x360),
`fps` at most 30 (default 15), quality `low` or `medium`, output at most 64 MiB (deleted when larger). There is no
frame or duration cap beyond the timeout, because the length of a scene is only known by running it.

Renders write only into `ecmanim-mcp-out/` directly under the project root (`OUTPUT_DIR`), never overwrite an
existing file, and return the root-relative path, size and SHA-256.

### Seeing a render

An agent with no shell cannot open the file, so a **PNG still** (`format: "png"`, the default) is also returned as
MCP image content (`type: "image"`, `mimeType: "image/png"`, base64 `data`) after the usual text block. The text block
and `structuredContent` are unchanged, so existing clients keep working and clients that ignore images lose nothing.

- **Cap:** the image is inlined only when the file is at most 1 MiB (1048576 bytes, `LIMITS.maxInlineImageBytes`).
  A larger PNG is never truncated: the result keeps the path and adds a text note saying it was not inlined.
  The embedding option `maxInlineImageBytes` can only lower the cap.
- **GIF, MP4 and WebM are never inlined.** The result adds a text note saying so; the file is only at `path`.
  To look at an animation, render a PNG of the frame you care about.
- The file is read once, without following a symlink or a Windows junction, and must be a regular file with a
  single link, directly in `ecmanim-mcp-out/` and under the cap; its bytes must be
  structurally a PNG (signature, `IHDR` with dimensions within the render limits, closing `IEND`). Otherwise nothing
  is inlined and a text note says why.
- **This is not a provenance guarantee.** Scene code runs unsandboxed when rendering is enabled, so a scene can
  write whatever it likes into its own output file (any valid PNG, including one made from a file the server's user
  can read). The checks above stop the *server* from being tricked into reading something else; they do not make
  the image trustworthy. Enabling rendering already means trusting the scene code.
- The 1 MiB default is about transport, not context cost: renders are capped at 1280x720, and a typical flat
  scene is 10 to 30 KB as a PNG.

For a PNG, a result looks like this (image data shortened):

```json
{ "content": [
  { "type": "text", "text": "{ \"path\": \"ecmanim-mcp-out/first.png\", \"format\": \"png\", \"bytes\": 5760, ... }" },
  { "type": "image", "mimeType": "image/png", "data": "iVBORw0KGgoA..." } ],
  "structuredContent": { "path": "ecmanim-mcp-out/first.png", "format": "png", "bytes": 5760, "sha256": "...", "resolution": [640, 360], "fps": 15, "quality": "low", "elapsedMs": 1650 } }
```

For a GIF the second block is text instead: `gif output is not inlined: only PNG stills are returned as images. The file is at ecmanim-mcp-out/anim.gif.`

## Confining file access

Every path an agent passes is relative to the project root and is checked before use. Absolute paths (POSIX, UNC,
drive letters, URLs), any `..` segment, NUL, empty or over-long paths are refused. The real path, with symlinks
resolved, must be inside the root, so a symlink that leads out is refused too. Directory listings skip symlinks,
`node_modules`, dot directories and the output directory. Error messages never contain an absolute path.

`ecmanim_validate_timeline` only reads `.json` files and never repeats file content in a parse error. A hard link inside the
project to a file elsewhere looks like an ordinary project file and cannot be told apart: only run the server on a
project you trust. Partial files from a failed or killed render are removed from the output directory.

A scene's own code is not confined by any of this once it runs. That is why the gate exists.

## Coordinator tools

`ecmanim_list_jobs` and `ecmanim_get_job` call `GET /api/v1/jobs` on the coordinator named by
`ECMANIM_COORDINATOR_URL`, with `ECMANIM_API_TOKEN` as the bearer token. The URL and token come from the server's
environment only, are not tool arguments, and are never returned or logged. Redirects are refused so the token cannot
be forwarded elsewhere. They report state, progress, errors and whether an artifact exists; they do not download it,
and there is no tool that submits or cancels a job. The coordinator also has no `/mcp` endpoint: a render service that
speaks MCP over HTTP would need its own opt-in and auth story, so this server stays stdio-only.

## Skills over MCP

The package's `skills/` folder is served through the MCP Skills extension (`io.modelcontextprotocol/skills`): `skills/list`,
`skills/get` and `resources/read` on `skill://<name>/SKILL.md`, with a manifest of sizes and digests for every file.
Clients without that extension get the same content from `ecmanim_list_skills` and `ecmanim_describe_skill`. Start
with the [`ecmanim-mcp`](../skills/ecmanim-mcp/SKILL.md) skill.

## Use it as a library

```ts
import { createEcmanimMcpServer, serveEcmanimMcpStdio, loadSkillCatalog, skillsDir } from "@johnhenry/ecmanim/mcp";
```

`createEcmanimMcpServer({ root, allowRender?, env?, maxInlineImageBytes?, skills? })` returns an `McpServer` you connect to a transport;
`serveEcmanimMcpStdio` is what the command runs; `loadSkillCatalog()` loads the bundled skills (strictly) so several
servers can share them; `skillsDir` is the shipped folder. This entry needs the optional peers installed.
