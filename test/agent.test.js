import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeClient } from "./helpers.js";
import { _memoryStore } from "../src/store.js";
import { newSession, runTurn, handlePrompt, noteInterruption } from "../src/agent.js";
import { CALLER_SYSTEM } from "../src/prompts.js";
import { CALLER_TOOLS, spellRef } from "../src/tools.js";

const full = { caller_name: "Dave", caller_company: "Brightside", given_by_name: "Sarah", given_at: "Tuesday 22 December 2026, about 9am",
  description: "Box in riser", location_level: "Level 3", location_area: "Core B", labour: "2 operatives 1 day",
  materials: "12 boards", delay: "none", manager_name: "Sarah" };

// As if the caller has already spoken once and heard everything in `full` read back.
const alreadyReadBack = (t) => t.session.transcript.push({ who: "caller", text: "..." }, { who: "agent", text: "Box in riser, core B, level three, two operatives for a day, twelve boards. All correct?" });

async function setup(script) {
  const store = _memoryStore();
  const rec = await store.create({ caller_phone: "+447700900123" });
  const session = newSession({ role: "caller", instructionId: rec.id, system: CALLER_SYSTEM, tools: CALLER_TOOLS });
  const sent = [];
  const client = fakeClient(script);
  const deps = { client, store, send: (m) => sent.push(m) };
  return { store, rec, session, sent, client, deps };
}

test("streams text, saves details and closes the turn", async () => {
  const t = await setup([
    { text: "Thanks Dave. Who gave you the instruction?", tools: [{ name: "save_details", input: { caller_name: "Dave", caller_company: "Brightside" } }] },
    { text: "" },
  ]);
  const r = await runTurn(t.session, "It's Dave from Brightside", t.deps);
  const rec = await t.store.get(t.rec.id);
  assert.equal(rec.caller_name, "Dave");
  assert.equal(rec.caller_company, "Brightside");
  assert.equal(t.sent.map((m) => m.token).join(""), "Thanks Dave. Who gave you the instruction?");
  assert.deepEqual(t.sent.at(-1), { type: "text", token: "", last: true });
  assert.ok(r.firstTokenMs >= 0);
  // history alternates and the tool result answers the tool call
  const roles = t.session.conversation.map((m) => m.role);
  assert.deepEqual(roles, ["user", "assistant", "user"]);
  assert.equal(t.session.conversation[2].content[0].type, "tool_result");
  await runTurn(t.session, "Sarah", t.deps);
  // second request carried exactly one cache breakpoint in messages
  const second = t.client.calls[1];
  const marks = second.messages.flatMap((m) => m.content).filter((b) => b.cache_control);
  assert.equal(marks.length, 1);
  assert.equal(second.output_config.effort, "low");
  assert.equal(second.model, "claude-haiku-5-5");
  assert.deepEqual(second.thinking, { type: "disabled" });
});

test("submit is refused until the required details are in", async () => {
  const t = await setup([{ text: "Let me check.", tools: [{ name: "submit_instruction" }] }, { text: "" }]);
  await runTurn(t.session, "yes that's right", t.deps);
  const result = JSON.parse(t.session.conversation[2].content[0].content);
  assert.match(result.error, /Still needed/);
  assert.equal((await t.store.get(t.rec.id)).status, "taking_details");
});

test("submit works with everything in, and gives a spoken reference", async () => {
  const t = await setup([{ text: "Great.", tools: [{ name: "submit_instruction" }] }, { text: "" }]);
  await t.store.update(t.rec.id, full);
  alreadyReadBack(t);
  await runTurn(t.session, "yes", t.deps);
  const rec = await t.store.get(t.rec.id);
  assert.equal(rec.status, "awaiting_confirmation");
  assert.equal(rec.readback_confirmed, true);
  const result = JSON.parse(t.session.conversation[2].content[0].content);
  assert.equal(result.spoken_reference, "S I zero zero zero one");
});

test("end_call stops the loop after the goodbye", async () => {
  const t = await setup([{ text: "Bye now.", tools: [{ name: "end_call", input: { reason: "submitted" } }] }, { text: "SHOULD NOT RUN" }]);
  alreadyReadBack(t);
  await runTurn(t.session, "cheers", t.deps);
  assert.equal(t.session.ending, "submitted");
  assert.equal(t.client.calls.length, 1);
});

