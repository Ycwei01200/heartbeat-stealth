// Development helper: pretends to be the phone and POSTs pulse readings to the game server.
// It exercises the exact same path as the real phone (HTTP -> server -> WebSocket -> game),
// so the whole pipeline can be tested without the camera. Never used in the demo.
//
//   node tools/fake-phone.js                 # calm 70 bpm, spike after 45 s, then recover
//   node tools/fake-phone.js --bpm 85        # steady around 85
//   SERVER=http://127.0.0.1:8787 node tools/fake-phone.js

const server = process.env.SERVER || "http://127.0.0.1:8787";
const fixedIdx = process.argv.indexOf("--bpm");
const fixed = fixedIdx > 0 ? Number(process.argv[fixedIdx + 1]) : null;
const start = Date.now();

function scripted(t) {
  if (fixed) return fixed;
  if (t < 45) return 70;
  if (t < 55) return 70 + (t - 45) * 2.2; // spike to ~92
  if (t < 90) return 92 - (t - 55) * 0.5; // slow recovery
  return 74;
}

async function send(body) {
  try {
    await fetch(`${server}/api/signal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.log("server not reachable:", e.message);
  }
}

async function tick() {
  const t = (Date.now() - start) / 1000;
  const bpm = scripted(t) + (Math.random() - 0.5) * 4;
  await send({ type: "pulse", bpm, confidence: 0.85 + Math.random() * 0.1, t: Math.round(t * 1e6) });
  if (Math.random() < 0.3) await send({ type: "breathing", rpm: 12 + Math.random() * 3, t: Math.round(t * 1e6) });
  process.stdout.write(`\r t=${t.toFixed(0)}s  bpm=${bpm.toFixed(1)}   `);
  setTimeout(tick, 700 + Math.random() * 600);
}

send({ type: "status", status: "RUNNING", hint: "" });
tick();
