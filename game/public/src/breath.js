// Holding your breath: for up to three seconds every heartbeat ring shrinks, then she gasps and
// for a moment the rings grow. It changes the noise the game hears, never the measured pulse.

export const HOLD_MAX = 3; // seconds of held breath from full lungs
export const GASP_SECONDS = 2.5; // loud recovery after a full hold
export const REFILL_SECONDS = 6; // empty to full again
export const HOLD_RING = 0.35;
export const GASP_RING = 1.5;

export class Breath {
  constructor() {
    this.reset();
  }

  reset() {
    this.air = 1;
    this.gasp = 0;
    this.holding = false;
    this.needsRelease = false; // after a gasp the key must come up before the next hold
  }

  /** @returns {"gasp"|null} "gasp" on the frame she lets the breath out. */
  update(dt, wantHold) {
    if (!wantHold) this.needsRelease = false;
    if (this.gasp > 0) {
      this.holding = false;
      this.gasp = Math.max(0, this.gasp - dt);
      return null;
    }
    if (wantHold && this.air > 0 && !this.needsRelease) {
      this.holding = true;
      this.air = Math.max(0, this.air - dt / HOLD_MAX);
      if (this.air === 0) return this.release();
      return null;
    }
    if (this.holding) return this.release();
    this.air = Math.min(1, this.air + dt / REFILL_SECONDS);
    return null;
  }

  /** A short hold costs a short gasp; emptying the lungs costs the full one. */
  release() {
    this.holding = false;
    this.needsRelease = true;
    this.gasp = Math.max(0.6, GASP_SECONDS * (1 - this.air));
    return "gasp";
  }

  /** Multiplier on the next heartbeat ring. */
  get ringScale() {
    if (this.holding) return HOLD_RING;
    if (this.gasp > 0) return GASP_RING;
    return 1;
  }
}
