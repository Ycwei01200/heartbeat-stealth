// Talking is loud: when the camera sees you speak, your voice goes out as a ring bigger than a
// heartbeat, and any patrol it reaches comes to look.
//
// The laptop camera sends one "talk" message when the SDK sees you start talking, and repeats it
// about once a second while you keep talking, stamped with the SDK's own timestamp in
// microseconds. The game turns those into voice rings with a cooldown, so a long sentence
// sends a ring every couple of seconds instead of one per message, and it drops messages that
// arrive late (a backlog after the camera or the Wi-Fi stalled), like blinks.

import { UNITS_PER_METRE } from "./heartbeat.js";

export const TALK_REACH = 12 * UNITS_PER_METRE; // how far a voice ring travels, world units
export const TALK_COOLDOWN_MS = 1500; // after a voice ring, talking sends no new one for this long
export const TALK_STALE_MS = 1500; // a message that reaches the game this much later than usual is dropped

export class TalkGesture {
  constructor({ cooldownMs = TALK_COOLDOWN_MS, staleMs = TALK_STALE_MS } = {}) {
    this.cooldownMs = cooldownMs;
    this.staleMs = staleMs;
    this.reset();
  }

  reset() {
    this.lastUs = null; // newest message timestamp seen, to drop repeats and late arrivals
    this.cooldownUntilMs = -Infinity;
    this.bestLagMs = Infinity; // smallest (arrival time − SDK time) seen: the normal delay
    this.stale = 0; // messages dropped for arriving late
  }

  /**
   * Records one "talk" message. `sdkUs` is the SDK timestamp (µs); when a sensor sends none,
   * the arrival time is used instead. `nowMs` is the game clock. Returns true when this message
   * should send a voice ring.
   */
  push(sdkUs, nowMs) {
    const us = Number.isFinite(sdkUs) && sdkUs > 0 ? sdkUs : nowMs * 1000;
    if (this.lastUs != null && us <= this.lastUs) return false;
    this.lastUs = us;
    const lagMs = nowMs - us / 1000;
    this.bestLagMs = Math.min(this.bestLagMs, lagMs);
    if (lagMs - this.bestLagMs > this.staleMs) {
      this.stale += 1;
      return false;
    }
    if (nowMs < this.cooldownUntilMs) return false;
    this.cooldownUntilMs = nowMs + this.cooldownMs;
    return true;
  }
}

/** ?talk=off in the page address turns voice rings off without touching the settings. */
export function talkOptions(search = "") {
  return { enabled: new URLSearchParams(search).get("talk") !== "off" };
}
