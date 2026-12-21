# Heartbeat Stealth

**The guards can't hear your footsteps. They can hear your heart.**

A short third-person stealth game where your **real pulse**, measured from a normal phone camera by the
[Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra), is the core mechanic.
Stay calm and you fade into the dark. Panic and the flashlights reach further, your heartbeat
becomes a noise the guards walk towards, and they spot you faster.

Built for the DEV *Presage SmartSpectra SDK Challenge* (Round Two). Entertainment and wellness only:
**not a medical device, no medical or diagnostic claims.**

![Iona sneaking through the Peristyle Garden while her heartbeat ring reaches a guard](docs/screenshots/gameplay.jpg)

## Try it in 2 minutes, no phone needed

```bash
cd game && npm install && npm start
```

Open <http://localhost:8787>, press **T** for a sample run, then **hold P** in the game to act out panic.
The simulated pulse climbs, the screen edges redden, your heartbeat rings grow and the guards come
looking. Let go of P and it settles back down. The sample pulse also reacts to the game on its own:
being spotted, a guard searching nearby or the alarm push it up, and standing still in the dark
brings it back down. The sample run uses the same game code as the live SDK signal; only the source
of the numbers changes, and the HUD always says **SAMPLE PULSE**.

The first level teaches the game as you play: eight short prompts at the bottom of the screen
(walk, look, the heartbeat ring, sneak, Shadow, vanish, pulse attack, the core). Each one clears when
you do it. **K** skips them, and the browser remembers that you have seen them.

The game files in `game/public/` also run from any static web host. With no game server there is no
phone connection, so the title screen offers the sample run straight away (press **Enter**).

### Judge quick test (3 minutes)

1. Press **T** on the title screen for the sample pulse.
2. Stand still in the shade and watch Shadow charge; hold **P** to fake panic and watch the rings grow
   and the nearest guard turn toward you.
3. Click the view once (it captures the mouse for looking), then click again to throw a pebble at a
   brazier: the fire goes out and the spot becomes shade. Press
   **B** to throw one the way a double blink at the laptop camera does. Press **X** to act out talking:
   an orange voice ring, bigger than a calm heartbeat, goes out and nearby patrols come to look.
4. Hold **C** next to a patrol to hold your breath, then hear the gasp.
5. Grab the core, survive the alarm, reach the exit. The results screen lists every time a guard heard
   or saw you (guard report: when, which guard, your pulse against your baseline, ring size and
   distance). Press **C** to save a memory card picture (PNG) of the run, or **L** to save the run's
   numbers (pulse rise at the alarm, time back to baseline, breathing, the guard report) as JSON.

Short on time? **Chapters** on the title screen jumps straight to any chapter in the web demo (tick
**Practice mode** so being spotted only warns you), and **Manual** explains every mechanic with pictures.

### What makes it different

Many heart-rate games use your pulse only as a threat. Here a calm pulse is also a **resource**:
staying near your own baseline charges Shadow, which you spend to vanish or to fire a pulse attack
that stuns guards on your next beat. Three Roman levels, tarot upgrades between them, and a pulse
chart of your whole run at the end.

## How it works

```
Android phone (front camera)                Laptop
┌──────────────────────────────┐   HTTP    ┌──────────────────────┐  WebSocket  ┌───────────────┐
│ SmartSpectra SDK (on-device) │ ───────▶  │ game/server.js       │ ──────────▶ │ browser game  │
│ pulse, confidence, breathing │  numbers  │ relays, stores none  │             │ (canvas)      │
└──────────────────────────────┘   only    └──────────────────────┘             └───────────────┘
```

- **Phone app** ([`phone-app/`](phone-app)): runs the SDK with the front camera and sends each new
  pulse value (bpm + SDK confidence), breathing rate and the SDK's framing hint to the laptop.
  The only SDK code is in
  [`signals/PresageProvider.kt`](phone-app/app/src/main/java/com/heartbeatstealth/sensor/signals/PresageProvider.kt).
