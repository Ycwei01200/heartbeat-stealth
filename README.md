# Heartbeat Stealth

**The guards can't hear your footsteps. They can hear your heart.**

A short top-down stealth game where your **real pulse**, measured from a normal phone camera by the
[Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra), is the core mechanic.
Stay calm and you fade into the dark. Panic and the flashlights reach further, your heartbeat
becomes a noise the guards walk towards, and they spot you faster.

Built for the DEV *Presage SmartSpectra SDK Challenge* (Round Two). Entertainment and wellness only:
**not a medical device, no medical or diagnostic claims.**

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
  No engine, no downloaded art or audio: everything is drawn and synthesised in code.

### What the heart rate does in the game

All of it is relative to **your own baseline**, measured in a 20-second calibration at the start
(median of the readings, so a cough or a glance away barely matters). A naturally fast heart is not punished.

| Your pulse vs. baseline | Effect |
| --- | --- |
| at or below (+0) | **Ghost mode**: you turn teal and translucent, guards take ~2× longer to spot you |
| rising | guard flashlight cones get longer (up to +55 %) |
| rising | your heartbeat "noise ring" grows; guards inside it come to investigate |
| rising | detection fills faster, the screen edges redden, the heartbeat sound gets louder |
| always | the heartbeat you hear is played **at your real measured bpm** |

Picking up the data core triggers a loud alarm and a 10-second lockdown: a deliberate jump-scare
to test whether you can bring your heart rate back down while escaping.
The end screen shows a **calm score** and a chart of your pulse over the run, with the alarm and
every time you were spotted marked on it.

Signal handling ([`game/public/src/signals.js`](game/public/src/signals.js)): readings outside
30–220 bpm are dropped, a 5-reading median removes single outliers, and time-aware exponential
smoothing handles the SDK's irregular update rate. If no reading arrives for 8 s the game says so
and shows the SDK's own framing hint instead of guessing.

## Setup

### Requirements

- Android phone, Android 9 (API 28) or newer, with a front camera
- Laptop with Node.js 18+ and a browser
- Android Studio (or the Android SDK + JDK 17) to build the phone app
- A free Presage API key: register at <https://physiology.presagetech.com/auth/register>

### 1. Phone app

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

### Measuring well

Put the phone on a stand about 1 m away. **Face and upper chest in frame**, even light, no flickering
lamps, sit fairly still. The first pulse value takes about 12 seconds.

## Controls

`WASD` / arrows move · `Shift` sneak (slower, quieter) · `N` mute · `Esc` back to title.

## Development without the camera

The game always uses the live SDK signal by default. For working on the game without sitting in
front of the camera there are two clearly labelled development tools:

- `node tools/fake-phone.js` (in `game/`) pretends to be the phone and sends a scripted pulse curve
  through the real HTTP → WebSocket path.
- Press `M` on the title screen for a keyboard mock (`]` raise, `[` lower, `\` reset). The HUD then
  shows **MOCK SIGNAL (dev only)** in orange instead of **LIVE · Presage SmartSpectra**.

Tests: `cd game && npm test`.

## Consent and data handling

- The game only measures someone who has chosen to sit in front of the phone and press Start.
  The camera preview is always visible on the phone, so it is obvious when measuring is on.
- Camera frames are processed **on the phone** by the SDK. Only numbers (pulse, SDK confidence,
  breathing rate, framing hint) are sent, and only to the laptop address you type in.
- The game server keeps readings in memory for the current session only and writes nothing to disk.
  Close the page or stop the server and they are gone.
- The SDK sends its own anonymous usage telemetry to Presage (session summaries, no video or vitals values,
  per Presage's documentation). See the SDK's privacy documentation and the Presage terms of service.
- SDK confidence is shown as *SDK confidence*, not as accuracy. Readings are camera-based estimates for a game.
  This is not a medical device and must not be used for health decisions.

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) (proprietary, used under the Presage terms).
- [`ws`](https://github.com/websockets/ws) WebSocket library (MIT).
- Code written with AI assistance (Claude). All art and sound are generated in code; no third-party assets.

## License

MIT for the code in this repository (see [LICENSE](LICENSE)). The SmartSpectra SDK has its own license.
