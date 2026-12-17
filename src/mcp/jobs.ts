// Read-only client for an ecmanim render coordinator (`ecmanim serve`). The URL and token come from the SERVER's
// environment only, never from tool arguments, and neither is ever returned or logged. Imports nothing from the MCP SDK.

const JOB_STATES = ["queued", "claimed", "running", "uploading", "done", "failed", "canceled"] as const;
export type JobStateFilter = (typeof JOB_STATES)[number];
export const JOB_STATE_VALUES: readonly string[] = JOB_STATES;
export const JOB_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

const JOB_FIELDS = ["id", "state", "scene", "exportName", "priority", "attempts", "createdAt", "updatedAt", "progress", "error", "artifact"] as const;

const MAX_BODY = 1024 * 1024;
const TIMEOUT_MS = 10_000;

export class CoordinatorError extends Error {
  override name = "CoordinatorError";
}

export interface CoordinatorClient {
  listJobs(state?: string): Promise<unknown[]>;
  getJob(id: string): Promise<unknown>;
}

/** Null when no coordinator is configured. Throws CoordinatorError when the configured URL is unusable. */
export function coordinatorFromEnv(env: NodeJS.ProcessEnv): CoordinatorClient | null {
  const raw = env.ECMANIM_COORDINATOR_URL;
  if (raw === undefined || raw === "") return null;
  let base: URL;
  try {
    base = new URL(raw);
  } catch {
    throw new CoordinatorError("ECMANIM_COORDINATOR_URL (set by the person running this server) is not a valid URL");
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") throw new CoordinatorError("ECMANIM_COORDINATOR_URL must be an http or https URL");
  if (base.username || base.password) throw new CoordinatorError("ECMANIM_COORDINATOR_URL must not contain credentials; use ECMANIM_API_TOKEN");
  const token = env.ECMANIM_API_TOKEN;

  const get = async (path: string): Promise<any> => {
    let res: Response;
    try {
      res = await fetch(new URL(path, base), {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        redirect: "error", // never forward the token to another host
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new CoordinatorError("could not reach the coordinator configured in ECMANIM_COORDINATOR_URL (is `ecmanim serve` running?)");
    }
    if (res.status === 401) throw new CoordinatorError("the coordinator refused the token (HTTP 401): ask the person running this server to check ECMANIM_API_TOKEN");
    if (res.status === 404) throw new CoordinatorError("not found (HTTP 404)");
    if (res.status !== 200) throw new CoordinatorError(`the coordinator answered HTTP ${res.status}`);
    // Read at most MAX_BODY bytes, then stop: res.text() would buffer whatever a misbehaving server streams.
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      const reader = res.body?.getReader();
      for (;;) {
        const part = reader ? await reader.read() : { done: true as const, value: undefined };
        if (part.done) break;
        total += part.value.byteLength;
        if (total > MAX_BODY) {
          await reader!.cancel().catch(() => {});
          throw new CoordinatorError("the coordinator's answer was too large");
        }
        chunks.push(part.value);
      }
    } catch (e) {
      if (e instanceof CoordinatorError) throw e;
      throw new CoordinatorError("could not read the coordinator's answer");
    }
    const text = Buffer.concat(chunks).toString("utf8");
    try {
      return JSON.parse(text);
    } catch {
      throw new CoordinatorError("the coordinator did not answer with JSON");
    }
  };

  // Only the fields the coordinator's public job view defines; anything else a server sends back is dropped.
  const clean = (j: any): unknown => {
    if (!j || typeof j !== "object") return j;
    const out: Record<string, unknown> = {};
    for (const k of JOB_FIELDS) if (k in j) out[k] = j[k];
    if (typeof out.error === "string") out.error = out.error.slice(0, 500);
    return out;
  };

  return {
    async listJobs(state) {
      const q = state ? `?state=${encodeURIComponent(state)}` : "";
      const body = await get(`/api/v1/jobs${q}`);
      return (Array.isArray(body?.jobs) ? body.jobs : []).slice(0, 200).map(clean);
    },
    async getJob(id) {
      const body = await get(`/api/v1/jobs/${encodeURIComponent(id)}`);
      return clean(body?.job);
    },
  };
}
