/**
 * Face cam connections, in a real browser: the production connection code
 * (src/lib/facecam/mesh.ts) runs for three players on one page, talking
 * through a local channel instead of Supabase, with drawn "cameras". Needs
 * no server, database or network.
 *
 *   node tests/e2e/facecam.e2e.cjs
 *
 * Checks: everyone connects; only cameras that are on are shown; turning a
 * camera on and off; a player leaving properly; and a player vanishing
 * without a word (screen asleep, Wi-Fi gone) only resets the links to that
 * player, never the links between the others.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const { chromium } = require("playwright");

let failed = 0;
const check = (ok, label, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${label}${extra !== "" ? ` (${extra})` : ""}`);
};

const mesh = stripTypeScriptTypes(fs.readFileSync(path.join(__dirname, "../../src/lib/facecam/mesh.ts"), "utf8"), { mode: "transform" });

const page = `<!doctype html><meta charset="utf-8"><body><script type="module">
import { FaceCamMesh } from "./mesh.js";
const camera = (label) => {
  const c = document.createElement("canvas"); c.width = 160; c.height = 120;
  const g = c.getContext("2d"); let t = 0;
  setInterval(() => { t++; g.fillStyle = "#" + ((t * 4999) % 0xffffff).toString(16).padStart(6, "0"); g.fillRect(0, 0, 160, 120); g.fillStyle = "#fff"; g.fillText(label, 10, 60); }, 66);
  return c.captureStream(15).getVideoTracks()[0];
};
const signaller = () => {
  const ch = new BroadcastChannel("facecam-test");
  return {
    send: (m) => ch.postMessage(m),
    subscribe: (h) => { const f = (e) => h(e.data); ch.addEventListener("message", f); return () => ch.removeEventListener("message", f); },
  };
};
window.players = {};
window.join = (id) => { const m = new FaceCamMesh(id, signaller(), [], () => {}); window.players[id] = m; m.start(); return true; };
window.cam = (id, on) => window.players[id].setTrack(on ? camera(id) : null);
window.faces = (id) => [...window.players[id].faces().keys()].sort();
window.states = (id) => window.players[id].states();
window.link = (a, b) => window.players[a].peers.get(b)?.pc ?? null;
// Gone without a word: close everything, send nothing.
window.vanish = (id) => { const m = window.players[id]; m.stopped = true; m.unsubscribe(); for (const p of m.peers.values()) p.pc.close(); delete window.players[id]; return true; };
window.ready = true;
</script>`;

const server = http.createServer((req, res) => {
  if (req.url === "/mesh.js") res.writeHead(200, { "Content-Type": "text/javascript" }).end(mesh);
  else res.writeHead(200, { "Content-Type": "text/html" }).end(page);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const p = await browser.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  await p.waitForFunction(() => window.ready);

  const states = (id) => p.evaluate((x) => window.states(x), id);
  const faces = (id) => p.evaluate((x) => window.faces(x), id);
  const until = async (fn, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await fn()) return true;
      await p.waitForTimeout(250);
    }
    return false;
  };
  const allConnected = (id, n) => async () => {
    const s = Object.values(await states(id));
    return s.length === n && s.every((x) => x === "connected");
  };

  // Three players; A and B with cameras on, C with it off.
  for (const id of ["A", "B", "C"]) await p.evaluate((x) => window.join(x), id);
  await p.evaluate(() => Promise.all([window.cam("A", true), window.cam("B", true)]));
  for (const id of ["A", "B", "C"]) check(await until(allConnected(id, 2)), `${id} connects to both others`, JSON.stringify(await states(id)));
  check(await until(async () => JSON.stringify(await faces("C")) === '["A","B"]'), "C sees A and B, whose cameras are on");
  check(JSON.stringify(await faces("A")) === '["B"]', "A sees B but not C, whose camera is off", JSON.stringify(await faces("A")));
  const frames = await p.evaluate(async () => {
    const v = document.createElement("video");
    v.muted = true; v.srcObject = window.players.A.faces().get("B"); await v.play();
    await new Promise((r) => setTimeout(r, 800));
    return `${v.videoWidth}x${v.videoHeight}`;
  });
  check(frames !== "0x0", "B's video really arrives at A", frames);

  // Cameras on and off, without reconnecting.
  const abLink = await p.evaluateHandle(() => window.link("A", "B"));
  await p.evaluate(() => window.cam("C", true));
  check(await until(async () => (await faces("A")).includes("C")), "C turns the camera on: A sees C");
  await p.evaluate(() => window.cam("B", false));
  check(await until(async () => !(await faces("A")).includes("B")), "B turns the camera off: A stops showing B");
  await p.evaluate(() => window.cam("B", true));
  check(await until(async () => (await faces("A")).includes("B")), "B turns it back on: A shows B again");
  check(await p.evaluate((l) => l === window.link("A", "B"), abLink), "turning cameras on and off kept the same A–B connection");

  // C vanishes. A and B lose C after the browser gives up (up to ~30 s),
  // but their own connection to each other must not be rebuilt.
  await p.evaluate(() => window.vanish("C"));
  const lostC = await until(async () => {
    const [a, b] = [await states("A"), await states("B")];
    return !("C" in a) && !("C" in b);
  }, 60000);
  check(lostC, "A and B notice C has gone", JSON.stringify([await states("A"), await states("B")]));
  await p.waitForTimeout(2000);
  check(await p.evaluate((l) => l === window.link("A", "B"), abLink), "C vanishing did not reset the A–B connection");
  check(JSON.stringify(await states("A")) === '{"B":"connected"}', "A is still connected to B", JSON.stringify(await states("A")));
  check(JSON.stringify(await faces("A")) === '["B"]', "A still sees B's face", JSON.stringify(await faces("A")));

  // C comes back, then B leaves properly.
  await p.evaluate(() => window.join("C"));
  check(await until(allConnected("A", 2)), "C rejoins and connects again", JSON.stringify(await states("A")));
  await p.evaluate(() => window.players.B.stop());
  check(await until(async () => !("B" in (await states("A")))), "B leaves properly: A drops B at once");

  check(errors.length === 0, "no page errors", errors.join(" | "));
  await browser.close();
  server.close();
  console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
  process.exit(failed ? 1 : 0);
})();
