import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Sound } from "../public/src/audio.js";

// Minimal stand-in for the Web Audio API. It records what the game builds so the tests can check it.
class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.targetCalls = 0;
  }
  setValueAtTime(v) {
    this.value = v;
    return this;
  }
  linearRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  exponentialRampToValueAtTime(v) {
    this.value = v;
    return this;
  }
  setTargetAtTime(v) {
    this.value = v;
    this.targetCalls++;
    return this;
  }
  cancelScheduledValues() {
    return this;
  }
}

class FakeNode {
  constructor(ctx) {
    this.ctx = ctx;
    this.targets = [];
    this.started = null;
    this.stopped = null;
    ctx.nodes.push(this);
  }
  connect(target) {
    this.targets.push(target);
    return target;
  }
  disconnect() {
    this.targets = [];
  }
  start(t = 0) {
    this.started = t;
  }
  stop(t = 0) {
    this.stopped = t;
  }
}

class FakeGain extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.gain = new FakeParam(1);
  }
}

class FakeOscillator extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.type = "sine";
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
  }
}

class FakeFilter extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.type = "lowpass";
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
  }
}

class FakeBufferSource extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.buffer = null;
    this.loop = false;
  }
}

class FakeConvolver extends FakeNode {
  constructor(ctx) {
    super(ctx);
    this.buffer = null;
  }
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.nodes = [];
    this.destination = new FakeNode(this);
  }
  createGain() {
    return new FakeGain(this);
  }
  createOscillator() {
    return new FakeOscillator(this);
  }
  createBiquadFilter() {
    return new FakeFilter(this);
  }
  createBufferSource() {
    return new FakeBufferSource(this);
  }
  createConvolver() {
    return new FakeConvolver(this);
  }
  createBuffer(numCh, len, rate) {
    const channels = Array.from({ length: numCh }, () => new Float32Array(len));
    return {
      numberOfChannels: numCh,
      length: len,
      sampleRate: rate,
      getChannelData: (ch) => channels[ch],
    };
  }
  count(kind) {
    return this.nodes.filter((n) => n instanceof kind).length;
  }
}

const SFX_METHODS = [
  ["heartbeat", [0.5, true]],
  ["thump", [0, 60, 0.3]],
  ["blip", [880, 0.08, 0.15, "triangle"]],
  ["footstep", [true, 0.1]],
  ["lanternCatch", [20, 0, -Math.PI / 2]],
  ["suspicious", []],
  ["caught", []],
  ["pickup", []],
  ["alarm", [1]],
  ["sting", []],
  ["vanish", []],
  ["intel", []],
  ["tick", []],
  ["win", []],
  ["cardDeal", []],
  ["cardFlip", []],
  ["uiMove", []],
  ["uiConfirm", []],
  ["coreStolen", []],
];

const SCENE_NAMES = ["title", "play", "clear", "win", "silent"];

let sound;

beforeEach(() => {
  globalThis.AudioContext = FakeAudioContext;
  sound = new Sound();
});

afterEach(() => {
  sound.dispose();
  delete globalThis.AudioContext;
});

test("before unlock every method is a safe no-op", async () => {
  // The browser-style AudioContext is not created until unlock, so nothing should be built.
  for (const [name, args] of SFX_METHODS) {
    assert.doesNotThrow(() => sound[name](...args), name);
  }
  assert.doesNotThrow(() => sound.setScene("play"));
  assert.doesNotThrow(() => sound.setTension({ stress: 1, detection: 1, alarm: true }));
  assert.doesNotThrow(() => sound.toggleMute());
  sound.toggleMute(); // back to unmuted
  assert.equal(sound.ctx, null);
  assert.equal(sound.musicTimer, null);
  // Give the timeouts scheduled by suspicious/caught/pickup a chance to fire, and make sure they are still harmless.
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(sound.ctx, null);
});

test("unlock builds the mix: master, music bus at 0.35, reverb send, and a 2.2 s stereo impulse", () => {
  sound.unlock();
  assert.ok(sound.ctx instanceof FakeAudioContext);
  assert.equal(sound.master.gain.value, 0.8);
  assert.equal(sound.music.gain.value, 0.35);
  assert.equal(sound.wet.gain.value, 0.25);
  assert.equal(sound.convolver.buffer.numberOfChannels, 2);
  assert.equal(sound.convolver.buffer.length, Math.floor(48000 * 2.2));
  assert.ok(sound.musicTimer, "scheduler interval should be running after unlock");
});

test("unlock twice does not create a second context or second scheduler", () => {
  sound.unlock();
  const ctx = sound.ctx;
  const timer = sound.musicTimer;
  sound.unlock();
  sound.startMusicScheduler();
  assert.equal(sound.ctx, ctx);
  assert.equal(sound.musicTimer, timer);
});