test("an interruption aborts the reply and tells the model what was heard, without editing history", async () => {
  const t = await setup([
    { text: "So that is two operatives for one day on level three in the core B riser using twelve boards.", delay: 15 },
    { text: "Sorry, go ahead." },
  ]);
  const p = runTurn(t.session, "first", t.deps);
  await new Promise((r) => setTimeout(r, 40));
  const before = JSON.stringify(t.session.conversation);
  noteInterruption(t.session, "So that is two operatives");
  const r = await p;
  assert.equal(r.aborted, true);
  // only appended: the earlier messages are unchanged
  assert.ok(JSON.stringify(t.session.conversation).startsWith(before.slice(0, -1)));
  assert.equal(t.session.conversation.at(-1).role, "assistant");
  await runTurn(t.session, "no, it's three operatives", t.deps);
  const lastUser = t.client.calls[1].messages.at(-1);
  assert.match(lastUser.content[0].text, /interrupted you/);
  assert.match(lastUser.content.at(-1).text, /three operatives/);
});

test("a model error gets a polite spoken reply, not silence", async () => {
  const store = _memoryStore();
  const rec = await store.create({});
  const session = newSession({ role: "caller", instructionId: rec.id, system: "x", tools: CALLER_TOOLS });
  const sent = [];
  const client = { messages: { stream: () => ({ on() { return this; }, finalMessage: async () => { throw new Error("overloaded"); } }) } };
  await runTurn(session, "hello", { client, store, send: (m) => sent.push(m) });
  assert.equal(sent.at(-1).last, true);
  assert.match(sent.at(-1).token, /say it again/);
});

test("references are spelled out for the voice", () => {
  assert.equal(spellRef("SI-0042"), "S I zero zero four two");
});

test("a prompt that arrives while a tool is running waits for it, and the history stays valid", async () => {
  const { historyProblems } = await import("./helpers.js");
  const t = await setup([
    { text: "Got it. Where was that?", tools: [{ name: "save_details", input: { description: "Box in riser" } }] },
    // the second prompt cuts in during the save, so the first turn stops after answering its tool
    { text: "Level three, thanks.", tools: [{ name: "save_details", input: { location_level: "Level 3" } }] },
    { text: "" },
  ]);
  // a slow database save
  const realUpdate = t.store.update.bind(t.store);
  t.store.update = async (...a) => { await new Promise((r) => setTimeout(r, 150)); return realUpdate(...a); };
  const first = handlePrompt(t.session, "Box in the riser", t.deps);
  await new Promise((r) => setTimeout(r, 60)); // the first save is now running
  const second = handlePrompt(t.session, "Level three", t.deps);
  await Promise.all([first, second]);
  assert.deepEqual(historyProblems(t.session.conversation), []);
  const rec = await t.store.get(t.rec.id);
  assert.equal(rec.description, "Box in riser");
  assert.equal(rec.location_level, "Level 3");
  // and a third turn still works
  t.client.calls.length = 0;
  await handlePrompt(t.session, "that's it", t.deps);
  assert.deepEqual(historyProblems(t.session.conversation), []);
});

test("one tool per reply, so the model sees the reference before saying goodbye", async () => {
  const t = await setup([
    { text: "Thanks, one moment.", tools: [{ name: "submit_instruction" }] },
    { text: "Your reference is S I zero zero zero one. Bye.", tools: [{ name: "end_call", input: { reason: "submitted" } }] },
  ]);
  await t.store.update(t.rec.id, full);
  alreadyReadBack(t);
  await handlePrompt(t.session, "yes that's all right", t.deps);
  assert.deepEqual(t.client.calls[0].tool_choice, { type: "auto", disable_parallel_tool_use: true });
  const resultSeen = t.client.calls[1].messages.at(-1).content[0];
  assert.equal(resultSeen.type, "tool_result");
  assert.equal(JSON.parse(resultSeen.content).spoken_reference, "S I zero zero zero one");
  assert.equal(t.session.ending, "submitted");
  assert.match(t.sent.map((m) => m.token).join(""), /one moment\. Your reference/);
});

