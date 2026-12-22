// npm run speed: plays the same short call several times and times the wait before the
// agent's first word, with thinking on and off. Uses only your Anthropic key.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../src/config.js";
import { _memoryStore } from "../src/store.js";
import { newSession, runTurn } from "../src/agent.js";
import { CALLER_SYSTEM } from "../src/prompts.js";
import { CALLER_TOOLS } from "../src/tools.js";

if (!config.anthropicKey) { console.error("Put ANTHROPIC_API_KEY in .env first."); process.exit(1); }
const client = new Anthropic({ apiKey: config.anthropicKey });
const LINES = [
  "It's Dave from Brightside Interiors",
  "Sarah the site manager asked me to box in the riser on level three, by grid line seven",
  "She told me this morning, about half nine",
  "Two lads for a day, fourteen sheets of plasterboard and about twenty metres of metal stud",
  "No plant, and no delay",
];
const WANT = ["caller_name", "caller_company", "given_by_name", "given_at", "description", "location_level", "location_area", "labour", "materials", "delay"];
const ROUNDS = 3;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2) : NaN; };
const out = { on: { ms: [], saved: [], silentFirst: 0 }, off: { ms: [], saved: [], silentFirst: 0 } };

for (let round = 0; round < ROUNDS; round++) {
  for (const mode of round % 2 ? ["off", "on"] : ["on", "off"]) { // swap the order so neither always goes first
    const store = _memoryStore();
    const rec = await store.create({});
    const session = newSession({ role: "caller", instructionId: rec.id, system: CALLER_SYSTEM, tools: CALLER_TOOLS });
    session.thinking = mode;
    for (const line of LINES) {
      let spoke = false, toolFirst = false;
      const r = await runTurn(session, line, { client, store,
        send: (m) => { if (m.token) spoke = true; }, log: (msg) => { if (msg === "tool" && !spoke) toolFirst = true; } });
      if (r.error) { console.error(`\nStopped: ${r.error.message}`); process.exit(1); }
      if (r.firstTokenMs != null) out[mode].ms.push(r.firstTokenMs);
      if (toolFirst) out[mode].silentFirst++;
      process.stdout.write(".");
      if (session.ending) break;
    }
    const final = await store.get(rec.id);
    out[mode].saved.push(WANT.filter((k) => final[k]).length);
    out[mode].when = final.given_at;
  }
}
console.log(`\n\n${config.model}, effort ${config.effort}, ${ROUNDS} calls each way`);
for (const mode of ["on", "off"]) {
  const o = out[mode];
  console.log(`Thinking ${mode.padEnd(3)}  first word: median ${median(o.ms)} ms, slowest ${Math.max(...o.ms)} ms | saved before speaking: ${o.silentFirst} of ${o.ms.length} | details saved: ${o.saved.join(", ")} of ${WANT.length} | date: ${o.when}`);
}