test("a browser without Web Audio can enter play, and mute survives a later unlock", () => {
  delete globalThis.AudioContext;
  sound.unlock();
  sound.lanternCatch(0, 40, 0);
  assert.equal(sound.ctx, null);
  sound.toggleMute();
  globalThis.AudioContext = FakeAudioContext;
  sound.unlock();
  assert.equal(sound.master.gain.value, 0);
});

test("setScene works for every scene, ignores unknown names and repeats", () => {
  sound.unlock();
  for (const name of SCENE_NAMES) {
    assert.doesNotThrow(() => sound.setScene(name), name);
    assert.equal(sound.scene, name);
  }
  assert.doesNotThrow(() => sound.setScene("nonsense"));
  assert.equal(sound.scene, "silent");
  assert.doesNotThrow(() => sound.setScene("constructor"));
  assert.equal(sound.scene, "silent");

  sound.setScene("play");
  const calls = sound.padGain.gain.targetCalls;
  sound.setScene("play");
  assert.equal(sound.padGain.gain.targetCalls, calls, "calling the same scene again must do nothing");
});

test("silent fades the pad to zero and play brings it back", () => {
  sound.unlock();
  sound.setScene("play");
  assert.ok(sound.padGain.gain.value > 0.5);
  sound.setScene("silent");
  assert.equal(sound.padGain.gain.value, 0);
  sound.setScene("title");
  assert.ok(sound.padGain.gain.value > 0.4);
});

test("setTension runs with several values, and an unchanged value sends nothing new", () => {
  sound.unlock();
  sound.setScene("play");
  for (const t of [
    {},
    { stress: 0.2 },
    { stress: 0.7, detection: 0.5 },
    { stress: 1, detection: 1, alarm: true },
    { stress: -3, detection: 9 },
  ]) {
    assert.doesNotThrow(() => sound.setTension(t), JSON.stringify(t));
  }

  sound.setTension({ stress: 0.5, detection: 0.5 });
  const before = [sound.riserGain.gain.targetCalls, sound.riser.frequency.targetCalls, sound.ostGain.gain.targetCalls];
  sound.setTension({ stress: 0.5, detection: 0.5 });
  const after = [sound.riserGain.gain.targetCalls, sound.riser.frequency.targetCalls, sound.ostGain.gain.targetCalls];
  assert.deepEqual(after, before, "same values must not touch the audio graph again");
});

test("detection riser is silent below 0.15 and about 0.06 at full detection", () => {
  sound.unlock();
  sound.setTension({ detection: 0.1 });
  assert.equal(sound.riserGain.gain.value, 0);
  sound.setTension({ detection: 1 });
  assert.ok(Math.abs(sound.riserGain.gain.value - 0.06) < 1e-9);
  assert.equal(sound.riser.frequency.value, 600);
});

test("the ostinato is silent when calm and follows tension when playing", () => {
  sound.unlock();
  sound.setScene("play");
  sound.setTension({});
  assert.equal(sound.ostGain.gain.value, 0);
  sound.setTension({ stress: 1, detection: 1 });
  assert.ok(sound.ostGain.gain.value > 0.1);
});

test("the scheduler plays notes ahead of the clock: play under tension with the alarm on", () => {
  sound.unlock();
  sound.setScene("play");
  sound.setTension({ stress: 1, detection: 1, alarm: true });
  const before = sound.ctx.count(FakeOscillator);
  for (let i = 0; i < 40; i++) {
    sound.ctx.currentTime += 0.1;
    assert.doesNotThrow(() => sound._tick());
  }
  assert.ok(sound.ctx.count(FakeOscillator) > before, "notes should have been scheduled");
  assert.ok(sound.step > 0, "eighth-note steps should have advanced");
});

test("the clear scene plays the harp arpeggio loop", () => {
  sound.unlock();
  sound.setScene("clear");
  const before = sound.arpIndex;
  for (let i = 0; i < 20; i++) {
    sound.ctx.currentTime += 0.1;
    sound._tick();
  }
  assert.ok(sound.arpIndex > before);
});

test("every SFX method runs without throwing after unlock", async () => {
  sound.unlock();
  sound.setScene("play");
  sound.setTension({ stress: 0.5 });
  for (const [name, args] of SFX_METHODS) {
    assert.doesNotThrow(() => sound[name](...args), name);
  }
  // Let the setTimeout-based effects fire, so an error inside them would show up in this test.
  await new Promise((r) => setTimeout(r, 400));
});

