// Runs inside the Electron utility process, next to Next's standalone server.js.
// The Gemini API key arrives over parentPort, never argv or env.
process.parentPort.on("message", (event) => {
  const msg = event.data;
  if (msg && msg.type === "api-key") {
    globalThis[Symbol.for("planner.apiKey")] = msg.key;
  }
});

require("./server.js");
