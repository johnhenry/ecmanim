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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Matroska element ids, with their length marker.
const SEGMENT = 0x18538067, CLUSTER = 0x1f43b675, SIMPLE_BLOCK = 0xa3, BLOCK_GROUP = 0xa0;

/** Counts the frames in a WebM file that arrives in pieces (one video track). */
export class WebMFrameCounter {
  frames = 0;
  private rest = new Uint8Array(0);
  /** Bytes of the current element still to pass over. */
  private skip = 0;

  push(bytes: Uint8Array): this {
    if (this.skip >= bytes.length) { this.skip -= bytes.length; return this; }
    const data = new Uint8Array(this.rest.length + bytes.length - this.skip);
    data.set(this.rest);
    data.set(bytes.subarray(this.skip), this.rest.length);
    this.skip = 0;
    let at = 0;
    for (;;) {
      const idLength = at < data.length ? Math.clz32(data[at]) - 23 : 9;
      const sizeAt = at + idLength;
      const sizeLength = sizeAt < data.length ? Math.clz32(data[sizeAt]) - 23 : 9;
      const next = sizeAt + sizeLength;
      if (idLength > 4 || sizeLength > 8 || next > data.length) break; // cut off here: the next piece has the rest
      let id = 0;
      for (let i = at; i < sizeAt; i++) id = id * 256 + data[i];
      at = next;
      if (id === SEGMENT || id === CLUSTER) continue; // go inside
      if (id === SIMPLE_BLOCK || id === BLOCK_GROUP) this.frames++;
      let size = data[sizeAt] & (0xff >> sizeLength);
      for (let i = sizeAt + 1; i < next; i++) size = size * 256 + data[i];
      at += size;
      if (at > data.length) { this.skip = at - data.length; at = data.length; break; }
    }
    this.rest = data.slice(at);
    return this;
  }
}

/**
 * Wait until a running `recorder` has written `frames` frames, so that it can
 * be stopped without losing one. Gives up on frames that do not come. What was
 * written so far is handed out as `dataavailable` events, as `requestData()` does.
 */
export async function drainRecorder(recorder: any, frames: number, quietMs = QUIET_MS, firstFrameMs = FIRST_FRAME_MS): Promise<void> {
  // Only WebM can be counted: any other type (`options.mimeType`) is stopped at once.
  if (!/webm|matroska/i.test(recorder.mimeType ?? "")) return;
  const counter = new WebMFrameCounter();
  let progressAt = performance.now();
  while (counter.frames < frames && recorder.state === "recording") {
    const data = await new Promise<any>((resolve) => {
      const timer = setTimeout(() => done(null), firstFrameMs);
      const done = (e: any) => {
        clearTimeout(timer);
        recorder.removeEventListener("dataavailable", done);
        resolve(e?.data ?? null);
      };
      recorder.addEventListener("dataavailable", done);
      recorder.requestData();
    });
    const before = counter.frames;
    if (data?.size) counter.push(new Uint8Array(await data.arrayBuffer()));
    const now = performance.now();
    if (counter.frames > before) progressAt = now;
    else if (now - progressAt > (counter.frames ? quietMs : firstFrameMs)) return;
    if (counter.frames < frames) await sleep(10);
  }
}
