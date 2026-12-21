// The field manual: a contents list on the left, a large picture and a short explanation on the
// right, one page per mechanic. Opened from the title screen and from the pause menu.
//
// Every picture is a capture of this game. "sample" marks captures taken on the simulated
// sample pulse instead of a live camera, and the caption under the picture says so.

export const MANUAL_PAGES = [
  {
    id: "move",
    title: "Moving and looking",
    image: "assets/manual/move.webp",
    alt: "Iona in the Peristyle Garden from the chase camera, with the Walk training card at the bottom.",
    sample: true,
    keys: [["W A S D", "move, relative to the camera"], ["Mouse / ← →", "turn the camera (click the view first)"], ["Settings", "switch to the overhead map view"]],
    body: [
      "You play Iona, a thief in a Roman villa at night. Each chapter has the same three steps: steal the CORE, survive the alarm, reach the EXIT.",
      "Follow the CORE and EXIT markers on screen. The small map in the top right shows the rooms around you.",
      "The screen shows a hint only when the moment calls for it, like a patrol close by or a brazier in reach. Everything else (view, sound, effects) is in Settings.",
    ],
  },
  {
    id: "rings",
    title: "Your heartbeat is noise",
    image: "assets/manual/rings.webp",
    alt: "The screen tinged red by a racing pulse, a heartbeat ring on the floor, and a guard marked HEARD turning toward Iona.",
    sample: true,
    keys: [["Talking", "with the laptop camera, speaking sends a big orange voice ring"], ["X", "sample run only: acts out talking"]],
    body: [
      "Every real heartbeat sends a ring across the floor. A guard the ring touches hears it and comes to look where you stood.",
      "The rings follow your own pulse: a faster heart sends more rings, and a heart above your calm baseline sends bigger ones. Walls muffle them.",
      "Keep quiet, too: with the laptop camera, talking sends an orange voice ring bigger than a calm heartbeat, even while you are vanished. You can turn this off in Settings.",
    ],
  },
  {
    id: "sneak",
    title: "Sneaking",
    image: "assets/manual/sneak.webp",
    alt: "Iona crouching as she sneaks, a heartbeat ring on the floor behind her and a guard at the arch ahead.",
    sample: true,
    keys: [["SHIFT", "hold while walking to sneak"], ["C", "hold your breath: smaller rings for up to 3 s, then a louder gasp"]],
    body: [
      "Sneaking is slower but your rings shrink. Standing still shrinks them the most.",
      "Holding your breath makes them smaller still, but only for a few seconds, and the gasp afterwards is loud.",
    ],
  },
  {
    id: "vanish",
    title: "SHADOW and vanishing",
    image: "assets/manual/vanish.webp",
    alt: "The view drained to a cold blue-grey while Iona is vanished, with VANISHED in the panel at the bottom right.",
    sample: true,
    keys: [["SPACE", "hold to vanish"], ["Head still", "body controls: keep still for a second to vanish"], ["E", "sample run only: acts out a still head"]],
    body: [
      "While your pulse is calm, the SHADOW bar in the bottom right fills. Dark arches and doused braziers fill it faster, and slow breathing adds a bonus.",
      "Hold SPACE to vanish: guards cannot see you and your heart sends no rings. If your pulse climbs into PANIC your hands shake and you cannot vanish.",
      "With body controls (Settings, laptop camera), keep your head still for about a second instead. You can still walk; turn your head or run out of SHADOW and you reappear.",
    ],
  },
  {
    id: "pulse",
    title: "Heart pulse",
    image: "assets/manual/pulse.webp",
    alt: "A blue heart-pulse ring sweeping across the floor past a guard standing next to Iona, stunning him.",
    sample: true,
    keys: [["F", "spend SHADOW: your next beat stuns guards it touches"]],
    body: [
      "Tap F and your next heartbeat goes out as a strong ring that stuns every guard it reaches in the open. It does not go through walls.",
      "It costs a third of the SHADOW bar, so you may have to choose between stunning a guard and vanishing.",
    ],
  },
  {
    id: "pebbles",
    title: "Pebbles, braziers and blinking",
    image: "assets/manual/pebbles.webp",
    alt: "Two guards marked PEBBLE? turning toward where a thrown pebble landed, with the 2 GUARDS LURED message.",
    sample: true,
    keys: [["Click", "throw where you look (3 per chapter); Q also works"], ["Blink twice", "with the laptop camera, throws straight ahead"], ["B", "sample run only: acts out a double blink"]],
    body: [
      "A pebble clacks where it lands and pulls nearby guards away to look, even off an investigation.",
      "Hit a brazier to douse it: its firelight, where watchers spot you sooner, becomes a pool of shade for a while. A guard walking past relights it.",
      "With the laptop camera, two quick blinks throw a pebble, so your hands stay on the keys. Ordinary blinking does nothing.",
    ],
  },
  {
    id: "alarm",
    title: "The alarm and the way out",
    image: "assets/manual/alarm.webp",
    alt: "The CORE STOLEN banner over a room lit red by the alarm, with SURVIVE THE ALARM lit at the top.",
    sample: true,
    keys: [],
    body: [
      "Taking the CORE always sets off the alarm. That is the plan, not being caught: stay out of sight until the lockdown ends, then go to the EXIT.",
      "During the lockdown guards move faster and see you sooner. In the last chapter the doors seal on a timer, so keep moving.",
      "If you are spotted, you start again from the last checkpoint and the chapter counts it against your calm score.",
    ],
  },
  {
    id: "signals",
    title: "Signals and your baseline",
    image: "assets/manual/signals.webp",
    alt: "The top left of the screen: the heart medallion, BPM, calm baseline, pulse strip and the three signal lights.",
    sample: true,
    keys: [["P", "sample run only: hold to act out panic"]],
    body: [
      "The Presage SmartSpectra SDK reads your pulse, breathing and blinks from the camera. Before each run the game takes 20 s to learn your calm baseline, so a naturally fast heart is not punished.",
      "Three lights under the pulse strip show whether each signal is arriving: green is fresh, amber is late, grey is off. Below them, the game tells you how far away a guard can hear your heartbeat right now.",
      "While calibrating, the camera check lights FACE, CHEST and LIGHT green only when the camera is happy, and names what to fix when it is not.",
      "Replay a session, on the title screen, plays a recorded session's pulse with its real timing. The badge then says REPLAY, never LIVE.",
      "The results screen charts your whole run against your baseline and lists every time a guard heard or saw you, with your pulse at that moment. Save it as a memory card picture with C. The game is for fun and wellness only and is not a medical device.",
    ],
  },
];

