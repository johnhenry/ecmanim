// What the small servers of ecmanim share: Studio, the GL renderer and the render service.
//
// A server on 127.0.0.1 can be reached by every page in a browser on the same computer. The browser keeps the answers
// from a page of another site, unless that site lets its own name point to 127.0.0.1. Then the Host is that name.

/** Whether a server can only be reached from the same computer. By its address once it listens: "127.1" and names of a computer are spellings of it too. */
export function onlyLocal(server: { address(): string | { address: string } | null }): boolean {
  const at = server.address();
  return !!at && typeof at === "object" && /^(?:::ffff:)?127\.|^::1$/i.test(at.address);
}

/**
 * Whether the request asks for this computer by one of its own names. With any port: a tunnel has another one than
 * the server, and no name of another site gets through with one. `own` is the name that the server was started with.
 */
export const asksLocal = (req: { headers: { host?: string } }, own = ""): boolean => (!!own && (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase() === own.toLowerCase()) || /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");

/**
 * Whether a page of another site or program may have sent the request. A page always says where it is from when it
 * posts, and only its own server has that address. Programs say nothing, and then a body has to be JSON, which a page
 * cannot send elsewhere without asking first.
 */
export function fromElsewhere({ method, headers }: { method?: string; headers: Record<string, any> }): boolean {
  const host = String(headers.host ?? "").toLowerCase(), origin = headers.origin?.toLowerCase();
  if (origin !== undefined) return origin !== `http://${host}` && origin !== `https://${host}`;
  const body = headers["content-type"] !== undefined || headers["transfer-encoding"] !== undefined || Number(headers["content-length"] ?? 0) > 0;
  return method === "POST" && body && !/^application\/json\s*(?:;|$)/i.test(headers["content-type"] ?? "");
}

/** The path of a request, or `null` for one that cannot be read, as "/%". */
export function requestPath(url: string | undefined): string | null {
  try { return decodeURIComponent((url || "/").split("?")[0]); } catch { return null; }
}

/**
 * The file that a server of the folder `root` gives for a path, or `null` when there is none for it: outside of the
 * folder, or a name that begins with a dot, as `.env` and `.git`. `own`, a file that the server is for, can be in a
 * folder with such a name, and then the others in that folder are given too.
 */
export function servedFile(path: typeof import("node:path"), root: string, url: string, own: Array<string | undefined> = []): string | null {
  const file = path.normalize(path.join(root, url));
  if (file !== root && !file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return null;
  // Windows has a second name for some files, without the dot: "GIT~1" for ".git".
  const hidden = (from: string): boolean => path.relative(from, file).split(/[\\/]/).some((name) => name.startsWith(".") || (path.sep === "\\" && /~\d/.test(name)));
  return hidden(root) && !own.some((one) => one && !hidden(path.dirname(one))) ? null : file;
}