- **Game** ([`game/`](game)): a dependency-light Node server plus a plain HTML5 canvas game.
  The environment is drawn in code, and sound is synthesised. The tarot screen features original
  anime-style illustrations starring Iona Vale. In play, the camera follows behind her as she walks
  or sneaks. Cover status appears in the top HUD when she steps into shadow.

### What the heart rate does in the game

All of it is relative to **your own baseline**, measured in a 20-second calibration at the start
(median of the readings, so a cough or a glance away barely matters). A naturally fast heart is not punished.

| Your pulse vs. baseline | Effect |
| --- | --- |
| near baseline | **Shadow** recharges, twice as fast in dark tiles. Hold Space to spend it and vanish. |
| rising | guard flashlight cones get longer (up to +55 %) |
| rising | your heartbeat ring grows. It spreads across the floor around Iona on every beat, and a guard it reaches shows **HEARD** and comes to investigate. Sneaking and stopping shrink the ring. |
| rising | detection fills faster, the screen edges redden, the heartbeat sound gets louder |
| always | the heartbeat sound, HUD beat and wave start together at the rhythm of your smoothed BPM reading |

Tap **F** to spend 35% Shadow on a pulse attack. It fires on the next beat and temporarily stuns guards
it reaches in clear line of sight. Walls block the attack, and cameras keep working.
Each site gives you three pebbles. Hold **Q** to see where one will land, then release to throw it:
the clack pulls patrols within earshot over to look, even off an investigation, which opens a gap to slip past.
Throw it at a burning brazier and the fire goes out for 20 seconds: the pool around it becomes shade until the
fire relights or a patrol walks past with his lantern. Standing in firelight makes you easier to spot.

**Blink twice to throw.** With the laptop camera, a quick double blink (two blinks within 0.7 s) throws a
pebble straight ahead, the same throw as releasing **Q**, so your hands stay on the movement keys and your
eyes on the guard. The SDK's blink detection (`MetricType.BLINKING`) is requested alongside pulse and
breathing. One ordinary blink does nothing, since everyone blinks 15 to 20 times a minute; after a throw,
blinks are ignored for 1.5 s; and blinks that reach the game more than 1.5 s later than usual (a backlog after
the camera or Wi-Fi stalled) are dropped. Add `?blink=off` to the page address to turn it off, or
`?blinkgap=900` to allow a slower double blink. In a sample run, press **B** to act out a double blink.

**Talking is loud.** With the laptop camera, the SDK's talking detection (`MetricType.TALKING`) is
requested too. When you start speaking, and about once a second while you keep talking, your voice
goes out as an orange ring 12 m across, through the same hearing rules as a heartbeat ring (walls
muffle it), even while you are vanished. After a voice ring, talking sends no new one for 1.5 s, and
messages that arrive late are dropped, like blinks. Turn it off in Settings (or `?talk=off`) when you
want to narrate a run. In a sample run, press **X** to act out talking.

**Camera check.** While calibrating, three lights show FACE, CHEST and LIGHT, read from the SDK's
framing hint, its status and each pulse reading's confidence. A light is green only when pulse
readings are arriving and the SDK names no problem of that kind; with no data it stays grey.

Hold **C** to hold your breath: for up to 3 seconds your heartbeat rings shrink to about a third, then you gasp
and they grow for a moment. It changes the noise, not your measured pulse, so timing it is the skill.

A guard who actually sees you no longer glances once and leaves: he sweeps two or three spots around where you
were and shouts for the nearest free patrol to help.

After each of the first two levels, pick one of three randomly dealt tarot upgrades.
Use **← / →** to focus a card and **Enter** to choose it, or press **1–3** for a quick pick.
Your picks stack for the current run and can strengthen the attack or make stealth more sustainable.

Picking up the data core triggers an alarm and a 10–12 second lockdown. The final level also starts a
40-second countdown to reach the exit.
The end screen shows a **calm score** and a chart of your pulse over the run, with the alarm and
every time you were spotted marked on it.

