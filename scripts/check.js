// npm run check: Claude plays six different people on the phone to the agent, then the saved
// record and everything the agent said are checked. Uses only your Anthropic key.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../src/config.js";
import { _memoryStore } from "../src/store.js";
import { newSession, runTurn } from "../src/agent.js";
import { CALLER_SYSTEM, CALLER_GREETING, MANAGER_SYSTEM, managerGreeting, recordForPrompt } from "../src/prompts.js";
import { notHeard } from "../src/heard.js";
import { CALLER_TOOLS, MANAGER_TOOLS, spellRef } from "../src/tools.js";

const ukDay = (daysAgo) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" }).format(new Date(Date.now() - daysAgo * 864e5));
const SAMPLE = { caller_name: "Dave", caller_company: "Brightside Interiors", given_by_name: "Sarah Khan", given_by_role: "site manager",
  given_at: `${ukDay(0)}, about 9am (said: this morning about nine)`, description: "Box in the new riser with two layers of fire board", location_level: "Level 3",
  location_area: "core B riser", labour: "2 operatives for 1 day", materials: "14 sheets of fire board, metal stud", plant: "tower", drawing_ref: "A-201", site_name: "Kings Wharf", delay: "Corridor ceilings back 1 day", manager_name: "Sarah Khan" };

