// Minimal static file server for the Compositor app -- unlike Studio's dev
// server, this isn't previewing a scripted Scene (no harness/SSE/hot-reload
// needed), it's a real standalone page that imports ecmanim/browser +
// ecmanim/studio directly by path. Serves the whole repo root so those
// absolute imports ("/dist/browser.js", "/dist/studio.js") resolve.

const http = await import("node:http");
const fs = await import("node:fs");
const path = await import("node:path");
const os = await import("node:os");

const root = path.resolve(process.cwd());
const PORT = Number(process.env.PORT ?? 5960);
// HOST=0.0.0.0 shows it, and every file of this folder, to the other devices in your network.
const HOST = process.env.HOST ?? "127.0.0.1";
const MIME: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".map": "application/json", ".json": "application/json", ".wasm": "application/wasm", ".css": "text/css",
};

const server = http.createServer((req, res) => {
  const refuse = (status: number, why: string): void => { res.writeHead(status, { "content-type": "text/plain" }); res.end(why); };
  try {
    // A page of another site can reach this server under a name of its own that points to 127.0.0.1.
    if (HOST !== "0.0.0.0" && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host ?? "")) return refuse(403, "forbidden");
    let url = decodeURIComponent((req.url || "/").split("?")[0]);
    if (url === "/") url = "/examples/compositor/index.html";
    const p = path.normalize(path.join(root, url));
    // Nothing outside of the folder, and no .env, .git and the like (Windows has "GIT~1" as a second name).
    if (!p.startsWith(root + path.sep) || path.relative(root, p).split(path.sep).some((name) => name.startsWith(".") || /~\d/.test(name))) return refuse(404, "not found");
    const data = fs.readFileSync(p);
    res.writeHead(200, { "content-type": MIME[path.extname(p)] ?? "application/octet-stream" });
    res.end(data);
  } catch { refuse(404, "not found"); } // also an address that cannot be read, as "/%"
});

server.listen(PORT, HOST, () => {
  const lan: string[] = [];
  if (HOST === "0.0.0.0") for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs ?? []) {
      if (addr.family === "IPv4" && !addr.internal) lan.push(addr.address);
    }
  }
  console.log("ecmanim Compositor reachable at:");
  console.log(" -", `http://127.0.0.1:${PORT}/`);
  for (const ip of lan) console.log(" -", `http://${ip}:${PORT}/`);
});
