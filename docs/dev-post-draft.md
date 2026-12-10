<!--
DRAFT for the DEV submission. Before posting:
  1. Start the post from the official challenge submission template on
     https://dev.to/challenges/presage-2026-12-09 and move these sections into it.
  2. Replace every [TODO] (video link, repo link, screenshots).
  3. Tag: #presagechallenge (plus e.g. #gamedev #android #javascript).
-->

# Heartbeat Stealth: the guards can't hear your footsteps, they hear your heart

## What I Built

**Heartbeat Stealth** is a short top-down stealth game where your real pulse is the main mechanic.
An Android phone on a stand runs the Presage SmartSpectra SDK on its front camera and streams your
heart rate to the game on a laptop.

After a 20-second calibration that learns *your* resting pulse, everything is relative to it:

- Calm (at or below baseline): you go **ghost**, translucent and much harder to spot.
- Pulse rising: guard flashlights reach further, your heartbeat becomes a noise ring the guards walk
  towards, and detection fills faster.
- The heartbeat you hear is played at your actual measured bpm.

Grabbing the data core fires a loud alarm and a 10-second lockdown. The real challenge is bringing
your heart rate back down while you sneak out. The end screen shows a calm score and a chart of your
pulse over the run, with the alarm and every time you were spotted marked on it.

## Demo

[TODO: video link]

[TODO: screenshot of gameplay HUD + end-screen chart]

## How I Used the SmartSpectra SDK

- **Live signal:** pulse rate (`metrics.cardio.pulseRateList`) with the SDK's confidence value, plus
  breathing rate (`metrics.breathing.rateList`), from the Android SDK (`com.presagetech:smartspectra:3.5.0`).
- **Framing feedback:** the SDK's validation hint ("move closer", etc.) is forwarded to the game, so the
  player sees why there's no reading instead of a frozen number.
- **Signal handling for gameplay:** readings arrive at an irregular rate and are noisy, so the game
  uses a 5-reading median, time-aware exponential smoothing, and a per-player baseline (median of the
  calibration readings). Stress is "bpm above your own baseline", so a naturally fast heart isn't punished.
- All SDK code lives in one file: `phone-app/.../signals/PresageProvider.kt`.

Architecture: phone (SDK, on-device) → HTTP POST of numbers only → small Node server → WebSocket →
HTML5 canvas game. No game engine and no downloaded assets: art and sound are generated in code
(the heartbeat is synthesised with the Web Audio API).

## Consent and Data Handling

- Only someone who chooses to sit in front of the phone and press Start is measured; the camera preview
  is always visible on the phone.
- Video is processed on the phone by the SDK. Only numbers (pulse, SDK confidence, breathing rate,
  framing hint) leave the phone, and only to the laptop address the player types in.
- The game server keeps readings in memory for the current session and writes nothing to disk.
- The SDK sends its own anonymous telemetry to Presage (no video or vitals values, per its docs).
- SDK confidence is shown as SDK confidence, not accuracy. This is a game for entertainment and wellness,
  not a medical device, and makes no medical or diagnostic claims.

## Code

[TODO: GitHub repo link] (setup instructions in the README)

## What I learned / next

[TODO: 2–3 honest sentences after testing with the real camera, e.g. how long the pulse took to settle,
how lighting mattered, whether the alarm actually raised your pulse.]

Built with AI assistance (Claude). Credits: Presage SmartSpectra SDK, `ws` (MIT).
