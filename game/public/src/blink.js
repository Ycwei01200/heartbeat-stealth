// Blink to throw: a deliberate double blink tosses a pebble, so the player never has to
// take their eyes off the guards or a hand off the movement keys.
//
// The camera sensor sends one "blink" message for each blink the SDK detects, stamped with
// the SDK's own timestamp in microseconds. People blink 15 to 20 times a minute without
// noticing, so a single blink does nothing: only two blinks close together count, and after a
// throw there is a short cooldown so one flurry of blinks cannot empty the pouch.

export const DOUBLE_BLINK_MIN_MS = 120; // closer than this is one blink reported twice
export const DOUBLE_BLINK_MAX_MS = 700; // further apart than this are two ordinary blinks
export const BLINK_COOLDOWN_MS = 1500; // after a throw, blinks are ignored for this long
export const BLINK_STALE_MS = 1500; // a blink that reaches the game this much later than usual is dropped

export class BlinkGesture {
  constructor({
    minGapMs = DOUBLE_BLINK_MIN_MS, maxGapMs = DOUBLE_BLINK_MAX_MS, cooldownMs = BLINK_COOLDOWN_MS, staleMs = BLINK_STALE_MS,
  } = {}) {
    this.staleMs = staleMs;
    this.minGapMs = minGapMs;
    this.maxGapMs = maxGapMs;
    this.cooldownMs = cooldownMs;
    this.reset();
  }

  reset() {
    this.lastUs = null; // newest blink timestamp seen, to drop repeats and late arrivals
    this.pendingUs = null; // first blink of a possible pair
    this.cooldownUntilMs = -Infinity;
    this.bestLagMs = Infinity; // smallest (arrival time − SDK time) seen: the normal delay
    this.stale = 0; // blinks dropped for arriving late
  }

  /**
   * Records one blink. `sdkUs` is the SDK timestamp (µs); when a sensor sends none, the
   * arrival time is used instead. `nowMs` is the game clock. Returns true when this blink
   * completes a double blink, i.e. the moment to throw.
   *
   * The SDK and the game run on different clocks, so "late" is measured against the usual
   * delay: a blink that arrives well after the others did (a backlog after the camera or the
   * Wi-Fi stalled) would throw a pebble the player no longer wants, so it is dropped.
   */
  push(sdkUs, nowMs) {
    const us = Number.isFinite(sdkUs) && sdkUs > 0 ? sdkUs : nowMs * 1000;
    if (this.lastUs != null && us <= this.lastUs) return false;
    this.lastUs = us;
    const lagMs = nowMs - us / 1000;
    this.bestLagMs = Math.min(this.bestLagMs, lagMs);
    if (lagMs - this.bestLagMs > this.staleMs) {
      this.stale += 1;
      this.pendingUs = null;
      return false;
    }
    if (nowMs < this.cooldownUntilMs) {
      this.pendingUs = null;
      return false;
    }
    if (this.pendingUs != null) {
      const gapMs = (us - this.pendingUs) / 1000;
      if (gapMs >= this.minGapMs && gapMs <= this.maxGapMs) {
        this.pendingUs = null;
        this.cooldownUntilMs = nowMs + this.cooldownMs;
        return true;
      }
      // Too close: the same blink twice, keep waiting for a real second one.
      if (gapMs < this.minGapMs) return false;
    }
    this.pendingUs = us;
    return false;
  }
}

/**
 * Reads blink settings from the page address, so the gesture can be tuned on the demo laptop
 * without editing code: ?blink=off turns it off, ?blinkgap=900 allows a slower double blink.
 */
export function blinkOptions(search = "") {
  const params = new URLSearchParams(search);
  const gap = Number(params.get("blinkgap"));
  return {
    enabled: params.get("blink") !== "off",
    maxGapMs: Number.isFinite(gap) && gap >= 300 && gap <= 2000 ? gap : DOUBLE_BLINK_MAX_MS,
  };
}
