// Player settings and chapter progress, kept in the browser's localStorage.
//
// Difficulty only multiplies a few existing numbers; Normal is exactly the tuned game
// (every multiplier 1), so the level balance and the tests written for it stay as they were.

export const SETTINGS_KEY = "heartbeat-stealth.settings";
export const UNLOCK_KEY = "heartbeat-stealth.unlocked";

/**
 *  ring    – how far your normal heartbeat rings travel
 *  hearing – how far into a ring a guard still hears it
 *  sight   – guard and camera cone length and width
 *  charge  – how fast SHADOW refills while you are calm
 */
export const DIFFICULTIES = {
  easy: { id: "easy", label: "Easy", ring: 0.8, hearing: 0.85, sight: 0.85, charge: 1.35,
    blurb: "Smaller heartbeat rings, shorter guard sight, faster SHADOW." },
  normal: { id: "normal", label: "Normal", ring: 1, hearing: 1, sight: 1, charge: 1,
    blurb: "The game as tuned." },
  hard: { id: "hard", label: "Hard", ring: 1.2, hearing: 1.1, sight: 1.15, charge: 0.75,
    blurb: "Bigger rings, sharper guards, slower SHADOW." },
};

export const MOTION_CHOICES = ["system", "reduce", "full"];
export const VIEW_CHOICES = ["third", "overhead"]; // chase camera behind Iona, or the map from above
// How you vanish: "body" = keep your head still in front of the laptop camera (SPACE still works),
// "keyboard" = hold SPACE. "auto" uses body only while a live camera is sending head movement,
// so the web demo and the sample run start on the keyboard.
export const CONTROL_CHOICES = ["auto", "body", "keyboard"];

export const DEFAULT_SETTINGS = Object.freeze({
  difficulty: "normal",
  largeText: false,
  highContrast: false,
  motion: "system", // follow the system setting, or force reduced / full motion
  blink: true, // double blink at the camera throws a pebble
  talk: true, // talking in front of the camera sends a loud voice ring
  muted: false,
  view: "third",
  controls: "auto",
});

function read(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage, key, value) {
  try {
    storage?.setItem(key, value);
    return true;
  } catch {
    return false; // private mode or blocked storage: the choice lasts for this visit only
  }
}

/** Settings merged over the defaults; unknown or broken values fall back to the default. */
export function normalizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return s;
  if (Object.hasOwn(DIFFICULTIES, raw.difficulty)) s.difficulty = raw.difficulty;
  if (MOTION_CHOICES.includes(raw.motion)) s.motion = raw.motion;
  if (VIEW_CHOICES.includes(raw.view)) s.view = raw.view;
  if (CONTROL_CHOICES.includes(raw.controls)) s.controls = raw.controls;
  for (const key of ["largeText", "highContrast", "blink", "talk", "muted"]) {
    if (typeof raw[key] === "boolean") s[key] = raw[key];
  }
  return s;
}

export function loadSettings(storage) {
  const text = read(storage, SETTINGS_KEY);
  if (!text) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(storage, settings) {
  return write(storage, SETTINGS_KEY, JSON.stringify(normalizeSettings(settings)));
}

export function difficultyOf(settings) {
  return DIFFICULTIES[settings?.difficulty] ?? DIFFICULTIES.normal;
}

/** Whether motion effects (shake, bob, lens kick) should be calmed. */
export function reduceMotion(settings, systemPrefersReduced) {
  if (settings?.motion === "reduce") return true;
  if (settings?.motion === "full") return false;
  return systemPrefersReduced === true;
}

/** How many chapters are open: chapter I always, then one more per chapter cleared. */
export function loadUnlocked(storage, total) {
  const n = Math.floor(Number(read(storage, UNLOCK_KEY)));
  return Math.max(1, Math.min(total, Number.isFinite(n) ? n : 1));
}

/** Clearing chapter `index` (0-based) opens the one after it. Returns the new count. */
export function unlockAfter(storage, index, total) {
  const open = Math.max(loadUnlocked(storage, total), Math.min(total, index + 2));
  write(storage, UNLOCK_KEY, String(open));
  return open;
}

/** Chapter `index` can be picked when it is open, or when every chapter is open (web demo, sample run). */
export function chapterOpen(index, { unlocked, allOpen }) {
  return allOpen || index < unlocked;
}
