<!--
DRAFT for the DEV submission (Presage SmartSpectra SDK Challenge, Round Two).
Deadline: 2026-12-27, 23:59 Pacific. Before posting:
  1. Start from the official submission template on https://dev.to/challenges/presage-2026-12-09
     and move these sections into it.
  2. Fill every [TODO]: video link, repo link, web demo link, the measured numbers.
     The numbers come from one real-camera run: finish the game, press L on the results screen,
     and copy the "sentences" from the saved JSON file.
  3. Tags: #presagechallenge #gamedev #javascript #webdev
  4. Categories: Best Game or Interactive Experience, and Best Accessibility or Wellbeing
     (one prize at most; the second category is explained in "Why wellbeing too").
-->

# Heartbeat Stealth: the guards can't hear your footsteps, they hear your heart

**Play it in your browser (no camera needed, 30 seconds):** [TODO: web demo link]
**Watch the real pulse drive it (2–3 min, one take):** [TODO: video link]
**Code and setup:** [TODO: GitHub repo link]

## What I Built

Every time your heart beats, a ring spreads across the floor around Iona. If it reaches a guard,
he stops, turns toward the sound and walks over to look. The faster your real pulse, the bigger
the ring.

That's the whole idea behind Heartbeat Stealth. It's a short stealth game set in a Roman villa at
night: Iona has to steal a glowing core from a garden, a bath house and a temple treasury. The
Presage SmartSpectra SDK reads your pulse and breathing from your laptop's webcam (an Android phone on a stand
works too), and the game reacts as the numbers come in.

A short calibration learns *your* resting pulse, and from then on everything is relative to it:

| Your body | What happens in the game |
| --- | --- |
| Pulse within about 3 bpm of your baseline | You charge **Shadow**, faster in the shade. Hold Space to spend it and vanish. |
| Pulse rising | The ring each heartbeat sends grows, so guards hear you from further away. Guard lanterns see further and you are spotted faster. |
| Pulse about 9 bpm above baseline or more | You are too shaky to vanish at all. |
| Slow breathing (12/min or fewer) | Shadow charges 1.6× faster. |

The heartbeat you hear, the beat on the HUD and the floor rings all follow your measured pulse.
Grabbing the core sets off an alarm, and then the hard part starts: getting your own heart back
down while guards sweep the corridors.

Most heart-rate games only punish a fast pulse. Here a calm pulse is also something you earn and
spend. The rest is ordinary stealth tools, each tied to your heart:

- Sneak (Shift) for smaller rings. Hold your breath (C) to shrink them for three seconds, but then
  you gasp and they grow, so pick your moment.
- Pebbles (Q): throw one to lure a patrol away, or hit a brazier to put it out and make a pool of
  shade to hide and recharge in. Standing in firelight gets you seen sooner.
- Heart pulse (F): spend Shadow to stun the guards your next beat reaches.
- Guards who actually see you search the area and shout for help, so getting seen has a cost.
- After each site you pick one of three tarot upgrades.

The results screen shows a calm score per site and a chart of your pulse over the run, with the
alarm and every time you were spotted marked on it.

## Demo

[TODO: video link: camera preview and game side by side; steal the core, alarm, pulse up,
breathe it down, results chart]

![The garden at night, a brazier and the core](screenshots/cinematic-garden-brazier.jpg)
![A doused brazier and a guard lured by a pebble](screenshots/brazier-doused.jpg)
[TODO: end-screen chart screenshot from the real-camera run]

## What I measured

From one real-camera run (results screen, L saves these numbers):

- [TODO: "N pulse readings, one every X s on average (longest gap Y s)."]
- [TODO: "Calibration settled at Z bpm after N s."]
- [TODO: "Alarm: A → B bpm (+C), back near baseline after D s."]
- [TODO: "Breathing averaged E/min; slow breathing sped up charging for F s."]
- [TODO: lighting / distance notes: e.g. the SDK only sends readings once it sees you down to mid-chest.]

## How I Used the SmartSpectra SDK