Signal handling ([`game/public/src/signals.js`](game/public/src/signals.js)): readings outside
30–220 bpm are dropped, a 5-reading median removes single outliers, and time-aware exponential
smoothing handles the SDK's irregular update rate. If no reading arrives for 8 s, the HUD flags signal
loss and labels the last BPM. The beat keeps that rhythm while Shadow recharge and vanishing are
unavailable until readings resume.

## Setup

### Requirements

- Laptop with Node.js 20+, a browser and a webcam (Windows x64, macOS Apple Silicon or Linux)
- Optional instead of the webcam: an Android 9+ phone, plus Android Studio (or the Android SDK + JDK 17) to build the phone app
- A free Presage API key: register at <https://physiology.presagetech.com/auth/register>

### 1a. Laptop camera (simplest)

```bash
cd laptop-camera
npm install        # downloads the SmartSpectra Node.js SDK (a few hundred MB: all platforms)
npm start          # keep it running next to the game server
```

It runs the Presage SmartSpectra SDK on the laptop's webcam and sends the same numbers the phone
app sends (pulse, SDK confidence, breathing rate, framing hint) to the game server. The key comes
from `SMARTSPECTRA_API_KEY` or `presage.apiKey` in `phone-app/local.properties`. With several
cameras, it lists them; pick one with `CAMERA=1 npm start`. SDK telemetry is switched off.
The HUD then says **LIVE · SmartSpectra · laptop camera**.

The SDK only sends readings once it sees you **down to mid-chest**, not just your face: sit back
about 1 m or tilt the screen back, with light in front of you. Until then the window repeats the
SDK's hint every 10 s. The helper sends pulse and breathing rate by default; slow breathing (12 breaths a minute or fewer)
charges Shadow faster in the game. `BREATHING=0 npm start` asks the SDK for pulse only.
It also asks for blinks (blink twice to throw a pebble); `BLINK=0 npm start` leaves them out, and
`BLINK_LOG=1 npm start` prints each blink the SDK reports, to check detection before playing.
It asks for talking as well (speaking sends a voice ring); `TALK=0 npm start` leaves it out, and
`TALK_LOG=1 npm start` prints each talk message sent.
The phone app does not send blinks or talking yet.

### 1b. Phone app (camera on a stand, away from the screen)

```bash
cd phone-app
# create local.properties (git-ignored) with:
#   sdk.dir=C:\\Users\\<you>\\AppData\\Local\\Android\\Sdk
#   presage.apiKey=<your key>
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The key is read from `local.properties` (or the `SMARTSPECTRA_API_KEY` environment variable) and
injected through `BuildConfig`. It is never committed.

### 2. Game

```bash
cd game
npm install
npm start          # prints the addresses to use
```

Open <http://localhost:8787> on the laptop.

### 3. Connect the phone

- **USB (most reliable):** `adb reverse tcp:8787 tcp:8787`, keep `http://127.0.0.1:8787` in the phone app.
- **Wi-Fi:** type the `http://<laptop-ip>:8787` address the server printed into the phone app.
  Both devices must be on the same network, and Windows may ask to allow Node through the firewall.

Press **Start** on the phone, then **Enter** in the game.

Each level shows its three steps at the top of the screen, with the current one lit:
**1 steal core › 2 survive alarm › 3 exit**.

### Measuring well

Put the phone on a stand about 1 m away. **Face and upper chest in frame**, even light, no flickering
lamps, sit fairly still. The first pulse value takes about 12 seconds.

## Controls

In a mission you only need `WASD`, the **mouse** and `Shift`, with `F` and `C` now and then:
`WASD` moves relative to your view · click the game once, then move the **mouse** to look (or `←` / `→`) ·
**click** to throw a pebble where you look (`Q` still works; or blink twice at the laptop camera) ·
`Shift` sneak · `Space` vanish, or with **body controls** keep your head still for about a second ·
`F` pulse attack · hold `C` to hold your breath · `1`–`3` choose tarot · `Esc` or `H` pause.
The screen shows a hint only when it matters (a patrol close by: sneak; a lit brazier in reach:
throw; a guard noticing you: vanish), not a list of keys. View (chase or overhead), mute, cinematic
effects (on by default) and skipping the training are in **Settings** and the pause menu.

