// All sound is synthesised with the Web Audio API: no audio files to license or download.

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
/** ±4% pitch wobble so repeated sounds never play identically. */
const jitter = (f) => f * (1 + (Math.random() * 2 - 1) * 0.04);

// Key of D Phrygian dominant (D Eb F# G A Bb C), as semitones above D.
const SCALE = [0, 1, 4, 5, 7, 8, 10];
const D4 = 62;
const LOW_D = 38; // D2
const LOW_EB = 39; // Eb2
const WIN_NOTES = [74, 78, 81, 86]; // D major, rising
const CLEAR_ARP = [62, 66, 69, 74, 78, 74, 69, 66]; // D major harp loop

const SCENES = {
  title: { pad: 0.5, plucks: true, ostinato: false, arp: false },
  play: { pad: 0.55, plucks: true, ostinato: true, arp: false },
  clear: { pad: 0.35, plucks: false, ostinato: false, arp: true },
  win: { pad: 0.4, plucks: false, ostinato: false, arp: false },
  silent: { pad: 0, plucks: false, ostinato: false, arp: false },
};

const CROSSFADE = 0.5; // setTargetAtTime time constant: about 1.5 s to reach 95%
const TICK_MS = 100; // scheduler interval
const LOOKAHEAD = 0.2; // seconds of music scheduled ahead of the clock

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.scene = null;
    this.tensionGoal = 0; // target tension, 0 to 1, set by setTension
    this.tensionLevel = 0; // smoothed tension, drives tempo
    this.alarmOn = false;
    this.musicTimer = null;
    this.step = 0; // eighth-note counter
    this.nextStep = 0;
    this.nextPluck = 0;
    this.nextArp = 0;
    this.arpIndex = 0;
    this._targets = {}; // last value sent to each gain, so unchanged values cost nothing
  }

  /** Browsers only allow audio after a user gesture, so this is called on the first key press. */
  unlock() {
    if (this.ctx || typeof globalThis.AudioContext !== "function") return;
    const ctx = (this.ctx = new globalThis.AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);

    // SFX and music each feed the master; both also feed one reverb send (wet 0.25).
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 1;
    this.sfx.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = 0.35;
    this.music.connect(this.master);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 1;
    this.sfx.connect(this.reverbIn);
    this.music.connect(this.reverbIn);
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this._impulse(2.2);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.25;
    this.reverbIn.connect(this.convolver).connect(this.wet).connect(this.master);

    this.startAmbience();
    this._startMusicNodes();
    this.nextStep = ctx.currentTime + 0.1;
    this.nextPluck = ctx.currentTime + 0.5;
    this.nextArp = ctx.currentTime + 0.1;
    this._applyMix(CROSSFADE);
    this.startMusicScheduler();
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

  // ---------------------------------------------------------------------------
  // Adaptive music
  // ---------------------------------------------------------------------------

  /** Starts the lookahead scheduler (every 100 ms). Safe to call twice. */
  startMusicScheduler() {
    if (this.musicTimer) return;
    this.musicTimer = setInterval(() => this._tick(), TICK_MS);
    this.musicTimer.unref?.();
  }

  /** Clears the scheduler interval. Music stays silent until unlock runs again. */
  stop() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  dispose() {
    this.stop();
  }

  /**
   * Picks the scene: "title" | "play" | "clear" | "win" | "silent".
   * Crossfades about 1.5 s. Asking for the current scene again does nothing.
   */
  setScene(name) {
    if (!Object.hasOwn(SCENES, name) || name === this.scene) return;
    this.scene = name;
    if (this.ctx && name === "win") {
      const t0 = this.ctx.currentTime + 0.05;
      WIN_NOTES.forEach((m, i) => this._pluck(hz(m), t0 + i * 0.11, 0.16, 1.8, this.music));
    }
    this._applyMix(CROSSFADE);
  }

  /**
   * Called every frame. Values are smoothed, and unchanged values send nothing to the audio graph.
   * detection drives a quiet riser: silent below 0.15, about 0.06 at 1.
   */
  setTension({ stress = 0, detection = 0, alarm = false } = {}) {
    const s = clamp01(stress);
    const d = clamp01(detection);
    this.alarmOn = Boolean(alarm);
    this.tensionGoal = clamp01(0.6 * s + 0.4 * d + (this.alarmOn ? 0.3 : 0));
    if (!this.ctx) return;
    this._ramp("riserF", this.riser.frequency, 200 + 400 * d, 0.2);
    this._ramp("riserG", this.riserGain.gain, d < 0.15 ? 0 : (0.06 * (d - 0.15)) / 0.85, 0.2);
    this._applyMix(CROSSFADE);
  }

  _startMusicNodes() {
    const ctx = this.ctx;

    // Drone pad: D2 and A2, each a pair of detuned sawtooths through a lowpass whose cutoff an LFO breathes.
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padGain.connect(this.music);
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.08;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 120;
    lfo.connect(lfoDepth);
    for (const midi of [LOW_D, LOW_D + 7]) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 500;
      lp.Q.value = 0.7;
      lfoDepth.connect(lp.frequency);
      lp.connect(this.padGain);
      for (const detune of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = hz(midi);
        o.detune.value = detune;
        o.connect(lp);
        o.start();
      }
    }
    lfo.start();

    // Tension ostinato: its gain follows tension, so it is silent when calm.
    this.ostGain = ctx.createGain();
    this.ostGain.gain.value = 0;
    this.ostGain.connect(this.music);

    // Detection riser: a quiet rising sine.
    this.riser = ctx.createOscillator();
    this.riser.type = "sine";
    this.riser.frequency.value = 200;
    this.riserGain = ctx.createGain();
    this.riserGain.gain.value = 0;
    this.riser.connect(this.riserGain).connect(this.music);
    this.riser.start();
  }

  /** Sets every music layer's gain for the current scene and tension. */
  _applyMix(tc = CROSSFADE) {
    if (!this.ctx) return;
    const s = SCENES[this.scene] || SCENES.silent;
    this._ramp("pad", this.padGain.gain, s.pad, tc);
    this._ramp("ost", this.ostGain.gain, s.ostinato ? 0.14 * this.tensionGoal : 0, 0.3);
  }

  /** setTargetAtTime, skipped when the value has barely changed since the last call. */
  _ramp(key, param, value, tc) {
    const last = this._targets[key];
    if (last !== undefined && Math.abs(last - value) < 0.002) return;
    this._targets[key] = value;
    param.setTargetAtTime(value, this.ctx.currentTime, tc);
  }

  /** Runs every 100 ms and schedules notes up to LOOKAHEAD seconds ahead on the audio clock. */
  _tick() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const horizon = now + LOOKAHEAD;
    this.tensionLevel += (this.tensionGoal - this.tensionLevel) * 0.1;

    if (this.nextStep < now - 0.5) this.nextStep = now + 0.05; // tab was hidden, so catch up
    while (this.nextStep < horizon) {
      this._step(this.nextStep);
      this.nextStep += 30 / (84 + 36 * this.tensionLevel); // one eighth note: 84 bpm calm, 120 bpm at full tension
    }

    if (this.nextPluck < now - 0.5) this.nextPluck = now + 0.2;
    while (this.nextPluck < horizon) {
      if (SCENES[this.scene]?.plucks) this._lyre(this.nextPluck);
      this.nextPluck += (1.5 + Math.random() * 1.5) * (0.6 + 0.8 * this.tensionGoal); // sparser under tension
    }

    if (this.nextArp < now - 0.5) this.nextArp = now + 0.05;
    while (this.nextArp < horizon) {
      if (SCENES[this.scene]?.arp) {
        this._pluck(hz(CLEAR_ARP[this.arpIndex % CLEAR_ARP.length]), this.nextArp, 0.14, 1.4, this.music);
        this.arpIndex++;
      }
      this.nextArp += 0.2;
    }
  }

  /** One eighth note: the ostinato pulse and, while the alarm is on, a heartbeat on every quarter note. */
  _step(t) {
    const i = this.step++;
    if (SCENES[this.scene]?.ostinato && this.tensionGoal > 0.05) {
      this._tone(hz(i % 4 === 2 ? LOW_EB : LOW_D), t, 0.5, 0.16, "sine", this.ostGain);
    }
    if (this.alarmOn && i % 2 === 0) this._lubDub(t, 0.7, this.music);
  }

  _lyre(t) {
    let midi = D4 + SCALE[Math.floor(Math.random() * SCALE.length)];
    if (Math.random() < 0.5) midi += 12;
    if (midi > 83) midi -= 12; // keep to octaves 4 and 5
    this._pluck(hz(midi), t, 0.16, 1.6, this.music);
  }

  // ---------------------------------------------------------------------------
  // Synthesis helpers
  // ---------------------------------------------------------------------------

  /** A lub-dub pair: the second beat comes 0.16 s after the first, at 70% of its volume. */
  _lubDub(t, vol, dest, freq = 60) {
    this._thumpTo(t, freq, vol, dest);
    this._thumpTo(t + 0.16, freq * 0.85, vol * 0.7, dest);
  }

  /** Low-passed noise burst, the "chest" texture under each heart sound. */
  _chest(t, vol, dest) {
    const n = this._noise(0.12, 2);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 180;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    n.connect(lp).connect(g).connect(dest);
    n.start(t);
  }

  /** Quiet high string tremolo: two detuned sawtooths (D5, Eb5), 12 Hz amplitude tremolo, faded in and out. */
  _alarmStrings(t, dur) {
    const ctx = this.ctx;
    const end = t + dur + 0.1;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 900;
    bp.Q.value = 0.8;
    const trem = ctx.createGain();
    trem.gain.value = 0.5; // the LFO swings this between 0 and 1
    const lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 12;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.5;
    lfo.connect(lfoDepth).connect(trem.gain);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.06, t + dur * 0.3);
    env.gain.setValueAtTime(0.06, t + dur * 0.7);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    bp.connect(trem).connect(env).connect(this.sfx);
    for (const midi of [74, 75]) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(midi);
      o.connect(bp);
      o.start(t);
      o.stop(end);
    }
    lfo.start(t);
    lfo.stop(end);
  }

  /** One enveloped oscillator note. */
  _tone(freq, t, vol, dur, type, dest) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Plucked string tone: a triangle with a faint overtone that dies faster. */
  _pluck(freq, t, vol, decay, dest) {
    this._tone(freq, t, vol, decay, "triangle", dest);
    this._tone(freq * 2.01, t, vol * 0.15, decay * 0.4, "sine", dest);
  }

  /** Bell: inharmonic sine partials with long decay. */
  _bell(freq, t, vol, dur, dest) {
    [
      [1, 1],
      [2.76, 0.3],
      [5.4, 0.12],
    ].forEach(([ratio, amp], i) => this._tone(freq * ratio, t, vol * amp, dur / (i + 1), "sine", dest));
  }

  /** Decaying white noise source. power sets how fast it fades. */
  _noise(seconds, power = 3) {
    const ctx = this.ctx;
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** power;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    return src;
  }

  /** Stereo impulse response: decaying noise. */
  _impulse(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    return buf;
  }

  // ---------------------------------------------------------------------------
  // Sound effects
  // ---------------------------------------------------------------------------

  /** Lub-dub at the simulation beat that also emits the on-screen wave. */
  heartbeat(stress, attack = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = 0.35 + 0.65 * stress;
    this.thump(t, 62 + 20 * stress, vol);
    this.thump(t + 0.16, 52 + 16 * stress, vol * 0.7);
    if (attack) this.blip(210, 0.24, 0.17, "triangle");
  }

  thump(t, freq, vol) {
    this._thumpTo(t, freq, vol, this.sfx);
  }

  /** Low sine with a pitch drop: one heart sound, routed to dest. */
  _thumpTo(t, freq, vol, dest) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freq * 1.6, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.25);
  }

  blip(freq = 880, dur = 0.08, vol = 0.15, type = "triangle") {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = jitter(freq);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  footstep(behind, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const duration = 0.075;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = jitter(behind ? 360 : 650);
    const gain = ctx.createGain();
    gain.gain.value = jitter(0.15);
    noise.connect(filter).connect(gain).connect(this.sfx);
    noise.start(ctx.currentTime + delay);
  }

  /** Guard noticed something. */
  /** The wire handle taps the lantern hood as a listening sentry arrests his stride. */
  lanternCatch(dx, dy, heading) {
    if (!this.ctx || this.muted) return;
    const distance = Math.hypot(dx, dy);
    const proximity = 1 - distance / 280;
    if (proximity <= 0.02) return;
    let output = this.sfx;
    if (this.ctx.createStereoPanner) {
      const panner = this.ctx.createStereoPanner();
      const lateral = dy * Math.cos(heading) - dx * Math.sin(heading);
      panner.pan.value = 0.86 * lateral / Math.max(1, distance);
      panner.connect(this.sfx);
      output = panner;
    }
    const t = this.ctx.currentTime;
    const pitch = jitter(765);
    const strength = 0.12 * proximity;
    this._tone(pitch, t, strength, 0.16, "sine", output);
    this._tone(pitch * 2.71, t, strength * 0.31, 0.085, "sine", output);
    this._tone(pitch * 1.06, t + 0.043, strength * 0.24, 0.08, "triangle", output);
  }

  /** Pebble lands: two quick stone knocks, panned to where it fell. */
  stoneClack(dx, dy, heading) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const distance = Math.hypot(dx, dy);
    const proximity = Math.max(0.15, 1 - distance / 400);
    let output = this.sfx;
    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      const lateral = dy * Math.cos(heading) - dx * Math.sin(heading);
      panner.pan.value = 0.8 * lateral / Math.max(1, distance);
      panner.connect(this.sfx);
      output = panner;
    }
    [0, 0.09].forEach((delay, i) => {
      const duration = 0.05;
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let j = 0; j < samples.length; j++) samples[j] = (Math.random() * 2 - 1) * (1 - j / samples.length) ** 6;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = jitter(i ? 1900 : 2600);
      filter.Q.value = 3;
      const gain = ctx.createGain();
      gain.gain.value = (i ? 0.22 : 0.4) * proximity;
      noise.connect(filter).connect(gain).connect(output);
      noise.start(ctx.currentTime + delay);
    });
  }

  /** Fire smothered: a falling hiss. */
  douse() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const duration = 0.6;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(3200, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(900, ctx.currentTime + duration);
    const gain = ctx.createGain();
    gain.gain.value = 0.18;
    noise.connect(filter).connect(gain).connect(this.sfx);
    noise.start();
  }

  /** A brazier catches again: a soft whump, quieter with distance. */
  relight(dx, dy) {
    if (!this.ctx || this.muted) return;
    const proximity = 1 - Math.hypot(dx, dy) / 450;
    if (proximity <= 0.05) return;
    this._tone(jitter(110), this.ctx.currentTime, 0.12 * proximity, 0.35, "sine", this.sfx);
  }

  /** Letting a held breath go: a short rush of air. */
  gasp() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const duration = 0.45;
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const k = i / samples.length;
      samples[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * Math.min(1, k * 1.6)) * (1 - k);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = jitter(1100);
    filter.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.value = 0.2;
    noise.connect(filter).connect(gain).connect(this.sfx);
    noise.start();
  }

  /** A soft swish as the pebble leaves her hand. */
  throwSwish() {
    if (!this.ctx || this.muted) return;
    this._tone(jitter(420), this.ctx.currentTime, 0.035, 0.12, "triangle", this.sfx);
  }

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

  /**
   * The jump-scare: a metallic slam and a deep sub boom, then a loud heartbeat that speeds up
   * from 110 to 150 bpm over `seconds` (capped at 10), with string tremolo under it.
   */
  alarm(seconds = 3) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = Math.min(Math.max(Number(seconds) || 0, 0), 10);
    // slam
    const n = this._noise(0.4, 3);
    const ng = ctx.createGain();
    ng.gain.value = 0.9;
    n.connect(ng).connect(this.sfx);
    n.start(t);
    // sub boom: sine sweeping 55 to 30 Hz over 0.6 s
    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(55, t);
    boom.frequency.exponentialRampToValueAtTime(30, t + 0.6);
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.9, t + 0.01);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    boom.connect(bg).connect(this.sfx);
    boom.start(t);
    boom.stop(t + 0.65);
    // heartbeat: 110 bpm at the start, 150 bpm at the end
    const start = t + 0.35;
    const end = t + dur;
    for (let beat = start; beat < end; ) {
      const progress = Math.min(1, (beat - start) / Math.max(0.01, end - start));
      this._lubDub(beat, 0.9, this.sfx);
      this._chest(beat, 0.35, this.sfx);
      this._chest(beat + 0.16, 0.25, this.sfx);
      beat += 60 / (110 + 40 * progress);
    }
    this._alarmStrings(t, dur);
  }

  /** Scare guard bursting out: dissonant stab plus a noise hit. */
  sting() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (const f of [311, 330, 466]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sawtooth";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g).connect(this.sfx);
      o.start(t);
      o.stop(t + 1);
    }
    const n = this._noise(0.25, 2);
    const ng = ctx.createGain();
    ng.gain.value = 0.7;
    n.connect(ng).connect(this.sfx);
    n.start(t);
  }

  vanish() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(900, t);
    o.frequency.exponentialRampToValueAtTime(200, t + 0.35);
    g.gain.setValueAtTime(0.1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.45);
  }

  intel() {
    [1047, 1319].forEach((f, i) => setTimeout(() => this.blip(f, 0.08, 0.1), i * 60));
  }

  tick() {
    this.blip(1500, 0.03, 0.06, "square");
  }

  win() {
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.blip(f, 0.3, 0.14), i * 140));
  }

  /** Card deal: a short whoosh, bandpassed noise whose frequency sweeps up. */
  cardDeal() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 0.3;
    const n = this._noise(dur, 0.5);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(bp).connect(g).connect(this.sfx);
    n.start(t);
    n.stop(t + dur + 0.02);
  }

  /** Card flip: a bell shimmer that rings out into the reverb. */
  cardFlip() {
    if (!this.ctx) return;
    this._bell(jitter(1760), this.ctx.currentTime, 0.12, 1.6, this.sfx);
  }

  /** Soft wooden tick. */
  uiMove() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = this._noise(0.025, 3);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1400;
    bp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.value = 0.3;
    n.connect(bp).connect(g).connect(this.sfx);
    n.start(t);
    this.blip(1200, 0.035, 0.05, "sine");
  }

  /** Short consonant chord stab (D major). */
  uiConfirm() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    [62, 66, 69].forEach((m) => this._tone(jitter(hz(m)), t, 0.07, 0.4, "triangle", this.sfx));
  }

  /** Core stolen: a bright bell over a low boom. */
  coreStolen() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this._bell(jitter(1568), t, 0.14, 1.4, this.sfx);
    this.thump(t, 48, 0.7);
  }
}
