---
title: "Render service API (@johnhenry/ecmanim/service)"
description: "The programmatic side of the render service: start a coordinator, run a worker, validate a job, verify a webhook, and swap the job store or the artifact storage."
---

# Render service API

`@johnhenry/ecmanim/service` is what the `ecmanim serve`, `worker`, `submit` and
`jobs` commands are built from. Use the commands when a terminal is enough; they
are described in the [CLI reference](cli.md#render-service-serve-worker-submit-jobs).
Use this page when you start the service from your own program, receive its
webhooks, or replace its queue or its storage. The entry point is Node-only.

```ts
import { startCoordinator, ServiceWorker, verifyWebhook, SIGNATURE_HEADER } from "@johnhenry/ecmanim/service";
```

A **coordinator** keeps the job queue and the finished files and serves the HTTP
API. **Workers** ask it for jobs, render them and upload the result. Both read
scenes from the same deployed project directory: a job names a scene file inside
it and never carries code.

## Start a coordinator and a worker

```ts
const coordinator = await startCoordinator({ projectDir: "/srv/project", port: 5990 });
console.log(coordinator.url);

const worker = new ServiceWorker({ coordinatorUrl: coordinator.url, projectDir: "/srv/project" });
worker.run();            // polls until worker.stop()

// later
worker.stop();
await coordinator.close();
```

`startCoordinator(options)` resolves to `{ url, port, store, storage, close() }`.

| option | default | meaning |
|---|---|---|
| `projectDir` | required | the deployed project; jobs may only name scene files under it |
| `dataDir` | `<projectDir>/.ecmanim-service` | holds `queue.db` and `artifacts/`. `queue.db` has the webhook secrets: only its owner can read it, and the folder when the service makes it |
| `host`, `port` | `127.0.0.1`, `5990` | where to listen |
| `apiToken` | `ECMANIM_API_TOKEN` | bearer token clients must send |
| `workerToken` | `ECMANIM_WORKER_TOKEN` | bearer token workers must send |
| `leaseMs` | `60000` | how long a claimed job stays with its worker without a heartbeat |
| `sweepIntervalMs` | `10000` | how often expired leases are put back in the queue |
| `maxAttempts` | `DEFAULT_MAX_ATTEMPTS` (3) | claims a job gets before it fails for good |
| `store`, `storage`, `webhookTransport` | SQLite, local disk, `fetch` | replacements, see below |

`new ServiceWorker(options)` takes `coordinatorUrl` and `projectDir` (both
required), `workerToken`, `workerId`, `pollWaitSec` (25), `heartbeatMs` (15000),
`once` (handle one job or one empty poll, then return), `cacheDir` (the render
cache jobs for the same scene share) and `renderImpl` (replace the renderer, for
tests). `run()` resolves when the worker stops.

## Jobs

A job is JSON: `scene` (a path relative to the project), and optionally
`exportName`, `params`, `render`, `webhook: { url, secret? }`, `priority` and
`parallelism`. The coordinator checks every submitted body with the same
functions this entry point exports:

| export | does |
|---|---|
| `validateJobSpec(raw)` | returns `{ spec, errors: [] }` or `{ errors }`, never both |
| `sanitizeRenderOptions(raw, errors)` | keeps only the render options in the allowlist; an unknown key or a wrong type is an error, not dropped |
| `RENDER_OPTION_ALLOWLIST` | the render options a job may set, with their types: `quality`, `format`, `fps`, `pixelWidth`, `pixelHeight`, `resolution`, `background`, `transparent`, `saveLastFrame`, `style`, `aspectRatio`, `stillFrame`, `workers` |
| `isUnsafeScenePath(path)` | true for an absolute path, a drive letter, a URL, a `..` segment, an empty or over-long string. The coordinator also resolves the path and checks it stays inside the project. |
| `artifactExtension(spec)` | the extension the finished file will have (`png` for stills, `mov` for a transparent mp4, else the format) |
| `JOB_STATES` | `queued`, `claimed`, `running`, `uploading`, `done`, `failed`, `canceled` |

```ts
const { spec, errors } = validateJobSpec({ scene: "scenes/intro.ts", render: { quality: "high" } });
if (!spec) throw new Error(errors.join("; "));
```

## Webhooks

A job with a `webhook` gets one POST when it ends (`done`, `failed` or
`canceled`). The body is JSON: `jobId`, `state`, `scene`, `exportName`, `error`
and `artifact` (the download path, or `null`). When the job gave a `secret`, the
request carries a signature in the header named by `SIGNATURE_HEADER`
(`x-ecmanim-signature`), of the form `t=<unix seconds>,v1=<hex HMAC-SHA256>`
over `<t>.<raw body>`.

Verify it against the **raw** body, before parsing:

```ts
const ok = verifyWebhook(secret, request.headers[SIGNATURE_HEADER], rawBody);
if (!ok) return reject(401);
```

`verifyWebhook(secret, header, rawBody, { toleranceSec, nowSec })` compares in
constant time and refuses a timestamp more than `toleranceSec` (default 300)
from now, so a captured request cannot be replayed later. `signWebhook(secret,
rawBody, timestampSec)` builds the same header value, for tests of your
receiver.

A delivery that does not get a 2xx answer within 10 seconds is retried after
the delays in `WEBHOOK_BACKOFF_MS` (0 s, 10 s, 1 min, 5 min, 30 min), then given
up. `WebhookScheduler` is the class that does this over a job store:
`enqueue(jobId, url, secret, payload)`, `tick()` (try everything that is due,
once), `start()` and `stop()`. The coordinator runs one; you only need it to
drive deliveries yourself in a test.

## Job stores

The queue sits behind the `JobStore` interface. Two implementations ship:

* `SqliteJobStore(path)`: the durable default (`node:sqlite`, write-ahead log).
  The coordinator opens `<dataDir>/queue.db`.
* `MemoryJobStore()`: nothing on disk. For tests.

A claim gives a worker a lease; heartbeats renew it. A job whose worker stops
answering goes back to the queue when the lease runs out, up to
`DEFAULT_MAX_ATTEMPTS` (3) claims, then fails.

```ts
const coordinator = await startCoordinator({ projectDir, store: new MemoryJobStore() });
```

## Artifact storage

Finished files sit behind the `StorageDriver` interface.

* `FsStorage(root)`: files on the coordinator's disk, under
  `<dataDir>/artifacts` by default. Downloads are streamed by the coordinator.
* `createS3Storage({ bucket, prefix, region, presignTtlSec })`: an S3 bucket.
  It resolves to a driver, so `await` it. Downloads are answered with a redirect
  to a presigned URL (valid `presignTtlSec`, default 3600 seconds) and do not
  pass through the coordinator. It needs `@aws-sdk/client-s3` and
  `@aws-sdk/s3-request-presigner`, which are not installed with ecmanim; the
  error message names the install command when they are missing.

```ts
const storage = await createS3Storage({ bucket: "renders", region: "eu-west-1" });
const coordinator = await startCoordinator({ projectDir, storage });
```

## Limits

* A job names a scene file that is already in the project directory. There is
  no way to submit code.
* `renderer` is not in the allowlist, so a job cannot ask for the WebGL
  renderer.
* `parallelism.mode: "segments"` (one job split across machines) is reserved
  and rejected; `"workers"` splits a job across processes on one worker.
* Without a token, the service refuses requests from the pages of other sites and programs (by `Origin`), a body that is
  not `application/json`, and, when it listens on this computer only, every name but `localhost`, `127.0.0.1`, `[::1]`
  and the one given as `host`. Behind a proxy, or with `--host 0.0.0.0`, set the tokens.
* Without `ECMANIM_API_TOKEN` or `ECMANIM_WORKER_TOKEN` (or the matching
  options) that side of the API is unauthenticated. Set both before the
  coordinator listens on anything but loopback.