/** Builds the contents list and the page view inside the manual dialog. Safe without a DOM. */
export function buildManual(doc, { nav, view }, pages = MANUAL_PAGES, onPick = () => {}) {
  if (!doc?.createElement || !nav || !view) return null;
  const buttons = pages.map((page, index) => {
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "manual-tab";
    button.dataset.page = page.id;
    button.textContent = `${index + 1}. ${page.title}`;
    button.addEventListener("click", () => show(index));
    button.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = (index + step + pages.length) % pages.length;
      show(next);
      buttons[next].focus();
    });
    const item = doc.createElement("li");
    item.append(button);
    nav.append(item);
    return button;
  });
  function show(index) {
    const page = pages[index];
    buttons.forEach((b, i) => b.setAttribute("aria-current", i === index ? "page" : "false"));
    view.replaceChildren();
    const figure = doc.createElement("figure");
    const img = doc.createElement("img");
    img.src = page.image;
    img.alt = page.alt;
    img.width = 960;
    img.height = 633;
    img.loading = "lazy";
    const caption = doc.createElement("figcaption");
    caption.textContent = page.sample ? "Captured in the game on the simulated sample pulse." : "Captured in the game.";
    figure.append(img, caption);
    const heading = doc.createElement("h2");
    heading.id = "manual-page-title";
    heading.textContent = page.title;
    view.append(figure, heading);
    for (const line of page.body) {
      const p = doc.createElement("p");
      p.textContent = line;
      view.append(p);
    }
    if (page.keys.length) {
      const list = doc.createElement("dl");
      for (const [key, what] of page.keys) {
        const dt = doc.createElement("dt");
        const kbd = doc.createElement("kbd");
        kbd.textContent = key;
        dt.append(kbd);
        const dd = doc.createElement("dd");
        dd.textContent = what;
        list.append(dt, dd);
      }
      view.append(list);
    }
    onPick(index);
  }
  return { show, buttons };
}
