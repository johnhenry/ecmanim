// #263: record() stopped its MediaRecorder while frames were still being read
// back and encoded, and on a busy machine the WebM had none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WebMFrameCounter, drainRecorder, webmFrom } from "../src/recorder_drain.ts";

const el = (id: number[], body: number[], size?: number[]) => [...id, ...(size ?? [0x40 | (body.length >> 8), body.length & 255]), ...body];
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
const SEGMENT = [0x18, 0x53, 0x80, 0x67], CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
// A block whose payload looks like more blocks: contents must be passed over.
const block = (n: number) => el([0xa3], new Array(n).fill(0xa3));
const header = [...el([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3]), ...SEGMENT, ...UNKNOWN, ...el([0x16, 0x54, 0xae, 0x6b], new Array(40).fill(0xa3))];
const cluster = (...blocks: number[][]) => [...CLUSTER, ...UNKNOWN, ...el([0xe7], [0]), ...blocks.flat()];

test("frames are counted however the file is cut into pieces", () => {
  const file = new Uint8Array([...header, ...cluster(block(5), block(300)), ...cluster(el([0xa0], block(20))), ...el(CLUSTER, [...el([0xe7], [9]), ...block(7)])]);
  assert.equal(new WebMFrameCounter().push(new Uint8Array(header)).frames, 0, "a header has none");
  for (const step of [1, 2, 3, 7, 64, file.length]) {
    const counter = new WebMFrameCounter();
    for (let i = 0; i < file.length; i += step) counter.push(file.subarray(i, i + step));
    assert.equal(counter.frames, 4, `pieces of ${step}`);
  }
});

/** A recorder that has written `pieces[i]` by the i-th requestData(). */
function fakeRecorder(pieces: number[][], mimeType = "video/webm;codecs=vp9") {
  const target: any = new EventTarget();
  return Object.assign(target, {
    state: "recording", mimeType, polls: 0, written: [] as number[],
    requestData() {
      const piece = pieces[target.polls++] ?? [];
      target.written.push(...piece);
      setTimeout(() => target.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob([new Uint8Array(piece)]) })), 1);
    },
  });
}

test("drainRecorder waits until every frame is written, also when the first is late", async () => {
  const pieces = [[], header, [], cluster(block(5)), [], [...block(6), ...block(7)], block(8)];
  const r = fakeRecorder(pieces);
  await drainRecorder(r, 4);
  assert.equal(r.polls, 7);
  assert.deepEqual(r.written, pieces.flat(), "nothing is lost on the way");
});

test("drainRecorder returns at once when all is written, nothing was drawn, the recorder stopped, or it is not WebM", async () => {
  const full = fakeRecorder([[...header, ...cluster(block(5), block(6))]]);
  await drainRecorder(full, 2);
  assert.equal(full.polls, 1);
  const idle = fakeRecorder([]);
  await drainRecorder(idle, 0);
  assert.equal(idle.polls, 0);
  const stopped = fakeRecorder([]);
  stopped.state = "inactive";
  await drainRecorder(stopped, 3);
  assert.equal(stopped.polls, 0);
  const mp4 = fakeRecorder([], "video/mp4");
  await drainRecorder(mp4, 3);
  assert.equal(mp4.polls, 0);
});

test("drainRecorder gives up on frames that never come", async () => {
  await drainRecorder(fakeRecorder([[...header, ...cluster(block(5))]]), 3, { quietMs: 60, firstFrameMs: 5000 });
  await drainRecorder(fakeRecorder([header]), 3, { quietMs: 5000, firstFrameMs: 60 });
});

// A file as Chromium writes it: its duration, a video track (2) and a sound track (1).
const time = (ms: number) => [ms >> 8, ms & 255];
const part = (track: number, ms: number) => el([0xa3], [0x80 | track, ...time(ms), 0x80, 1, 2, 3]);
const float = (v: number) => [...new Uint8Array(new Float32Array([v]).buffer)].reverse();
const real = (duration: number) => [
  ...el([0x1a, 0x45, 0xdf, 0xa3], [1, 2, 3]), ...SEGMENT, ...UNKNOWN,
  ...el([0x15, 0x49, 0xa9, 0x66], [...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...el([0x44, 0x89], float(duration))]),
  ...el([0x16, 0x54, 0xae, 0x6b], [...el([0xae], [...el([0xd7], [1]), ...el([0x83], [2])]), ...el([0xae], [...el([0xd7], [2]), ...el([0x83], [1])])]),
  ...cluster(part(1, 5), part(2, 0), part(1, 65), part(2, 50)), ...CLUSTER, ...UNKNOWN, ...el([0xe7], time(1000)), ...part(2, 100), ...part(1, 110),
];

test("only frames of the video track are counted, with their times", () => {
  const file = new Uint8Array(real(1));
  for (const step of [1, 3, 11, file.length]) {
    const read = new WebMFrameCounter();
    for (let i = 0; i < file.length; i += step) read.push(file.subarray(i, i + step));
    assert.deepEqual([read.frames, read.lastFrame, read.last, read.duration?.value], [3, 1100, 1110, 1], `pieces of ${step}`);
    assert.deepEqual([...file.subarray(read.duration!.at, read.duration!.at + 4)], float(1), `pieces of ${step}`);
  }
});

test("drainRecorder waits for a frame at a time", async () => {
  const pieces = [real(1), part(1, 180), [...part(2, 200), ...part(2, 210)], part(2, 250), part(2, 300)];
  const r = fakeRecorder(pieces);
  await drainRecorder(r, 1, { until: 1240 });
  assert.equal(r.polls, 4);
});

test("webmFrom puts the duration in when the file does not have it, and changes nothing else", async () => {
  const bytes = async (duration: number, cut: number) => {
    const file = new Uint8Array(real(duration));
    return [file, new Uint8Array(await (await webmFrom([new Blob([file.slice(0, cut)]), new Blob([file.slice(cut)])], 50)).arrayBuffer())];
  };
  for (const cut of [40, 55, 90]) {
    const [, out] = await bytes(1, cut);
    assert.deepEqual([...out], real(1150));
    const [given, kept] = await bytes(1120, cut);
    assert.deepEqual(kept, given);
  }
  // No duration in it: the element grows.
  const info = (more: number[], size: number[]) => [0x15, 0x49, 0xa9, 0x66, ...size, ...el([0x2a, 0xd7, 0xb1], [0x0f, 0x42, 0x40]), ...more];
  const full = real(1), from = full.indexOf(0x15), end = from + 4 + 2 + (full[from + 5]);
  const live = [...full.slice(0, from), ...info([], [0x40, 8]), ...full.slice(end)];
  const grown = new Uint8Array(await (await webmFrom([new Blob([new Uint8Array(live)])], 50)).arrayBuffer());
  assert.deepEqual([...grown], [...full.slice(0, from), ...info([0x44, 0x89, 0x84, ...float(1150)], [1, 0, 0, 0, 0, 0, 0, 15]), ...full.slice(end)]);
  assert.equal(new WebMFrameCounter().push(grown).duration?.value, 1150);
  const other = new Blob(["not a WebM file"]);
  assert.equal(await (await webmFrom([other], 50)).text(), "not a WebM file");
});