test("greeting says it's automated and the prompts never give an example reference", async () => {
  const { CALLER_GREETING, MANAGER_SYSTEM } = await import("../src/prompts.js");
  assert.match(CALLER_GREETING, /automated assistant/);
  for (const p of [CALLER_SYSTEM, MANAGER_SYSTEM]) assert.doesNotMatch(p, /S I (zero|one|two)/);
});

test("the manager prompt asks for every detail and for knock on quantity changes", async () => {
  const { MANAGER_SYSTEM, recordForPrompt } = await import("../src/prompts.js");
  assert.match(MANAGER_SYSTEM, /every detail/);
  assert.match(MANAGER_SYSTEM, /drawing/);
  assert.match(MANAGER_SYSTEM, /plant/);
  assert.match(MANAGER_SYSTEM, /changes the labour, materials, plant or delay/);
  const text = recordForPrompt({ ref: "SI-0001", drawing_ref: "A-201", plant: "tower", location_area: "core B, grid line 7", materials: "14 sheets, metal stud" });
  for (const s of ["A-201", "tower", "grid line 7", "metal stud"]) assert.ok(text.includes(s), s);
});

test("once the question is asked and the save works, there is no second model call", async () => {
  const { historyProblems } = await import("./helpers.js");
  const t = await setup([
    { text: "Thanks Dave. Who gave it?", tools: [{ name: "save_details", input: { caller_name: "Dave" } }] },
    { text: "What did Sarah ask for?", tools: [{ name: "save_details", input: { given_by_name: "Sarah" } }] },
    { text: "Got it.", tools: [{ name: "save_details", input: { description: "Box in riser" } }] },
    { text: "Where was that?" },
  ]);
  await handlePrompt(t.session, "It's Dave", t.deps);
  assert.equal(t.client.calls.length, 1);
  await handlePrompt(t.session, "Sarah", t.deps);
  assert.equal(t.client.calls.length, 2);
  // no question asked yet, so the model is asked to carry on rather than leave silence
  await handlePrompt(t.session, "Box in the riser", t.deps);
  assert.equal(t.client.calls.length, 4);
  assert.deepEqual(historyProblems(t.session.conversation), []);
});

test("the call's date goes in the first message only, in UK time, and not in the system prompt", async () => {
  const { todayNote } = await import("../src/prompts.js");
  assert.match(todayNote(new Date("2026-07-01T23:30:00Z")), /Thursday,? 2 July 2026.*00:30/);
  const t = await setup([{ text: "Hi?" }, { text: "And?" }]);
  await runTurn(t.session, "one", t.deps);
  await runTurn(t.session, "two", t.deps);
  const all = JSON.stringify(t.client.calls[1].messages);
  assert.equal(all.match(/This call started on/g).length, 1);
  assert.match(t.client.calls[0].messages[0].content[0].text, /This call started on/);
  assert.ok(!t.client.calls[0].system[0].text.includes("This call started on"));
});

test("numbers match however they are said", async () => {
  const { numbersIn, notHeard } = await import("../src/heard.js");
  for (const [say, n] of [["fourteen sheets", "14"], ["twenty-five metres", "25"], ["RFI one one two", "112"], ["one hundred and twelve", "112"], ["A two oh one", "201"], ["drawing A-201", "201"]]) assert.ok(numbersIn(say).all.has(n), say);
  const rec = { drawing_ref: "RFI 112 (caller thinks)", labour: "2 operatives for 1 day", materials: "30 metres of cable, 8 back boxes", plant: "none", delay: "Painters back 1 day", location_level: "Level two" };
  assert.deepEqual(notHeard(rec, "Level two. Two operatives for a day, thirty metres and eight back boxes. It pushes the painters back a day."), ["drawing_ref"]);
});