I use two signals: pulse rate and breathing rate. The main setup is the laptop webcam with
`@smartspectra/node-sdk` 3.5.0. I started on an Android phone (`com.presagetech:smartspectra:3.5.0`)
and kept that app as an option. Both send the same small messages to the game, so the game doesn't
care which one is running.

Everything below changes with your pulse. Ring size, how far a guard's lantern sees, how fast you get spotted,
whether you can vanish and how fast Shadow charges all come from your pulse and breathing compared
with your own baseline.

Readings arrive at an irregular rate and they're noisy, so the game takes a median of the last five,
smooths it over time, and measures stress as "bpm above *your* calibration median". A naturally fast
heart isn't punished. If you relax later than you did during calibration, the baseline follows you
down, but never up. Breathing readings older than 12 s are ignored.

The first time I tried the laptop webcam I got nothing at all, just the SDK's hint repeating.
It turns out the SDK waits until it can see you down to mid-chest, even when you only ask for
pulse. Sitting back about a metre fixed it. Since then the game shows the SDK's framing hint
("move closer", "chest not visible") on screen, so a player knows why the number stopped instead
of staring at a frozen value. After 8 s without a pulse the game says the signal is lost and turns
off the calm-only abilities.

There's also a clearly labelled *sample pulse* mode that follows the danger in the game (hold P to
panic). A fake pulse in a pulse game sounds like cheating, but without it a judge with no camera set up
couldn't try the game at all. The real camera stays the default.

Architecture: camera + SDK → numbers only (HTTP POST) → small Node server → WebSocket →
HTML5 canvas game in the browser. No game engine: a canvas raycaster for the third-person view, a
WebGL pass for glow and colour grading, and sound synthesised with the Web Audio API.

## Why wellbeing too

The only way to win is to notice your own heart and bring it down: after the alarm, under pressure,
with a guard close by. There's no button that fills a calm meter. You practise it with your own
body, and the results chart shows you how it went. The game makes no health or medical claims.

## Consent and Data Handling

- Only someone who chooses to sit in front of the camera and start is measured. The laptop helper
  prints its status in a terminal window and the webcam light is on while it runs. (In the optional
  phone app the camera preview is always visible.)
- The SDK turns the video into numbers. The game only ever receives those numbers (pulse, SDK
  confidence, breathing rate, framing hint), sent to the game server on your own computer or local
  network. [TODO: confirm whether the laptop Node SDK processes video locally, as the phone SDK does.]
- The game server keeps readings in memory for the current session and writes nothing to disk.
  Closing the page or stopping the server deletes them.
- The run report is saved only when you press L on the results screen, as a file on your own computer.
  Delete the file to delete it.
- Telemetry: the laptop helper, which is the main setup, turns the SDK's telemetry off
  (`enableTelemetry: false`). The optional phone app leaves it at the SDK default, which per
  Presage's documentation sends anonymous session summaries without video or vitals values.
- No AI service receives any data from the game.
- SDK confidence is shown as SDK confidence, not accuracy. This is a game for entertainment and
  wellbeing, not a medical device.

## Try it as a judge (3 minutes)

1. Open [TODO: web demo link] and press **T** for the sample pulse, or follow the README to use a camera.
2. Walk with WASD and turn with the mouse. The first site teaches the controls as you go.
3. Stand still in the shade and watch Shadow charge. Hold **P** to fake panic: the floor rings grow and
   the nearest guard turns toward you.
4. Hold **Q** and throw a pebble at a brazier: the fire goes out and that spot becomes shade.
5. Grab the core, survive the alarm, reach the exit. The results screen shows your pulse chart.

## Code

[TODO: GitHub repo link]. Setup for the laptop webcam helper, the game and the optional phone app is in the README.
Tests: `cd game && npm test` (122 tests).

## What I learned

[TODO: 2–3 honest sentences after the real-camera run, e.g. how long the pulse took to settle,
how much lighting and distance mattered, whether the alarm really raised your pulse.]

Built with AI assistance (Claude). Credits: Presage SmartSpectra SDK, `ws` (MIT), `collisions` by
Sinova (MIT), Phaser's `Angle.RotateTo` (MIT). The illustrations were generated for this game.