**Body controls** (Settings → Controls): with the laptop camera, the helper asks the SDK for face
landmarks (`MetricType.FACE_LANDMARKS`) and sends only one number about ten times a second: how fast
your head moves, in face widths per second, worked out on the laptop (`HEAD=0` leaves it out,
`HEAD_LOG=1` prints it with the landmark frame rate). Calibration measures how much you fidget sitting
still and sets your personal "still" line. Keep still for about a second and you vanish (calm enough and
with SHADOW, as with `Space`); you can still walk; turn or nod your head clearly, or run out of SHADOW,
and you reappear. "Automatic" uses body controls only while a live camera sends head movement, so the
web demo and the sample run start on the keyboard. Recordings (Technical validation) keep the head
messages and every vanish, and the report has a Body controls table (messages and landmark frames a
second, delay, your still line, vanishes by head and by `Space`).
Sample run only: hold `P` to act out panic, `B` to act out a double blink, `X` to act out talking,
hold `E` to act out a still head.
Results screen: `C` saves the memory card (PNG), `L` the run report (JSON); both are made in the
browser only when you ask and are not uploaded.

The title screen and the pause menu also open **Settings** (difficulty Easy / Normal / Hard, large
text, high contrast, motion effects, cinematic effects, view, controls (body or keyboard), mute, blink-to-throw, guards hear you talk; kept in the browser),
the illustrated **Manual**, and from the title **Chapters** (each chapter opens after you clear the one
before it; the web demo and sample runs open all three). Normal difficulty is the game as tuned; Easy
and Hard only scale the heartbeat rings, guard hearing and sight, and how fast Shadow charges. Under
the pulse strip, three lights show whether pulse, breathing and blink readings are arriving, with how
far a guard can hear your heartbeat right now.

