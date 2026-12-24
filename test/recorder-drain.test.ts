// #263: record() stopped its MediaRecorder while frames were still being read
// back and encoded, and on a busy machine the WebM had none.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WebMFrameCounter, drainRecorder } from "../src/recorder_drain.ts";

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
  await drainRecorder(fakeRecorder([[...header, ...cluster(block(5))]]), 3, 60, 5000);
  await drainRecorder(fakeRecorder([header]), 3, 5000, 60);
});
