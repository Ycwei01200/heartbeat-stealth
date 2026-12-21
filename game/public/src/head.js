// Body controls: keep your head still for about a second and you vanish (the same vanish as
// holding SPACE, with the same rules: calm enough, SHADOW to spend). Turn or nod your head clearly,
// or run out of SHADOW, and you reappear. Walking with the keys does not break it.
//
// The laptop camera sends "head" messages about ten times a second with `motion`: how fast the
// head moves, in face widths per second (see laptop-camera/head.js). Everyone fidgets a little, so
// the "still" line is set per player from how much they moved while sitting still in calibration.

export const STILL_SECONDS = 1; // still this long to vanish
export const DEFAULT_STILL = 0.12; // face widths per second, until calibration has measured you
export const MIN_STILL = 0.05;
export const MAX_STILL = 0.4;
export const BREAK_FACTOR = 3; // moving this many times faster than "still" breaks the vanish
export const HEAD_FRESH_MS = 600; // older head data counts as none

export class HeadStillness {
  constructor() {
    this.samples = []; // { atMs, motion }
    this.still = DEFAULT_STILL;
    this.calibrated = false;
    this.calibrating = null;
    this.active = false; // the head has asked to vanish and not moved since
    this.fps = null;
  }

  /** Forget the stillness so far (entering play): the next vanish needs a fresh second. */
  reset() {
    this.samples = [];
    this.active = false;
    this.wasVanished = false;
  }

  push(motion, nowMs, fps) {
    if (!Number.isFinite(motion) || motion < 0) return;
    this.samples.push({ atMs: nowMs, motion });
    while (this.samples.length && this.samples[0].atMs < nowMs - 3000) this.samples.shift();
    if (Number.isFinite(fps)) this.fps = fps;
    this.calibrating?.push(motion);
  }

  /** True while head data is arriving. */
  arriving(nowMs) {
    const last = this.samples[this.samples.length - 1];
    return Boolean(last) && nowMs - last.atMs < HEAD_FRESH_MS;
  }

  beginCalibration() {
    this.calibrating = [];
  }

  /** Sets the personal "still" line from calibration: well above how much you fidget sitting still. */
  endCalibration() {
    const s = (this.calibrating ?? []).slice().sort((a, b) => a - b);
    this.calibrating = null;
    if (s.length < 10) return false;
    const p90 = s[Math.floor((s.length - 1) * 0.9)];
    this.still = Math.min(MAX_STILL, Math.max(MIN_STILL, p90 * 1.6));
    this.calibrated = true;
    return true;
  }

  /**
   * Advances the gesture. Returns whether the head is asking to vanish this frame. `vanished` is
   * whether the game actually has the player vanished; when it stops (no SHADOW, panic, pulse
   * lost) the head has to be held still again for a full second.
   */
  update(nowMs, vanished) {
    if (!this.arriving(nowMs)) {
      this.active = false;
      return false;
    }
    const last = this.samples[this.samples.length - 1];
    if (this.active) {
      if (last.motion > this.still * BREAK_FACTOR || (this.wasVanished && !vanished)) this.active = false;
    } else {
      const window = this.samples.filter((s) => s.atMs >= nowMs - STILL_SECONDS * 1000);
      const covered = window.length >= 3 && nowMs - window[0].atMs >= STILL_SECONDS * 1000 * 0.8;
      if (covered && window.every((s) => s.motion <= this.still)) this.active = true;
    }
    this.wasVanished = this.active && vanished;
    return this.active;
  }

  /** 0..1: how far into the second of stillness the head is, for the HUD. */
  holdProgress(nowMs) {
    if (this.active || !this.arriving(nowMs)) return this.active ? 1 : 0;
    let since = nowMs;
    for (let i = this.samples.length - 1; i >= 0 && this.samples[i].motion <= this.still; i--) since = this.samples[i].atMs;
    return Math.min(1, (nowMs - since) / (STILL_SECONDS * 1000));
  }
}
