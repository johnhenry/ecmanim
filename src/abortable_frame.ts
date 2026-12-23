// requestAnimationFrame as a promise that an AbortSignal can reject, so a
// stopped play() settles even when no further frame is delivered (hidden tab).
export function nextFrame(signal?: AbortSignal): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    if (!signal) { requestAnimationFrame(resolve); return; }
    if (signal.aborted) { reject(signal.reason); return; }
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    requestAnimationFrame((t) => {
      signal.removeEventListener("abort", onAbort);
      resolve(t);
    });
  });
}
