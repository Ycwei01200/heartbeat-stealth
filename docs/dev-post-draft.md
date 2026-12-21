<!--
DRAFT for the DEV submission (Presage SmartSpectra SDK Challenge, Round Two).
Deadline: 2026-12-27, 23:59 Pacific. Results 2027-01-14.
Published 2026-12-13: https://dev.to/ycwei01200/heartbeat-stealth-the-guards-dont-hear-your-footsteps-they-hear-your-heart-27p5

Layout follows the official Round Two template (headings in its order) and what the Round One
winners did: a scene or problem first, real numbers in a table, a short honest list of limits,
a dedicated consent section, and a way for judges to try it without hardware.

Update of 2026-12-21: blink to throw, talking, still head to vanish, settings and accessibility,
chapters and practice, memory card, session recording and replay, fewer keys. Cover: docs/dev/cover.jpg.
To update the live post: DEV → Edit → replace everything with the text below the comment
(front matter included), save. The cover comes from cover_image.
-->

---
title: "Heartbeat Stealth: the guards don't hear your footsteps, they hear your heart"
published: true
tags: devchallenge, presagechallenge, gamedev, javascript
cover_image: https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/dev/cover.jpg
---

*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09).*

Stealth games keep telling you to stay calm. None of them can tell whether you are.

## What I Built

Every time your heart beats, a ring spreads across the floor around Iona. If it reaches a guard, he stops, turns toward the sound and walks over to look. The faster your real pulse, the bigger the ring.

Heartbeat Stealth is a short stealth game set in a Roman villa at night. Iona has to steal a glowing core from a garden, a bath house and a temple treasury. The Presage SmartSpectra SDK reads your pulse, breathing, blinks, talking and head movement from your laptop's webcam, and the game reacts as the numbers come in.

**Play it in your browser, no camera needed:** https://ycwei01200.github.io/heartbeat-stealth/ (press T for the sample pulse)

A short calibration learns *your* resting pulse. After that everything is measured against it:

| Your body | What happens in the game |
| --- | --- |
| Pulse within about 3 bpm of your baseline | You charge **Shadow**, faster in the shade. Hold Space to spend it and vanish. |
| Pulse rising | The ring each heartbeat sends grows, so guards hear you from further away. Their lanterns see further and you're spotted faster. |
| Pulse about 9 bpm above baseline or more | You're too shaky to vanish at all. |
| Slow breathing (12/min or fewer) | Shadow charges 1.6× faster. |
| A deliberate double blink | Iona throws a pebble where she faces. One ordinary blink does nothing. |
| Talking | Your voice goes out as a big orange ring, and any patrol it reaches comes to look. |
| Keeping your head still for a second (body controls) | Iona vanishes, as with Space. Turn or nod clearly and she reappears. |

Grabbing the core sets off an alarm, and that's where the game really starts: you have to get your own heart back down while guards sweep the corridors.

Most heart-rate games only punish a fast pulse. Here a calm pulse is also something you earn and spend. The other tools are ordinary stealth, each tied to your heart:

- Sneak (Shift) for smaller rings. Hold your breath (C) to shrink them for three seconds, but then you gasp and they grow, so pick your moment.
- Pebbles (click, or blink twice at the camera): throw one to lure a patrol away, or hit a brazier to put it out and make a pool of shade to hide and recharge in. Standing in firelight gets you seen sooner.
- Heart pulse (F): spend Shadow to stun the guards your next beat reaches.
- Guards who actually see you search the area and shout for help, so getting seen costs you.

A mission only needs WASD, the mouse and Shift. Instead of a row of keys, the screen shows one hint when the moment calls for it ("Hold SHIFT to sneak past" when a patrol is close, "Click to throw a pebble at the brazier" when one is in reach). With the laptop camera you can play the whole thing without touching the throw or vanish keys.

The results screen shows a calm score per site, a chart of your pulse over the whole run with the alarm and every time you were spotted marked on it, and a guard report: each time a guard heard or saw you, your pulse at that moment against your baseline, and how big the ring was. Press C to save it all as a memory card picture.

## Demo

