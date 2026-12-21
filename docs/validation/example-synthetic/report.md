# Technical validation (SYNTHETIC example)

1 recorded session, 1 player(s), 1.5 minutes in all. Synthetic data from a pretend camera: no person was measured.

> **This session is a SYNTHETIC example** (made by tools/make-example-recording.mjs, not a person's pulse). Replace them with real recordings before quoting any number.

## Signal latency

Milliseconds, median / 90th percentile / worst. All clocks are the same laptop's.

| Session | SDK frame → server | Helper send → server | Server → game applies | Game applies → next ring | SDK frame → ring |
|---|---|---|---|---|---|
| example (synthetic) | 411.7 / 578 / 600.1 (n=82) | 2 / 3 / 4 (n=82) | 0 / 1 / 3 (n=82) | 355 / 659 / 801 (n=53) | 801.1 / 1123.8 / 1324 (n=53) |

The next ring waits for the next heartbeat, so that stage is bounded by one beat (about 0.6–0.9 s), by design.

## Signal reliability

| Session | Pulse readings | Per minute | Confidence ≥ 0.4 | Median gap | 95th pct gap | Gaps > 3 s | Dropouts > 8 s |
|---|---|---|---|---|---|---|---|
| example | 82 | 54.5 | 90.2% | 0.95 s | 0.95 s | 1 | 1 |

Framing hints the SDK sent most often:

- Hold still for a moment (12×)
- Chest not in view: sit back about 1 m, or tilt the screen back, so the camera sees you down to mid-chest (2×)

## Heart rate response

| Session | Calibrated baseline | Average in play | Highest | Average above baseline | Highest above baseline |
|---|---|---|---|---|---|
| example | 74.7 bpm | 81.5 bpm | 103 bpm | 7.3 bpm | 28.9 bpm |

| Alarm (session, time) | BPM at alarm | Peak within 20 s | Rise | Back within 5 bpm of baseline |
|---|---|---|---|---|
| example, 54.3 s | 73.7 | 98.9 | 25.2 bpm | – |

## Detection triggers

| Session | Heartbeat rings | Median ring | Ring size vs BPM above baseline (r) | Heard: heart | Heard: voice | Avg BPM above baseline when heard | Caught | Practice warnings |
|---|---|---|---|---|---|---|---|---|
| example | 84 | 2.9 m | 0.98 | 2 | 0 | 26.9 bpm | 0 | 11 |

## Player testing

| Player | Sessions | Minutes | Chapters cleared | Heard | Caught | Avg BPM above baseline |
|---|---|---|---|---|---|---|
| example (synthetic) | 1 | 1.5 | 1 | 2 | 0 | 7.3 bpm |

## Failure handling

When no pulse reading has arrived for 8 s the game shows PULSE LOST, counts the player as at least half tense (so covering the camera never makes you silent) and disables vanishing until readings return.

| Session | Pulse lost | Lost for | Back after first new reading | Tense while lost | Vanished while lost |
|---|---|---|---|---|---|
| example | 1× | 4.5 s | 0.02 s | 100% | 0 samples |

## Charts

![Signal latency](latency.svg)
![Ring size vs BPM above baseline](rings.svg)
![example over time](timeline-1-example.svg)
