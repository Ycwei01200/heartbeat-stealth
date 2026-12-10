// All sound is synthesised with the Web Audio API: no audio files to license or download.

export class Sound {
  constructor() {
    this.ctx = null;
    this.nextBeatAt = 0;
    this.muted = false;
  }

  /** Browsers only allow audio after a user gesture, so this is called on the first key press. */
  unlock() {
    if (this.ctx) return;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.startAmbience();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.8;
  }

  /** Low filtered noise bed, so the facility never feels totally silent. */
  startAmbience() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; // brown-ish noise
      d[i] = last * 3;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 180;
    const g = ctx.createGain();
    g.gain.value = 0.18;
    src.connect(lp).connect(g).connect(this.master);
    src.start();
  }

  /**
   * Plays a "lub-dub" in time with the player's real heart rate.
   * Louder and brighter as stress rises, so the player hears their own body.
   */
  heartbeat(bpm, stress) {
    if (!this.ctx || !bpm) return;
    const now = this.ctx.currentTime;
    if (this.nextBeatAt < now) this.nextBeatAt = now + 0.05;
    if (this.nextBeatAt > now + 0.15) return; // schedule just ahead of time
    const t = this.nextBeatAt;
    const vol = 0.35 + 0.65 * stress;
    this.thump(t, 62 + 20 * stress, vol);
    this.thump(t + 0.16, 52 + 16 * stress, vol * 0.7);
    this.nextBeatAt = t + 60 / Math.max(40, Math.min(180, bpm));
  }

  thump(t, freq, vol) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.25);
  }

  blip(freq = 880, dur = 0.08, vol = 0.15, type = "triangle") {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Guard noticed something. */
  suspicious() {
    this.blip(660, 0.12, 0.12, "square");
    setTimeout(() => this.blip(990, 0.12, 0.1, "square"), 110);
  }

  caught() {
    if (!this.ctx) return;
    [440, 330, 220].forEach((f, i) => setTimeout(() => this.blip(f, 0.25, 0.2, "sawtooth"), i * 160));
  }

  pickup() {
    [660, 880, 1320].forEach((f, i) => setTimeout(() => this.blip(f, 0.1, 0.12), i * 70));
  }

  /** The jump-scare: a loud two-tone siren plus a metallic slam. */
  alarm(seconds = 3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    // slam
    const len = ctx.sampleRate * 0.4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const n = ctx.createBufferSource();
    n.buffer = buf;
    const ng = ctx.createGain();
    ng.gain.value = 0.9;
    n.connect(ng).connect(this.master);
    n.start(t);
    // siren
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sawtooth";
    for (let i = 0; i < seconds * 2; i++) {
      o.frequency.setValueAtTime(i % 2 ? 620 : 880, t + i * 0.5);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.05);
    g.gain.setValueAtTime(0.16, t + seconds - 0.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2400;
    o.connect(lp).connect(g).connect(this.master);
    o.start(t);
    o.stop(t + seconds + 0.05);
  }

  win() {
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.blip(f, 0.3, 0.14), i * 140));
  }
}