{% embed https://youtu.be/z_5orWKPRq0 %}

One real-camera run, trimmed to the highlights. I'm top right; the pulse the game is using is top left. From 0:58 in the bath house: I steal the core, the alarm goes off, my pulse climbs to 90 and I breathe it back down. From 2:43, the face controls added since that run, from the same webcam: a double blink throws a pebble that lures two guards, talking makes a guard come to look, and keeping my head still vanishes Iona.

![The garden at night, a brazier and the core](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/cinematic-garden-brazier.jpg)

![A doused brazier and a guard lured by a pebble](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/brazier-doused.jpg)

![Results screen from a real-camera run: a calm grade per site and my pulse over the whole run](https://raw.githubusercontent.com/Ycwei01200/heartbeat-stealth/main/docs/screenshots/results-chart-live.jpg)

**Try it as a judge (3 minutes, no camera):**

1. Open https://ycwei01200.github.io/heartbeat-stealth/ and press **T** for the sample pulse.
2. Walk with WASD. Click the view once and the mouse turns the camera. The first site teaches the controls as you go.
3. Stand still in the shade and watch Shadow charge. Hold **P** to fake panic: the floor rings grow and the nearest guard turns toward you.
4. Click to throw a pebble at a brazier: the fire goes out and that spot turns into shade. **B** acts out a double blink (another throw), **X** acts out talking (a voice ring).
5. Grab the core, survive the alarm, reach the exit, and look at your pulse chart and guard report.

Short on time? **Chapters** on the title screen jumps to any site (tick **Practice mode** and being spotted only warns you). **Replay a session** (or **R**) plays a recorded session through the game with no camera; the one shipped with the demo is a synthetic example and is labelled as one. In Settings → Controls → Body, holding **E** in a sample run acts out a still head.

## Code

{% github Ycwei01200/heartbeat-stealth %}

Setup for the laptop webcam helper and the game is in the README (an optional Android app is in there too). No game engine: an HTML5 canvas raycaster for the view, a small WebGL pass for glow and colour, Web Audio for the heartbeat. 174 tests: `cd game && npm test`.

## How It Responds to Human Signals

I use five signals from `@smartspectra/node-sdk` 3.5.0 on the laptop webcam: pulse rate and breathing rate (the cardio and breathing metrics), and blinking, talking and face landmarks (`MetricType.BLINKING`, `TALKING`, `FACE_LANDMARKS`). I started on an Android phone (`com.presagetech:smartspectra:3.5.0`) and kept that app as an option for pulse and breathing; both send the same small messages, so the game doesn't care which one is running.

```
webcam → SmartSpectra SDK → numbers only → local Node server → WebSocket → game in the browser
```

Ring size, how far a lantern sees, how fast you get spotted, whether you can vanish and how fast Shadow charges all come from your pulse and breathing compared with your own baseline.

The face signals are turned into actions on the laptop before anything is sent:

- **Blinks.** The SDK reports blinking as detected / not detected states. The helper sends one message when a blink starts, with the SDK's timestamp. The game only throws on two blinks 0.12–0.7 s apart, ignores blinks for 1.5 s after a throw, and drops blinks that arrive more than 1.5 s later than usual (a backlog after the camera stalls), so a stall can't throw a pebble you no longer want.
- **Talking.** One message when you start talking and about one a second while you go on; the game sends a voice ring at most every 1.5 s.
- **Head movement.** The helper reduces each frame's landmarks to the centre, size and turn of the face and sends one number, how fast the head moves in face widths per second, at most ten times a second. The landmark points never leave the helper. During calibration the game measures how much *you* fidget sitting still and sets your personal "still" line from that.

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
- Blinks, talking and the still-head vanish are the newest part, and I've recorded one real-camera session with them so far (87 s; its blink throw is in the video):

  | Signal | Messages | Delay from the SDK's timestamp to the game server |
  | --- | --- | --- |
  | Head movement | 5.9 a second (landmarks at 30 fps) | median 9 ms |
  | Blinks | 20 | median 37 ms, at most 85 ms |
  | Talking | 7 | median 34 ms |
  | Pulse | 0.6 a second | median 1.3 s (the SDK's own processing) |

  Calibration set my personal "still" line at 0.18 face widths per second, and all 8 vanishes in that session came from holding my head still, none from Space. Talking was picked up when I spoke. Blinking is the weak one: the SDK reported 20 blinks in 87 s, and most of my quick double blinks came through as a single blink. Only three came through as two (0.14, 0.24 and 0.40 s apart), and the one during play threw the pebble in the video. `?blinkgap=900` allows a slower pair, and `?blink=off`, `?talk=off` and Settings → Controls turn each control off.
- To measure this properly I added session recording: `npm run record` writes the camera's numbers and what the game did with them (rings, guards hearing you, vanishes) to a local file, and `npm run analyze` turns recordings into a report with reading rates, delays and gaps. The example report in the repo is from a synthetic recording and says so.
- The *sample pulse* mode is a fake pulse that follows the danger in the game (hold P to panic). It feels odd in a pulse game, but without it nobody without a camera could try the game. It's clearly labelled, and the real camera is the default.

## Prize Categories

- **Best Game or Interactive Experience**: the pulse is the core mechanic, not a meter on the side.
- **Best Accessibility or Wellbeing Use**: the only way to win is to notice your own heart and bring it down, after the alarm, under pressure, with a guard close by. No button fills a calm meter; you practise it with your body and the results chart shows how it went. It also needs fewer hands than most games: throwing (blink twice) and vanishing (keep your head still) work without keys, and Settings has Easy / Normal / Hard, large text, high contrast, reduced motion and a practice mode where being spotted only warns you. The game makes no health or medical claims.

## Consent and Data Handling

- Only someone who chooses to sit in front of the camera and start the helper is measured. The webcam light is on and the helper's terminal window shows its status while it runs.
- The SDK turns the video into numbers. The game only ever receives those numbers (pulse, SDK confidence, breathing rate, a blink or talking event, one head-movement number, framing hint), sent to the game server on the same computer. Face landmarks stay in the helper; only the movement number leaves it. Presage's README says no raw video or measured vitals values are sent to them. The SDK does still contact Presage to check the API key: the helper's log shows a usage-verification request.
- The game server keeps readings in memory for the current session and writes nothing to disk. Closing the page or stopping the server deletes them. Only if you start it with `npm run record` does it write that session's numbers (never images) to `game/recordings/` on your computer, a folder git ignores. Delete the file to delete it.
- The run report (L) and the memory card picture (C) are saved only when you press those keys on the results screen, as files on your own computer. Settings are kept in your browser's local storage.
- The laptop helper turns the SDK's telemetry off (`enableTelemetry: false`). The optional phone app leaves it at the SDK default, which per Presage's documentation sends session summaries and device-readiness reports, tied to the API key's account, without video frames or vitals values.
- No AI service receives any data from the game.
- SDK confidence is shown as SDK confidence, not accuracy. This is a game, not a medical device.

---

Built with AI assistance: I wrote parts of the code myself and Claude helped with the rest; the illustrations were AI-generated for this game. I played every real-camera run myself and recorded the demo; the pulse numbers and the results chart above come from my own run on 13 December, and the face-control numbers from my session on 21 December. Credits: Presage SmartSpectra SDK, `ws` (MIT), `collisions` by Sinova (MIT), Phaser's `Angle.RotateTo` (MIT). Thanks to Presage and the DEV team for running the challenge.
