// The camera check on the calibration screen: three lights for face, chest and light, read
// from what the camera sensor already sends (its processing status, the SDK's framing hint and
// the confidence of each pulse reading). Pure, so it can be tested without a camera.
//
// A light is only green when the camera is clearly happy: pulse readings are arriving and the
// SDK names no problem of that kind. With no data it stays "unknown", never green.

export const WEAK_CONFIDENCE = 0.4; // a pulse reading below this confidence counts as a weak signal

const PATTERNS = [
  // Checked in this order: a chest hint often mentions the camera or the face as well.
  ["chest", /chest/i],
  ["light", /dark|bright|light|glare|exposure/i],
  ["face", /face|centre|center|closer|further|farther|lean|look towards|look toward|too far|too close|too high|too low|multiple|one player/i],
];

/** Which of face / chest / light a hint is about, or null for anything else (hold still, …). */
export function hintCategory(hint) {
  const text = String(hint ?? "").trim();
  if (!text) return null;
  for (const [category, pattern] of PATTERNS) if (pattern.test(text)) return category;
  return null;
}

/**
 * @param {object} s
 * @param {boolean} s.sample   playing on the simulated sample pulse
 * @param {boolean} s.alive    the camera sent something in the last few seconds
 * @param {string}  s.hint     the SDK's latest framing hint ("" when it is happy)
 * @param {string}  s.status   the SDK's processing status (RUNNING, STARTING, ERROR, …)
 * @param {boolean} s.pulseFresh a pulse reading arrived in the last few seconds
 * @param {number|null} s.confidence confidence of the latest pulse reading, if the SDK gave one
 * @returns {{ face: Light, chest: Light, light: Light, message: string }}
 *   where Light is { state: "ok" | "bad" | "weak" | "unknown" | "sample", word: string }
 */
export function fitCheck({ sample = false, alive = false, hint = "", status = "", pulseFresh = false, confidence = null } = {}) {
  const light = (state, word) => ({ state, word });
  if (sample) {
    const simulated = light("sample", "simulated");
    return { face: simulated, chest: simulated, light: simulated, message: "Sample pulse: no camera, so these lights are simulated." };
  }
  if (!alive) {
    const unknown = light("unknown", "no data");
    return { face: unknown, chest: unknown, light: unknown, message: "Waiting for the camera to send anything." };
  }
  const problem = hintCategory(hint);
  const errored = /error|no camera/i.test(status);
  const result = {};
  for (const name of ["face", "chest", "light"]) {
    if (problem === name) result[name] = light("bad", "fix");
    else if (errored) result[name] = light("unknown", "no data");
    else if (pulseFresh) result[name] = light("ok", "good");
    else result[name] = light("unknown", "waiting");
  }
  // A weak pulse reading with no named problem: most often uneven or dim light on the face.
  const weak = pulseFresh && !problem && Number.isFinite(confidence) && confidence < WEAK_CONFIDENCE;
  if (weak) result.light = light("weak", "weak");
  const message = hint ? String(hint)
    : errored ? `Camera ${String(status).toLowerCase()}.`
    : weak ? "Weak signal: more even light on your face helps."
    : pulseFresh ? "Face, chest and light look good."
    : "Camera connected, waiting for the first pulse reading.";
  return { ...result, message };
}
