<!--
DRAFT for the DEV submission (Presage SmartSpectra SDK Challenge, Round Two).
Deadline: 2026-12-27, 23:59 Pacific. Results 2027-01-14.
Published 2026-12-13: https://dev.to/ycwei01200/heartbeat-stealth-the-guards-dont-hear-your-footsteps-they-hear-your-heart-27p5

Layout follows the official Round Two template (headings in its order) and what the Round One
winners did: a scene or problem first, real numbers in a table, a short honest list of limits,
a dedicated consent section, and a way for judges to try it without hardware.

Before posting:
  1. Fill every [TODO]: video, repo, web demo, and the numbers from one real-camera run
     (finish the game, press L on the results screen, copy from the saved JSON file).
  2. Upload the video to YouTube (unlisted is fine) and embed it with {% embed <url> %},
     or upload the .mp4 directly into the post.
  3. Switch the repo to public and run the "Web demo" workflow once, then paste the links.
  4. Optional: Agent Session (dev.to/agent_sessions/new, then press "Make Public"; check it for keys).
  5. DEV allows 4 tags; devchallenge and presagechallenge come from the template.
-->

---
title: "Heartbeat Stealth: the guards don't hear your footsteps, they hear your heart"
published: true
tags: devchallenge, presagechallenge, gamedev, javascript
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09).*

Stealth games keep telling you to stay calm. None of them can tell whether you are.

## What I Built

Every time your heart beats, a ring spreads across the floor around Iona. If it reaches a guard, he stops, turns toward the sound and walks over to look. The faster your real pulse, the bigger the ring.

Heartbeat Stealth is a short stealth game set in a Roman villa at night. Iona has to steal a glowing core from a garden, a bath house and a temple treasury. The Presage SmartSpectra SDK reads your pulse and breathing from your laptop's webcam, and the game reacts as the numbers come in.

**Play it in your browser, no camera needed:** https://ycwei01200.github.io/heartbeat-stealth/ (press T for the sample pulse)

A short calibration learns *your* resting pulse. After that everything is measured against it:

| Your body | What happens in the game |
| --- | --- |
| Pulse within about 3 bpm of your baseline | You charge **Shadow**, faster in the shade. Hold Space to spend it and vanish. |
| Pulse rising | The ring each heartbeat sends grows, so guards hear you from further away. Their lanterns see further and you're spotted faster. |
| Pulse about 9 bpm above baseline or more | You're too shaky to vanish at all. |
| Slow breathing (12/min or fewer) | Shadow charges 1.6× faster. |

Grabbing the core sets off an alarm, and that's where the game really starts: you have to get your own heart back down while guards sweep the corridors.

Most heart-rate games only punish a fast pulse. Here a calm pulse is also something you earn and spend. The other tools are ordinary stealth, each tied to your heart:

- Sneak (Shift) for smaller rings. Hold your breath (C) to shrink them for three seconds, but then you gasp and they grow, so pick your moment.
- Pebbles (Q): throw one to lure a patrol away, or hit a brazier to put it out and make a pool of shade to hide and recharge in. Standing in firelight gets you seen sooner.
- Heart pulse (F): spend Shadow to stun the guards your next beat reaches.
- Guards who actually see you search the area and shout for help, so getting seen costs you.

The results screen shows a calm score per site and a chart of your pulse over the whole run, with the alarm and every time you were spotted marked on it.

## Demo

