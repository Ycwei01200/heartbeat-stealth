// The game server must survive bad clients: one broken socket should never stop the pulse feed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const SERVER = fileURLToPath(new URL("../server.js", import.meta.url));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startServer(t) {
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, PORT: String(PORT) }, stdio: "pipe" });
  let exited = null;
  child.on("exit", (code) => (exited = code));
  t.after(() => child.kill());
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/api/health`);
      return () => exited;
    } catch {
      await wait(100);
    }
  }
  throw new Error("server did not start");
}

/** Opens a raw WebSocket handshake and then writes the given bytes as if they were frames. */
function sendRawFrame(bytes) {
  return new Promise((resolve) => {
    const socket = net.connect(PORT, "127.0.0.1", () => {
      socket.write("GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n");
      setTimeout(() => socket.write(bytes), 150);
      setTimeout(() => {
        socket.destroy();
        resolve();
      }, 400);
    });
    socket.on("error", () => resolve());
  });
}

test("a malformed or oversized WebSocket frame does not take the server down", async (t) => {
  const exitCode = await startServer(t);
  await sendRawFrame(Buffer.from([0x81, 0x02, 0x68, 0x69])); // unmasked client frame: a protocol error
  const huge = Buffer.alloc(14);
  huge[0] = 0x81;
  huge[1] = 0x80 | 127; // masked, 64-bit length follows
  huge.writeBigUInt64BE(10_000_000n, 2); // announces a 10 MB message, far over the limit
  await sendRawFrame(huge);
  await wait(200);
  assert.equal(exitCode(), null, "the server process is still running");
  const health = await fetch(`http://127.0.0.1:${PORT}/api/health`);
  assert.equal(health.status, 200);

  const traversal = await fetch(`http://127.0.0.1:${PORT}/..%2f..%2fserver.js`);
  assert.ok([400, 403, 404].includes(traversal.status), "files outside public/ are never served");
  const badSignal = await fetch(`http://127.0.0.1:${PORT}/api/signal`, { method: "POST", body: "{not json" });
  assert.equal(badSignal.status, 400);
});

test("a blink from the camera is checked and forwarded to the game over the WebSocket", async (t) => {
  await startServer(t);
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  t.after(() => socket.close());
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const received = [];
  socket.on("message", (data) => received.push(JSON.parse(data)));
  const post = (body) => fetch(`http://127.0.0.1:${PORT}/api/signal`, { method: "POST", body: JSON.stringify(body) });
  assert.equal((await post({ type: "blink", t: 1766300000033000, source: "laptop" })).status, 204);
  assert.equal((await post({ type: "blink", t: "<script>" })).status, 204, "a bad timestamp is replaced, not trusted");
  assert.equal((await post({ type: "wink" })).status, 400, "unknown message types are still refused");
  await wait(200);
  assert.equal(received.length, 2);
  assert.deepEqual({ ...received[0], receivedAt: 0 }, { type: "blink", t: 1766300000033000, source: "laptop", receivedAt: 0 });
  assert.deepEqual({ ...received[1], receivedAt: 0 }, { type: "blink", t: 0, source: "phone", receivedAt: 0 });
});

test("talking from the camera is checked and forwarded to the game like a blink", async (t) => {
  await startServer(t);
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  t.after(() => socket.close());
  await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
  const received = [];
  socket.on("message", (data) => received.push(JSON.parse(data)));
  const post = (body) => fetch(`http://127.0.0.1:${PORT}/api/signal`, { method: "POST", body: JSON.stringify(body) });
  assert.equal((await post({ type: "talk", t: 1766300000500000, source: "laptop" })).status, 204);
  assert.equal((await post({ type: "talk", t: -5 })).status, 204, "a bad timestamp is replaced, not trusted");
  await wait(200);
  assert.equal(received.length, 2);
  assert.deepEqual({ ...received[0], receivedAt: 0 }, { type: "talk", t: 1766300000500000, source: "laptop", receivedAt: 0 });
  assert.deepEqual({ ...received[1], receivedAt: 0 }, { type: "talk", t: 0, source: "phone", receivedAt: 0 });
});
