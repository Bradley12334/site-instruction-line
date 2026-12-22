// Practise a call by typing, with no phone and no Twilio cost (Anthropic only).
// npm run talk            -> you are the subcontractor
// npm run talk manager    -> you are the site manager, for the last instruction
import fs from "node:fs";
import readline from "node:readline/promises";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../src/config.js";
import { store } from "../src/store.js";
import { newSession, runTurn } from "../src/agent.js";
import { CALLER_SYSTEM, CALLER_GREETING, MANAGER_SYSTEM, managerGreeting, recordForPrompt } from "../src/prompts.js";
import { CALLER_TOOLS, MANAGER_TOOLS } from "../src/tools.js";
import { FIELDS } from "../src/fields.js";

if (!config.anthropicKey) { console.error("Put ANTHROPIC_API_KEY in .env first."); process.exit(1); }
const client = new Anthropic({ apiKey: config.anthropicKey });
const asManager = process.argv[2] === "manager";
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

// On a real call the agent just asks again. Here, say what actually went wrong.
function explain(err) {
  console.log("\n");
  if (err.status === 401) {
    if (fs.existsSync(".env")) fs.writeFileSync(".env", fs.readFileSync(".env", "utf8").replace(/^ANTHROPIC_API_KEY=.*$/m, "ANTHROPIC_API_KEY="));
    console.error("Anthropic did not accept that key, so it has been cleared. Run the setup line again and paste the key again.");
  } else if (/credit balance/i.test(err.message)) {
    console.error("Your Anthropic account has no credit. Add some at https://platform.claude.com/settings/billing then run: npm run talk");
  } else console.error(`Claude could not be reached: ${err.message}`);
}

let session, rec;
if (asManager) {
  [rec] = await store.list(1);
  if (!rec || store.kind === "memory") {
    rec = await store.create({ caller_name: "Dave", caller_company: "Brightside Interiors", given_by_name: "Sarah Khan", given_by_role: "site manager",
      given_at: "today about nine", description: "Box in the new riser with two layers of fire board", location_level: "Level 3", location_area: "core B riser",
      labour: "2 operatives for 1 day", materials: "12 sheets of fire board, metal stud", delay: "none", manager_name: "Sarah Khan", status: "calling_manager" });
    console.log(dim("(Using a sample instruction because records are in memory.)"));
  }
  session = newSession({ role: "manager", instructionId: rec.id, system: `${MANAGER_SYSTEM}\n\nTHE INSTRUCTION\n${recordForPrompt(rec)}`, tools: MANAGER_TOOLS });
  session.conversation.push({ role: "user", content: [{ type: "text", text: `[The site manager has answered and heard: "${managerGreeting(rec)}"]` }] });
  console.log(`\nAGENT: ${managerGreeting(rec)}`);
} else {
  rec = await store.create({ caller_phone: "typed test" });
  session = newSession({ role: "caller", instructionId: rec.id, system: CALLER_SYSTEM, tools: CALLER_TOOLS });
  console.log(`\nAGENT: ${CALLER_GREETING}`);
}
console.log(dim("Type what you'd say. Ctrl+C to stop.\n"));

while (!session.ending) {
  const said = await rl.question("YOU: ");
  process.stdout.write("AGENT: ");
  const r = await runTurn(session, said, {
    client, store,
    send: (m) => { if (m.token) process.stdout.write(m.token); },
    log: (msg, extra) => { if (msg === "tool") process.stdout.write(dim(` [${extra.name} ${JSON.stringify(extra.input)}]`)); },
  });
  if (r.error) { explain(r.error); process.exit(1); }
  console.log(dim(r.firstTokenMs != null ? `  (first word after ${r.firstTokenMs} ms)` : ""));
}
const final = await store.get(session.instructionId);
console.log(`\nCall ended (${session.ending}). Saved record ${final.ref}, status ${final.status}:`);
for (const f of FIELDS) if (final[f.key]) console.log(`  ${f.label}: ${final[f.key]}`);
rl.close();