Direction follows your input immediately, with a short acceleration and a quicker stop on release.
In open space, acceleration and braking cover the same distance across frame rates.
Diagonal input uses the same top speed as a single key. Iona's round body slides along walls using
the MIT-licensed [`collisions`](https://github.com/Sinova/Collisions) library vendored in
`game/public/vendor/collisions`. A small corner assist helps when you catch the edge of an opening.
When Iona pushes into a wall, blocked movement loses speed. Releasing the keys during a wall slide
brakes her along the wall. Click **Pause** to review controls, resume, or return to the title.
Leaving the game window pauses the mission until you resume it.

Iona turns toward her travel direction and keeps that facing when she stops. Both views use eight
directions with separate walk and sneak step lengths. The regular walk uses a six-pose stride with
a distinct preparation pose and a short planted stop. The local minimap shows nearby routes, objective
markers, and spreading heartbeat waves. It marks every guard, faded while out of Iona's sight. Footstep cues warn when
nearby patrols are moving ahead, behind, or on both sides of your position.

## Roman sites

The [character and garden art plan](docs/character-and-garden-art-plan.md) records the playable costume changes, the opening sentry encounter, screenshots and playtest criteria.

- **Peristyle Garden** has marble columns that block sight and a shaded portico opening.
- **Stabian Baths** has a central mosaic crossing and side routes. The pools block movement, but
  guards and cameras can see over the water.
- **Temple Treasury** has a shaded east door beside the sanctuary and a timed exit after the alarm.

## Development without the camera

The game always uses the live SDK signal by default. For working on the game without sitting in
front of the camera there are two clearly labelled development tools:

- `node tools/fake-phone.js` (in `game/`) pretends to be the phone and sends a scripted pulse curve
  through the real HTTP → WebSocket path.
- The sample run (`T` on the title screen, or `M` to switch the signal without starting) uses a
  simulated pulse that follows the danger in the game: hold `P` to panic, `]` / `[` to raise or lower
  its resting rate, `\` to reset. The HUD then
  shows **SAMPLE PULSE** in purple instead of **LIVE · Presage SmartSpectra**.

Tests: `cd game && npm test`.

## Technical validation

Three tools turn real play into numbers for a write-up. They record numbers only, never images.

1. **Record a session.** Start the game server with `npm run record -- --player A` (in `game/`)
   instead of `npm start`, start the laptop camera helper as usual, and play. The server writes
   `game/recordings/session-<time>-A.jsonl`: every reading the camera sent (pulse, SDK confidence,
   breathing, blinks, talking, framing hints, the SDK timestamp and when the helper sent it) and
   what the game did with it (when it applied each reading, every ring and its size, guards hearing
   or seeing you, Shadow, pulse lost and back). `Ctrl+C` closes the file. `game/recordings/` is
   git-ignored, so recordings stay on that computer unless you copy one out.
2. **Analyse.** `npm run analyze` reads every recording in `game/recordings/` (or the files you
   name) and writes `game/recordings/analysis/report.md` with SVG charts. The report's sections are
   Signal latency (SDK frame → server → game → next ring), Signal reliability (readings per minute,
   share with SDK confidence ≥ 0.4, gaps and dropouts, the SDK's framing hints), Heart rate
   response (baseline, rise at the alarm, time back), Detection triggers (ring size against BPM
   above baseline, guards hearing your heart or voice), Player testing (one row per player) and
   Failure handling (pulse lost, recovery, whether the game kept you tense meanwhile).
3. **Replay.** `npm run replay -- recordings/<file>.jsonl` plays a recording's camera readings back
   with their real timing, as if the camera were sending them (`--speed 2`, `--loop`). In the
   browser, **Replay a session** (or `R`) on the title screen plays
   `game/public/recordings/example-session.jsonl` with no server. The game always labels a replay
   as **REPLAY** (and "synthetic example recording" when the file says so), never as a live camera.

The example recording in the repository is **synthetic**: `tools/make-example-recording.mjs` made it
by playing the real game headless against a pretend camera (a made-up pulse, confidence, one 11 s
dropout). It is there so the replay and the report have something to show; replace it with a real
session (copy one recording to `game/public/recordings/example-session.jsonl`).
`docs/validation/example-synthetic/` holds the report made from it.

## Consent and data handling

- The game only measures someone who has chosen to sit in front of the camera and start it. With the
  laptop helper the webcam light is on and the terminal window shows its status; in the optional
  phone app the camera preview is always visible.
- The SDK turns camera frames into numbers. The game only receives those numbers (pulse, SDK
  confidence, breathing rate, blink times, when you are talking, framing hint). The laptop helper sends them to the game on the same
  computer; the phone app processes frames **on the phone** and sends only to the laptop address you
  type in.
- The game server keeps readings in memory for the current session only and writes nothing to disk,
  unless you start it with `--record` (Technical validation above): then this session's numbers,
  never images, go to a file in `game/recordings/` on this computer. Delete the file to delete them.
- The run report is saved only when you press **L** on the results screen, as a file in your own
  downloads folder. Delete that file to delete it.
- The laptop helper (the main setup) turns the SDK's telemetry off. The optional phone app uses the
  SDK's default (see below).
- The SDK sends its own anonymous usage telemetry to Presage (session summaries, no video or vitals values,
  per Presage's documentation). See the SDK's privacy documentation and the Presage terms of service.
- SDK confidence is shown as *SDK confidence*, not as accuracy. Readings are camera-based estimates for a game.
  This is not a medical device and must not be used for health decisions.

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) (proprietary, used under the Presage terms).
- [`ws`](https://github.com/websockets/ws) WebSocket library (MIT).
- [`collisions`](https://github.com/Sinova/Collisions) 2D collision library by Sinova (MIT), vendored with its licence.
- [Phaser 3.90.0 `Angle.RotateTo`](https://github.com/phaserjs/phaser/blob/v3.90.0/src/math/angle/RotateTo.js) (MIT), adapted as an ES module for Iona's turns.
- Code written with AI assistance. The tarot illustrations were generated for this game.

## License

MIT for the code in this repository (see [LICENSE](LICENSE)). The SmartSpectra SDK has its own license.
