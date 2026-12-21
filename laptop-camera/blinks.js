// Turns the SDK's blinking series into single blink events.
//
// The SDK reports blinking as detected / not detected states over time, often several per
// metrics packet and sometimes repeated across packets. A blink is the moment the state turns
// from not detected to detected, so each blink is reported once, with the SDK's timestamp (µs).
// Kept free of the SDK so it can be tested without a camera.

export function createBlinkReader() {
  return { lastTs: 0, closed: false };
}

/** Returns the timestamps of blinks that start in `series` and were not seen before. */
export function readBlinks(reader, series) {
  const starts = [];
  const items = [...(series ?? [])]
    .map((s) => ({ t: Number(s?.timestamp ?? 0), detected: Boolean(s?.detected) }))
    .sort((a, b) => a.t - b.t);
  for (const s of items) {
    if (!(s.t > reader.lastTs)) continue;
    reader.lastTs = s.t;
    if (s.detected && !reader.closed) starts.push(s.t);
    reader.closed = s.detected;
  }
  return starts;
}