{% embed https://youtu.be/CBMwT64c-RU %}

One real-camera run, trimmed to the highlights. I'm top right; the pulse the game is using is top left. From 0:58 in the bath house: I steal the core, the alarm goes off, my pulse climbs to 90 and I breathe it back down.

![The garden at night, a brazier and the core](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/cinematic-garden-brazier.jpg)

![A doused brazier and a guard lured by a pebble](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/brazier-doused.jpg)

![Results screen from a real-camera run: a calm grade per site and my pulse over the whole run](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/results-chart-live.jpg)

**Try it as a judge (3 minutes, no camera):**

1. Open https://ycwei01200.github.io/heartbeat-stealth/ and press **T** for the sample pulse.
2. Walk with WASD and turn with the mouse. The first site teaches the controls as you go.
3. Stand still in the shade and watch Shadow charge. Hold **P** to fake panic: the floor rings grow and the nearest guard turns toward you.
4. Throw a pebble (**Q**) at a brazier: the fire goes out and that spot turns into shade.
5. Grab the core, survive the alarm, reach the exit, and look at your pulse chart.

## Code

{% github Ycwei01200/heartbeat-stealth %}

Setup for the laptop webcam helper and the game is in the README (an optional Android app is in there too). No game engine: an HTML5 canvas raycaster for the view, a small WebGL pass for glow and colour, Web Audio for the heartbeat. 125 tests: `cd game && npm test`.

## How It Responds to Human Signals

I use two signals, pulse rate and breathing rate, from `@smartspectra/node-sdk` 3.5.0 on the laptop webcam. I started on an Android phone (`com.presagetech:smartspectra:3.5.0`) and kept that app as an option; both send the same small messages, so the game doesn't care which one is running.

```
webcam → SmartSpectra SDK → numbers only → local Node server → WebSocket → game in the browser
```

Ring size, how far a lantern sees, how fast you get spotted, whether you can vanish and how fast Shadow charges all come from your pulse and breathing compared with your own baseline.

Readings arrive at an irregular rate and they're noisy. The game takes a median of the last five, smooths it over about 2.5 s, and measures stress as "bpm above *your* calibration median", so a naturally fast heart isn't punished. If you relax more later than you did during calibration, the baseline follows you down, but never up. Breathing readings older than 12 s are ignored.

**What I measured** (one real-camera run, from the run report the game saves when you press L):

| Measure | Value |
| --- | --- |
| Pulse readings | 527 readings, one every 0.7 s on average, longest gap 1.8 s |
| Calibrated baseline | 79.3 bpm |
| Alarm (Stabian Baths) | 82.2 → 84.8 bpm, back near baseline after 10.5 s |
| Breathing | average 14.6/min, slowest 3.4/min |
| Time vanished | 30.4 s |

**What went wrong, and what's still limited:**

- The first time I tried the webcam I got nothing at all, just the SDK's hint repeating. The SDK waits until it can see you down to mid-chest, even when you only ask for pulse. Sitting back about a metre fixed it. Now the game shows that hint on screen ("move closer", "chest not visible"), so you know why the number stopped instead of staring at a frozen value.
- After 8 s without a pulse the game says the signal is lost and turns off the calm-only abilities, so losing the camera can't be used as a shortcut.
- Smoothing costs time. The number on screen trails your real heart by a few seconds, which is fine for "calm down after the alarm" and too slow for anything twitchy, so I didn't build anything twitchy on it.
- The numbers above come from one person (me), so they're a single example, not a study.
- The *sample pulse* mode is a fake pulse that follows the danger in the game (hold P to panic). It feels odd in a pulse game, but without it nobody without a camera could try the game. It's clearly labelled, and the real camera is the default.

## Prize Categories

- **Best Game or Interactive Experience**: the pulse is the core mechanic, not a meter on the side.
- **Best Accessibility or Wellbeing Use**: the only way to win is to notice your own heart and bring it down, after the alarm, under pressure, with a guard close by. No button fills a calm meter; you practise it with your body and the results chart shows how it went. The game makes no health or medical claims.

## Consent and Data Handling

- Only someone who chooses to sit in front of the camera and start the helper is measured. The webcam light is on and the helper's terminal window shows its status while it runs.
- The SDK turns the video into numbers. The game only ever receives those numbers (pulse, SDK confidence, breathing rate, framing hint), sent to the game server on the same computer. Presage's README says no raw video or measured vitals values are sent to them. The SDK does still contact Presage to check the API key: the helper's log shows a usage-verification request.
- The game server keeps readings in memory for the current session and writes nothing to disk. Closing the page or stopping the server deletes them.
- The run report is saved only when you press L on the results screen, as a file on your own computer. Delete the file to delete it.
- The laptop helper turns the SDK's telemetry off (`enableTelemetry: false`). The optional phone app leaves it at the SDK default, which per Presage's documentation sends session summaries and device-readiness reports, tied to the API key's account, without video frames or vitals values.
- No AI service receives any data from the game.
- SDK confidence is shown as SDK confidence, not accuracy. This is a game, not a medical device.

---

Built with AI assistance: I wrote parts of the code myself and Claude helped with the rest; the illustrations were AI-generated for this game. I played every real-camera run myself and recorded the demo; the numbers and the results chart above come from my own run on 13 December. Credits: Presage SmartSpectra SDK, `ws` (MIT), `collisions` by Sinova (MIT), Phaser's `Angle.RotateTo` (MIT). Thanks to Presage and the DEV team for running the challenge.
