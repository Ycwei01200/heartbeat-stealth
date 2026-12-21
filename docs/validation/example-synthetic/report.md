# Technical validation (SYNTHETIC example)

1 recorded session, 1 player(s), 1.5 minutes in all. Synthetic data from a pretend camera: no person was measured.

> **This session is a SYNTHETIC example** (made by tools/make-example-recording.mjs, not a person's pulse). Replace them with real recordings before quoting any number.

## Signal latency

Milliseconds, median / 90th percentile / worst. All clocks are the same laptop's.

| Session | SDK frame → server | Helper send → server | Server → game applies | Game applies → next ring | SDK frame → ring |
|---|---|---|---|---|---|
| example (synthetic) | 435.4 / 584 / 597.2 (n=83) | 2 / 2 / 4 (n=83) | 0 / 1 / 4 (n=83) | 355 / 656.8 / 766 (n=53) | 783 / 1117 / 1351.3 (n=53) |

The next ring waits for the next heartbeat, so that stage is bounded by one beat (about 0.6–0.9 s), by design.

## Signal reliability

| Session | Pulse readings | Per minute | Confidence ≥ 0.4 | Median gap | 95th pct gap | Gaps > 3 s | Dropouts > 8 s |
|---|---|---|---|---|---|---|---|
| example | 83 | 54.3 | 84.3% | 0.95 s | 0.95 s | 1 | 1 |

Framing hints the SDK sent most often:

- Hold still for a moment (11×)
- Chest not in view: sit back about 1 m, or tilt the screen back, so the camera sees you down to mid-chest (2×)

## Heart rate response

| Session | Calibrated baseline | Average in play | Highest | Average above baseline | Highest above baseline |
|---|---|---|---|---|---|
| example | 73.6 bpm | 83.6 bpm | 105 bpm | 10 bpm | 31.4 bpm |

| Alarm (session, time) | BPM at alarm | Peak within 20 s | Rise | Back within 5 bpm of baseline |
|---|---|---|---|---|
| example, 54.9 s | 75.2 | 100.9 | 25.7 bpm | – |

## Detection triggers

| Session | Heartbeat rings | Median ring | Ring size vs BPM above baseline (r) | Heard: heart | Heard: voice | Avg BPM above baseline when heard | Caught | Practice warnings |
|---|---|---|---|---|---|---|---|---|
| example | 84 | 4.3 m | 0.94 | 1 | 0 | 19 bpm | 0 | 10 |

## Player testing

| Player | Sessions | Minutes | Chapters cleared | Heard | Caught | Avg BPM above baseline |
|---|---|---|---|---|---|---|
| example (synthetic) | 1 | 1.5 | 1 | 1 | 0 | 10 bpm |

### Body controls (head still = vanish)

| Session | Head messages / s | Landmark frames / s | SDK frame → server (ms) | Longest gap | Personal still line | Median movement | Vanished by head | by SPACE |
|---|---|---|---|---|---|---|---|---|
| example | 10 | 15 | 152.3 / 175.3 / 182.6 (n=916) | 0.1 s | 0.075 | 0.367 | 1 | 0 |

Movement and the still line are in face widths per second.

## Failure handling

When no pulse reading has arrived for 8 s the game shows PULSE LOST, counts the player as at least half tense (so covering the camera never makes you silent) and disables vanishing until readings return.

| Session | Pulse lost | Lost for | Back after first new reading | Tense while lost | Vanished while lost |
|---|---|---|---|---|---|
| example | 1× | 3.6 s | 0.02 s | 100% | 0 samples |

## Charts

![Signal latency](latency.svg)
![Ring size vs BPM above baseline](rings.svg)
![example over time](timeline-1-example.svg)