test("submit is sent back once if a saved detail was never said aloud", async () => {
  const t = await setup([
    { text: "Box in riser, core B, level three, two operatives, twelve boards. All correct?" },
    { text: "Thanks.", tools: [{ name: "submit_instruction" }] }, { text: "And RFI one one two, is that right?" },
    { text: "Thanks.", tools: [{ name: "submit_instruction" }] }, { text: "Bye." },
  ]);
  await t.store.update(t.rec.id, { ...full, drawing_ref: "RFI 112" });
  await runTurn(t.session, "that's it", t.deps);
  await runTurn(t.session, "yes", t.deps);
  assert.equal((await t.store.get(t.rec.id)).status, "taking_details");
  await runTurn(t.session, "yes", t.deps);
  assert.equal((await t.store.get(t.rec.id)).status, "awaiting_confirmation");
});

test("a manager's change is only recorded after they agree to it, and blanks wipe nothing", async () => {
  const { MANAGER_TOOLS } = await import("../src/tools.js");
  const change = { name: "record_decision", input: { outcome: "confirmed_with_changes", changes: "7 boards", updated_fields: { materials: "7 boards", caller_name: "Dave", site_name: "", plant: " " } } };
  const t = await setup([
    { text: "Twelve boards. Can you confirm that, change it, or reject it?" },
    { text: "So seven boards. Recording that now.", tools: [change] }, { text: "Is that right?" },
    { text: "Thanks.", tools: [change] }, { text: "Bye.", tools: [{ name: "end_call", input: { reason: "done" } }] },
  ]);
  Object.assign(t.session, { role: "manager", tools: MANAGER_TOOLS });
  await t.store.update(t.rec.id, { ...full, site_name: "Kings Wharf", plant: "tower", status: "calling_manager" });
  await runTurn(t.session, "go on", t.deps);
  await runTurn(t.session, "seven boards", t.deps);
  assert.equal((await t.store.get(t.rec.id)).status, "calling_manager");
  await runTurn(t.session, "yes", t.deps);
  const rec = await t.store.get(t.rec.id);
  assert.equal(rec.status, "confirmed_with_changes");
  assert.equal(rec.site_name, "Kings Wharf");
  assert.equal(rec.plant, "tower");
  assert.deepEqual(rec.original_details, { materials: "12 boards" });
  assert.equal(t.session.ending, "done");
});

test("the agent can't hang up on its own question or on a first reply", async () => {
  const end = { name: "end_call", input: { reason: "not a site instruction" } };
  const t = await setup([{ text: "This line is for site instructions.", tools: [end] }, { text: "" }, { text: "Do you have one?", tools: [end] }, { text: "" }, { text: "Bye.", tools: [end] }]);
  await runTurn(t.session, "a pizza please", t.deps);
  assert.equal(t.session.ending, null);
  await runTurn(t.session, "sorry", t.deps);
  assert.equal(t.session.ending, null);
  await runTurn(t.session, "no", t.deps);
  assert.ok(t.session.ending);
});

test("the year is added when the model leaves it off", async () => {
  const { withYear, hasDate } = await import("../src/dates.js");
  const now = new Date("2027-01-05T12:00:00Z");
  assert.equal(withYear("Tuesday 22 December, about 9:30 (said: this morning)", now), "Tuesday 22 December 2026, about 9:30 (said: this morning)");
  assert.equal(withYear("Monday the 4th of January, 2pm", now), "Monday the 4 January 2027, 2pm");
  assert.equal(withYear("Monday 21 December 2026, mid-morning", now), "Monday 21 December 2026, mid-morning");
  assert.equal(hasDate("today about half nine"), false);
  const t = await setup([{ text: "And where?", tools: [{ name: "save_details", input: { given_at: "Tuesday 1 July, 9am" } }] }]);
  await runTurn(t.session, "x", t.deps);
  assert.match((await t.store.get(t.rec.id)).given_at, /1 July 20\d\d, 9am/);
});

test("a silent submit is covered with a short filler", async () => {
  const t = await setup([{ text: "", tools: [{ name: "submit_instruction" }] }, { text: "Your reference is ready." }]);
  await t.store.update(t.rec.id, full);
  alreadyReadBack(t);
  const r = await runTurn(t.session, "yes", t.deps);
  assert.equal(t.sent.map((m) => m.token).join(""), "Thanks, one moment. Your reference is ready.");
  assert.ok(r.firstTokenMs != null);
});
