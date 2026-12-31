// record() captures a canvas through MediaRecorder. A captured frame reaches
// the file later than the draw: the browser reads the canvas back and encodes
// it in the background, which takes hundreds of milliseconds on a busy machine.
// Stopping the recorder drops the frames still on the way, and with a short
// scene that is all of them: a WebM of 110 bytes with a header and no frame
// (#263). So before stopping, look at what has been written and wait for the rest.

/** With nothing new written for this long, the frames still missing are taken as never captured. */
const QUIET_MS = 1000;
/** The same, before the first frame is written: the encoder may still be starting. */
const FIRST_FRAME_MS = 10_000;

/**
 * The picture of a canvas as a stream that gets a frame only when `capture()`
 * is called, after drawing. That is a method of the track, as in the standard;
 * in Firefox it is one of the stream, and without it Firefox writes the canvas
 * once a second (#444). `whole` says that the recorder writes every frame when
 * it is stopped, as in Firefox. There, waiting for the last one makes the file
 * longer: it is only written once the next one comes, after a second.
 */
export function streamOf(canvas: any): { stream: MediaStream; track: MediaStreamTrack; capture: () => void; whole: boolean } {
  const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
  const from: any = [track, stream].find((x: any) => typeof x.requestFrame === "function");
  return { stream, track, capture: () => from?.requestFrame(), whole: from === stream };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Matroska element ids, with their length marker.
const SEGMENT = 0x18538067, CLUSTER = 0x1f43b675, SIMPLE_BLOCK = 0xa3, BLOCK_GROUP = 0xa0, BLOCK = 0xa1;
const INFO = 0x1549a966, DURATION = 0x4489, TIMECODE_SCALE = 0x2ad7b1, TRACKS = 0x1654ae6b, TRACK_ENTRY = 0xae, TRACK_NUMBER = 0xd7, TRACK_TYPE = 0x83, TIMECODE = 0xe7;
/** Read only when all of it is there. The rest is passed over. */
const READ = new Set([SIMPLE_BLOCK, BLOCK_GROUP, INFO, TRACKS, TIMECODE]);

interface Element { id: number; at: number; end: number }

/** The element at `at`, or null when its head is cut off. `end` may lie past the data. */
function elementAt(data: Uint8Array, at: number): Element | null {
  const idLength = at < data.length ? Math.clz32(data[at]) - 23 : 9;
  const sizeAt = at + idLength;
  const sizeLength = sizeAt < data.length ? Math.clz32(data[sizeAt]) - 23 : 9;
  const start = sizeAt + sizeLength;
  if (idLength > 4 || sizeLength > 8 || start > data.length) return null;
  const size = numberIn(data, sizeAt + 1, start, data[sizeAt] & (0xff >> sizeLength));
  return { id: numberIn(data, at, sizeAt), at: start, end: start + size };
}

function numberIn(data: Uint8Array, from: number, to: number, start = 0): number {
  let n = start;
  for (let i = from; i < to; i++) n = n * 256 + data[i];
  return n;
}

function childrenOf(data: Uint8Array, parent: Element): Element[] {
  const out: Element[] = [];
  for (let e = elementAt(data, parent.at); e && e.end <= parent.end; e = elementAt(data, e.end)) {
    out.push(e);
    if (e.end >= parent.end) break;
  }
  return out;
}

/** Reads a WebM file that arrives in pieces: the frames of its video track, and how far it goes. */
export class WebMFrameCounter {
  /** Frames of the video track (of every track when the file does not say which one it is). */
  frames = 0;
  /** Time (ms) of the last of them. */
  lastFrame = -1;
  /** Time (ms) of the last block of any track. */
  last = 0;
  /** Where the file has its duration (a float of `bytes` bytes), and what it says. */
  duration: { at: number; bytes: number; value: number } | null = null;
  /** Without one: where the element that should have it is, when it may grow (no position after it is written down anywhere). */
  info: { from: number; at: number; end: number } | null = null;
  private live = false;
  private video = -1;
  private cluster = 0;
  private rest = new Uint8Array(0);
  /** Bytes of the current element still to pass over. */
  private skip = 0;
  /** Bytes of the file before `rest`. */
  private before = 0;

  push(bytes: Uint8Array): this {
    if (this.skip >= bytes.length) { this.skip -= bytes.length; this.before += bytes.length; return this; }
    const data = new Uint8Array(this.rest.length + bytes.length - this.skip);
    data.set(this.rest);
    data.set(bytes.subarray(this.skip), this.rest.length);
    this.before += this.skip;
    this.skip = 0;
    let at = 0;
    for (;;) {
      const e = elementAt(data, at);
      if (!e) break; // cut off here: the next piece has the rest
      if (e.id === SEGMENT) this.live = e.end - e.at > 2 ** 50; // of unknown size: written without going back
      if (e.id === SEGMENT || e.id === CLUSTER) { at = e.at; continue; } // go inside
      if (READ.has(e.id)) {
        if (e.end > data.length) break;
        this.read(data, e, at);
      }
      at = e.end;
      if (at > data.length) { this.skip = at - data.length; at = data.length; break; }
    }
    this.rest = data.slice(at);
    this.before += at;
    return this;
  }

  private read(data: Uint8Array, e: Element, from: number): void {
    if (e.id === TIMECODE) this.cluster = numberIn(data, e.at, e.end);
    else if (e.id === INFO) {
      const inside = childrenOf(data, e), scale = inside.find((c) => c.id === TIMECODE_SCALE), d = inside.find((c) => c.id === DURATION);
      const bytes = d ? d.end - d.at : 0;
      // Times are in milliseconds with this scale, the usual one.
      if (scale && numberIn(data, scale.at, scale.end) !== 1_000_000) return;
      if (!d && this.live) this.info = { from: this.before + from, at: this.before + e.at, end: this.before + e.end };
      if (d && (bytes === 4 || bytes === 8)) {
        const view = new DataView(data.buffer, data.byteOffset + d.at, bytes);
        this.duration = { at: this.before + d.at, bytes, value: bytes === 4 ? view.getFloat32(0) : view.getFloat64(0) };
      }
    } else if (e.id === TRACKS) {
      for (const track of childrenOf(data, e).filter((c) => c.id === TRACK_ENTRY)) {
        const inside = childrenOf(data, track), number = inside.find((c) => c.id === TRACK_NUMBER), type = inside.find((c) => c.id === TRACK_TYPE);
        if (number && type && data[type.at] === 1) this.video = numberIn(data, number.at, number.end);
      }
    } else {
      const block = e.id === BLOCK_GROUP ? childrenOf(data, e).find((c) => c.id === BLOCK) ?? e : e;
      const length = Math.clz32(data[block.at]) - 23, time = block.at + length; // the track number, then a signed 16-bit time
      const number = numberIn(data, block.at + 1, time, data[block.at] & (0xff >> length));
      const ms = this.cluster + (time + 2 <= block.end ? ((data[time] << 24) >> 16) + data[time + 1] : 0);
      this.last = Math.max(this.last, ms);
      if (this.video >= 0 && number !== this.video) return;
      this.frames++;
      this.lastFrame = Math.max(this.lastFrame, ms);
    }
  }
}

/** Have a running or paused `recorder` hand out what it has written so far, and read that into `file`. */
export async function readSoFar(recorder: any, file: WebMFrameCounter, timeoutMs = FIRST_FRAME_MS): Promise<void> {
  const data = await new Promise<any>((resolve) => {
    const timer = setTimeout(() => done(null), timeoutMs);
    const done = (e: any) => {
      clearTimeout(timer);
      recorder.removeEventListener("dataavailable", done);
      resolve(e?.data ?? null);
    };
    recorder.addEventListener("dataavailable", done);
    recorder.requestData();
  });
  if (data?.size) file.push(new Uint8Array(await data.arrayBuffer()));
}

export const isWebM = (recorder: any): boolean => /webm|matroska/i.test(recorder.mimeType ?? "");

export interface DrainOptions {
  quietMs?: number;
  firstFrameMs?: number;
  /** Wait for a frame at this time (ms in the file), not for a number of frames: on a slow page the browser captures some twice. */
  until?: number;
  /** What {@link readSoFar} has read before. */
  file?: WebMFrameCounter;
}

/**
 * Wait until a `recorder` has written `frames` frames, so that it can be
 * stopped without losing one. Gives up on frames that do not come. What was
 * written so far is handed out as `dataavailable` events, as `requestData()` does.
 */
export async function drainRecorder(recorder: any, frames: number, { quietMs = QUIET_MS, firstFrameMs = FIRST_FRAME_MS, until, file = new WebMFrameCounter() }: DrainOptions = {}): Promise<void> {
  // Only WebM can be counted: any other type (`options.mimeType`) is stopped at once.
  if (!isWebM(recorder)) return;
  const complete = () => (until === undefined ? file.frames >= frames : file.lastFrame >= until);
  let progressAt = performance.now();
  while (!complete() && recorder.state !== "inactive") {
    const before = file.frames;
    await readSoFar(recorder, file, firstFrameMs);
    const now = performance.now();
    if (file.frames > before) progressAt = now;
    else if (now - progressAt > (file.frames ? quietMs : firstFrameMs)) return;
    if (!complete()) await sleep(10);
  }
}

/**
 * The recorded pieces as one WebM file. Chromium writes the duration when it
 * stops, but not into a file that was read before (`requestData()`): that one
 * says 0.001 s. Some it writes without any. Then it is put in here. `frameMs` is how long the last frame is seen.
 */
export async function webmFrom(chunks: Blob[], frameMs: number): Promise<Blob> {
  const blob = new Blob(chunks, { type: "video/webm" });
  const file = new WebMFrameCounter();
  for (const c of chunks) file.push(new Uint8Array(await c.arrayBuffer()));
  const { duration, info } = file, end = Math.max(file.last, file.lastFrame + frameMs);
  if (!file.frames || (duration ? duration.value >= (file.last || frameMs) : !info)) return blob;
  const value = new DataView(new ArrayBuffer(duration?.bytes ?? 4));
  if (value.byteLength === 4) value.setFloat32(0, end); else value.setFloat64(0, end);
  if (duration) return new Blob([blob.slice(0, duration.at), value, blob.slice(duration.at + duration.bytes)], { type: "video/webm" });
  // The element again, 7 bytes longer, its size in 8 bytes.
  const size = new DataView(new ArrayBuffer(8));
  size.setUint32(0, 0x01000000);
  size.setUint32(4, info!.end - info!.at + 7);
  return new Blob([
    blob.slice(0, info!.from), new Uint8Array([0x15, 0x49, 0xa9, 0x66]), size, blob.slice(info!.at, info!.end),
    new Uint8Array([0x44, 0x89, 0x84]), value, blob.slice(info!.end),
  ], { type: "video/webm" });
}