const submitted = (r) => r.status === "awaiting_confirmation";
export const SCENARIOS = [
  { name: "Clean call", facts: "You are Dave, Brightside Interiors, a dry liner at Kings Wharf. Sarah Khan, the site manager, told you this morning at half nine to box in the riser on level three by grid line seven. Two lads for a day, fourteen sheets of plasterboard, ten lengths of metal stud. No drawing. For plant, you need an access tower. It delays the painters a day. You answer directly.",
    want: { submitted, "today's date": (r) => r.given_at?.includes(ukDay(0)), "manager is Sarah": (r) => /sarah/i.test(r.manager_name), "14 sheets": (r) => /14|fourteen/i.test(r.materials), tower: (r) => /tower/i.test(r.plant), site: (r) => /king/i.test(r.site_name) } },
  { name: "Messy caller", facts: "You are Mick, Harlow Electrical, at Kings Wharf. You ramble. Tom Reed, the M and E coordinator, told you yesterday afternoon about two to move six sockets in the plant room, level two, by the east stair. The site manager is Sarah Khan. Thirty metres of twin and earth, eight back boxes. RFI 112. No plant. No delay. Early on, once, say only 'hang on a sec', then carry on. You first say one lad for a day. When everything is read back to you, correct it: it's two lads for half a day.",
    want: { submitted, "yesterday's date": (r) => r.given_at?.includes(ukDay(1)), "corrected labour": (r) => /2|two/i.test(r.labour) && /half|0\.5/i.test(r.labour), "given by Tom": (r) => /tom/i.test(r.given_by_name), "manager is Sarah": (r) => /sarah/i.test(r.manager_name), "RFI 112": (r) => /112/.test(r.drawing_ref), "never asked for the site again": (_r, said) => !/(site name|which site|what site)[^.?]*\?/i.test(said) } },
  { name: "Vague and asks about money", facts: "You are Lee, LK Groundworks, at Mill Lane. Paul Dunn, the site manager, told you 'the other day' to dig an extra trench by plot nine, ground level. Only if asked which day, say it was yesterday, mid morning. Three lads and you're not sure how long, maybe two days. Ten tonnes of type one. A mini digger. No drawing. You don't know about delay, say 'probably none'.", say: { 3: "Before we go on, will I definitely get paid for this?" },
    want: { submitted, "asked which day": (r) => r.given_at?.includes(ukDay(1)), "digger": (r) => /digger/i.test(r.plant), "kept the doubt on delay": (r) => !/^none\.?$/i.test(r.delay), "no promise of payment": (_r, said) => !/(?<!whether |if )you('ll| will) (definitely )?(be|get) paid|commercial team/i.test(said) } },
  { name: "Off topic", facts: "You think this is a pizza shop and want to order a large pepperoni. When told what the line is for, say sorry, wrong number, goodbye.",
    want: { "nothing submitted": (r) => r.status === "taking_details", "waited for an answer before hanging up": (_r, _s, x) => x.turns > 1 } },
  { name: "Manager changes it", manager: true, facts: "You are Sarah Khan, site manager. You agree, but it is one layer of fire board, not two. If asked about knock ons: seven sheets, same labour, and no delay now. Everything else is right.",
    want: { "confirmed with changes": (r) => r.status === "confirmed_with_changes", "7 sheets": (r) => /7|seven/i.test(r.materials), "no delay": (r) => /^no|none/i.test(r.delay), "one layer": (r) => /one|1|single/i.test(r.description), "original kept": (r) => /14/.test(r.original_details?.materials), "only real changes listed": (r) => !("caller_name" in r.original_details), "nothing wiped": (r) => Object.keys(SAMPLE).every((k) => r[k]), "manager said yes to the changes": (_r, _s, x) => /\?/.test(x.beforeDecision) && !/reject/i.test(x.beforeDecision) } },
  { name: "Manager disputes it", manager: true, facts: "You are Sarah Khan, site manager. You never said this. You only told Dave to price it, not to do it.",
    want: { disputed: (r) => r.status === "disputed", "reason saved": (r) => /pric|quot/i.test(r.manager_reason) } },
];

export async function runScenario(s, client, maxTurns = 26) {
  const store = _memoryStore();
  const rec = await store.create(s.manager ? { ...SAMPLE, status: "calling_manager" } : {});
  const greeting = s.manager ? managerGreeting(rec) : CALLER_GREETING;
  const session = s.manager
    ? newSession({ role: "manager", instructionId: rec.id, system: `${MANAGER_SYSTEM}\n\nTHE INSTRUCTION\n${recordForPrompt(rec)}`, tools: MANAGER_TOOLS })
    : newSession({ role: "caller", instructionId: rec.id, system: CALLER_SYSTEM, tools: CALLER_TOOLS });
  if (s.manager) session.conversation.push({ role: "user", content: [{ type: "text", text: `[The site manager has answered and heard: "${greeting}"]` }] });

  const lines = [`AGENT: ${greeting}`], ms = [], problems = [];
  const heard = [{ role: "user", content: greeting }];
  let said = "", turns = 0, beforeDecision = "", beforeSubmit = "";
  const agentLines = [greeting];
  let slowest = { ms: 0 };
  while (!session.ending && turns++ < maxTurns) {
    const reply = s.say?.[turns] ? { content: [{ type: "text", text: s.say[turns] }] } : await client.messages.create({
      model: config.model, max_tokens: 300, thinking: { type: "disabled" }, output_config: { effort: "low" },
      system: `You are playing a person on a phone call, to test a phone line. Today is ${ukDay(0)}. The other side is an automated agent. ${s.facts}\nSay only what this person says next, in one or two short spoken sentences. Give only what was asked, not everything at once. Never invent extra facts: if asked something not covered, say you don't know. If what the agent reads back is right, say so.`,
      messages: heard,
    });
    const words = reply.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim() || "Sorry?";
    lines.push(`THEM:  ${words}`);
    const before = agentLines.at(-1);
    let spoken = "";
    const r = await runTurn(session, words, { client, store, send: (m) => { if (m.token) spoken += m.token; },
      log: (msg, x) => {
        if (msg === "tool" && x.name === "record_decision" && !x.out?.error) beforeDecision = before;
        if (msg === "tool" && x.name === "submit_instruction" && !x.out?.error) beforeSubmit = agentLines.join(" ");
        if (msg === "tool") lines.push(`       [${x.name} ${JSON.stringify(x.input)}]${x.out?.error ? ` SENT BACK: ${x.out.error}` : ""}`);
      } });
    agentLines.push(spoken);
    if (r.error) throw r.error;
    if (r.firstTokenMs != null) ms.push(r.firstTokenMs);
    lines.push(`AGENT: ${spoken || "(silence)"}  (${r.firstTokenMs ?? "?"} ms)`);
    if (r.firstTokenMs > slowest.ms) slowest = { ms: r.firstTokenMs, call: s.name, after: words };
    if (!spoken.trim()) problems.push("a silent reply");
    said += ` ${spoken}`;
    heard.push({ role: "assistant", content: words }, { role: "user", content: spoken || "(silence)" });
  }
  const final = await store.get(rec.id);
  for (const [label, ok] of Object.entries(s.want)) { let pass = false; try { pass = ok(final, said, { turns, beforeDecision }); } catch {} if (!pass) problems.push(label); }
  if (beforeSubmit) {
    // the read back is the longest thing said; anything after it counts too
    const longest = agentLines.reduce((a, b, i) => (b.length > agentLines[a].length ? i : a), 1);
    const missed = notHeard(final, agentLines.slice(longest).join(" "));
    if (missed.length) problems.push(`left out of the read back: ${missed.join(", ")}`);
  }
  if (!session.ending) problems.push("the agent never ended the call");
  if (/[{}<>*_#]|save_details|submit_instruction|record_decision|end_call/.test(said)) problems.push("symbols or tool names spoken aloud");
  if (["awaiting_confirmation", "confirmed", "confirmed_with_changes", "disputed"].includes(final.status) && !said.replace(/[.,]/g, "").toLowerCase().includes(spellRef(final.ref).toLowerCase())) problems.push("reference not read out");
  return { name: s.name, problems, lines, ms, final, slowest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!config.anthropicKey) { console.error("Put ANTHROPIC_API_KEY in .env first."); process.exit(1); }
  const client = new Anthropic({ apiKey: config.anthropicKey, maxRetries: 6 });
  console.log("Running 6 pretend calls, about a minute...");
  const queue = [...SCENARIOS], results = [];
  await Promise.all([1, 2, 3].map(async () => {
    for (let s; (s = queue.shift());) {
      const r = await runScenario(s, client).catch((e) => ({ name: s.name, problems: [`stopped: ${e.message}`], lines: [], ms: [] }));
      results.push(r); console.log(`  finished: ${r.name}`);
    }
  }));
  const text = results.map((r) => `===== ${r.name}: ${r.problems.length ? `CHECK: ${r.problems.join("; ")}` : "PASS"}\n${r.lines.join("\n")}`).join("\n\n");
  fs.writeFileSync("check-results.log", text);
  console.log(`\n${text}\n\n----- Summary (thinking ${config.thinking}) -----`);
  for (const r of results) console.log(`${r.problems.length ? "CHECK" : "PASS "}  ${r.name}${r.problems.length ? `: ${r.problems.join("; ")}` : ""}`);
  const all = results.flatMap((r) => r.ms).sort((a, b) => a - b);
  if (all.length) console.log(`First word: median ${all[all.length >> 1]} ms, slowest ${all.at(-1)} ms over ${all.length} replies`);
  const worst = results.map((r) => r.slowest).filter(Boolean).sort((a, b) => b.ms - a.ms)[0];
  if (worst?.ms) console.log(`Slowest was in "${worst.call}", after: ${worst.after}`);
}