test("random pitch wobble stays within ±4%", () => {
  sound.unlock();
  const originals = Math.random;
  try {
    Math.random = () => 0; // jitter factor -4%
    sound.blip(1000, 0.05, 0.1, "sine");
    const low = sound.ctx.nodes.at(-2).frequency.value;
    Math.random = () => 1 - 1e-9; // jitter factor +4%
    sound.blip(1000, 0.05, 0.1, "sine");
    const high = sound.ctx.nodes.at(-2).frequency.value;
    assert.ok(Math.abs(low - 960) < 1e-6, `low was ${low}`);
    assert.ok(Math.abs(high - 1040) < 1e-3, `high was ${high}`);
  } finally {
    Math.random = originals;
  }
});

test("toggleMute silences master and restores it", () => {
  sound.unlock();
  sound.toggleMute();
  assert.equal(sound.master.gain.value, 0);
  assert.equal(sound.muted, true);
  sound.toggleMute();
  assert.equal(sound.master.gain.value, 0.8);
  assert.equal(sound.muted, false);
});

test("the listening sentry's lantern follows screen direction and fades over distance", (t) => {
  sound.unlock();
  const ctx = sound.ctx;
  ctx.createStereoPanner = () => Object.assign(new FakeNode(ctx), { pan: new FakeParam() });
  const tone = t.mock.method(sound, "_tone", () => {});
  function strike(dx, dy, heading) {
    sound.lanternCatch(dx, dy, heading);
    const [, , volume, , , output] = tone.mock.calls.at(-1).arguments;
    assert.equal(output.targets[0], sound.sfx);
    return { pan: output.pan.value, volume };
  }
  const near = strike(0, 40, 0);
  const far = strike(0, 160, 0);
  assert.ok(near.pan > 0 && far.pan === near.pan);
  assert.ok(near.volume > far.volume);
  assert.ok(strike(0, 40, Math.PI).pan < 0);
  assert.equal(strike(0, 0, 0).pan, 0);
  const calls = tone.mock.callCount();
  sound.lanternCatch(400, 0, 0);
  sound.toggleMute();
  sound.lanternCatch(10, 0, 0);
  assert.equal(tone.mock.callCount(), calls);
});

test("stop and dispose clear the scheduler interval", () => {
  sound.unlock();
  assert.ok(sound.musicTimer);
  sound.dispose();
  assert.equal(sound.musicTimer, null);
  sound.dispose(); // safe to call twice
  sound.stop();
  assert.equal(sound.musicTimer, null);
});

/** Runs alarm(seconds) and returns how many lub-dub pairs went to the sfx bus. */
function alarmPairs(seconds) {
  const seen = [];
  const original = sound._thumpTo;
  sound._thumpTo = (...args) => {
    seen.push(args);
    return original.apply(sound, args);
  };
  try {
    sound.alarm(seconds);
  } finally {
    delete sound._thumpTo;
  }
  return seen.filter((a) => a[3] === sound.sfx).length / 2;
}

test("alarm has no two-tone siren and its heartbeat grows with seconds", () => {
  sound.unlock();
  const short = alarmPairs(1);
  const long = alarmPairs(4);
  const sirens = sound.ctx.nodes.filter(
    (n) => n instanceof FakeOscillator && n.type === "sawtooth" && [620, 880].includes(n.frequency.value),
  );
  assert.equal(sirens.length, 0, "no sawtooth should sit on the 620/880 Hz siren pitches");
  assert.ok(short >= 2, `1 s alarm should have at least 2 beat pairs, had ${short}`);
  assert.ok(long >= 6, `4 s alarm should have at least 6 beat pairs, had ${long}`);
  assert.ok(long > short, "a longer alarm should have more beats");
  sound.stop();
});

test("with the alarm on, the music bus gets a lub-dub on every quarter note", () => {
  sound.unlock();
  sound.setScene("play");
  const musicHits = () => {
    let count = 0;
    const original = sound._thumpTo;
    sound._thumpTo = (...args) => {
      if (args[3] === sound.music) count++;
      return original.apply(sound, args);
    };
    try {
      for (let i = 0; i < 40; i++) {
        sound.ctx.currentTime += 0.1;
        sound._tick();
      }
    } finally {
      delete sound._thumpTo;
    }
    return count;
  };

  sound.setTension({ stress: 0.5, detection: 0.5, alarm: false });
  assert.equal(musicHits(), 0, "no heartbeat on the music bus without the alarm");

  sound.setTension({ stress: 1, detection: 1, alarm: true });
  // Roughly 4 s of music at 84 to 120 bpm eighths: about 8 or more quarter notes, two thumps each.
  assert.ok(musicHits() >= 16, "the alarm should put a lub-dub on each quarter note");
  sound.stop();
});
