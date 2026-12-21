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

// Talking is reported the same way, as detected / not detected states. The game wants to hear
// about it when it starts and again about once a second while it goes on (each message can send
// a voice ring), so a long sentence keeps making noise.
export const TALK_REPEAT_US = 1_000_000;

export function createTalkReader() {
  return { lastTs: 0, talking: false, lastSentTs: 0 };
}

/** Returns the timestamps at which to send a "talk" message for the states in `series`. */
export function readTalk(reader, series, repeatUs = TALK_REPEAT_US) {
  const sends = [];
  const items = [...(series ?? [])]
    .map((s) => ({ t: Number(s?.timestamp ?? 0), detected: Boolean(s?.detected) }))
    .sort((a, b) => a.t - b.t);
  for (const s of items) {
    if (!(s.t > reader.lastTs)) continue;
    reader.lastTs = s.t;
    if (s.detected && (!reader.talking || s.t - reader.lastSentTs >= repeatUs)) {
      sends.push(s.t);
      reader.lastSentTs = s.t;
    }
    reader.talking = s.detected;
  }
  return sends;
}
