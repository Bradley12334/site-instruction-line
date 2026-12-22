import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import twilio from "twilio";
import { fakeClient } from "./helpers.js";

Object.assign(process.env, {
  PUBLIC_URL: "https://example.ngrok-free.app", TWILIO_AUTH_TOKEN: "test_token_123", VALIDATE_TWILIO_SIGNATURE: "true",
  SUPABASE_URL: "", SUPABASE_SECRET_KEY: "", RESEND_API_KEY: "", MANAGER_CALL_ENABLED: "true",
  DEFAULT_MANAGER_PHONE: "+447700900999", ALLOWED_CALL_NUMBERS: "+447700900999", MY_MOBILE: "+447700900123", REGISTER_KEY: "",
});
const { buildApp } = await import("../src/server.js");
const { _memoryStore } = await import("../src/store.js");

const sign = (path, params = {}) => twilio.getExpectedTwilioSignature("test_token_123", `https://example.ngrok-free.app${path}`, params);
const form = (o) => new URLSearchParams(o).toString();

let app, store, client, managerCalls, emails;
const script = [];
before(async () => {
  store = _memoryStore();
  client = fakeClient(script);
  managerCalls = []; emails = [];
  app = buildApp({ client, store, phone: { callManager: async (r) => { managerCalls.push(r); return { sid: "CAmanager" }; } },
    email: { sendConfirmation: async (r) => { emails.push(r); return { id: "em_1" }; } } });
  await app.ready();
});
after(() => app.close());

test("inbound webhook needs a valid Twilio signature", async () => {
  const bad = await app.inject({ method: "POST", url: "/twiml/inbound", payload: form({ CallSid: "CA1" }), headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(bad.statusCode, 403);
  const ok = await app.inject({ method: "POST", url: "/twiml/inbound", payload: form({ CallSid: "CA1" }),
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign("/twiml/inbound", { CallSid: "CA1" }) } });
  assert.equal(ok.statusCode, 200);
  assert.match(ok.body, /<ConversationRelay url="wss:\/\/example.ngrok-free.app\/ws"/);
  assert.match(ok.body, /language="en-GB"/);
  assert.match(ok.body, /turnDetection="true"/);
  assert.match(ok.body, /hints="first fix,/);
  assert.match(ok.body, /<Parameter name="role" value="caller"\/>/);
  assert.match(ok.body, /<Connect action="https:\/\/example.ngrok-free.app\/connect-action">/);
});

test("WebSocket without a signature is refused", async () => {
  await assert.rejects(app.injectWS("/ws"));
});

test("a whole caller call: setup, details, submit, hang up, then the manager is rung", async () => {
  script.push(
    { text: "Thanks Dave. Who gave you the instruction?", tools: [{ name: "save_details", input: { caller_name: "Dave", caller_company: "Brightside Interiors" } }] },
    { text: "Box in the riser, core B, level three, two operatives for a day, twelve fire boards. All correct? ", tools: [{ name: "save_details", input: { given_by_name: "Sarah Khan", given_at: "Tuesday 22 December, 9am", description: "Box in the riser", location_level: "Level 3", location_area: "Core B", labour: "2 operatives for 1 day", materials: "12 fire boards", delay: "none", manager_name: "Sarah Khan" } }] },
    { text: "Thanks, one moment.", tools: [{ name: "submit_instruction" }] },
    { text: "I'll ring Sarah now. Your reference is S I zero zero zero one. Goodbye.", tools: [{ name: "end_call", input: { reason: "submitted" } }] },
  );
  const ws = await app.injectWS("/ws", { headers: { "x-twilio-signature": sign("/ws") } });
  const got = [];
  ws.on("message", (d) => got.push(JSON.parse(d)));
  const wait = (fn, ms = 3000) => new Promise((res, rej) => { const t0 = Date.now(); const i = setInterval(() => { if (fn()) { clearInterval(i); res(); } else if (Date.now() - t0 > ms) { clearInterval(i); rej(new Error("timeout")); } }, 10); });

  ws.send(JSON.stringify({ type: "setup", callSid: "CA1", from: "+447700900123", to: "+15550001111", direction: "inbound", customParameters: { role: "caller" } }));
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Hi it's Dave from Brightside Interiors", last: true }));
  await wait(() => got.filter((m) => m.last).length === 1);

  // the register API shows the live record with the phone masked
  const reg = JSON.parse((await app.inject("/api/instructions")).body);
  assert.equal(reg[0].caller_name, "Dave");
  assert.equal(reg[0].status, "taking_details");
  assert.ok(!reg[0].caller_phone.includes("7700900"));

  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Sarah Khan told me this morning...", last: true }));
  await wait(() => got.filter((m) => m.last).length === 2);
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Yes that's right", last: true }));
  await wait(() => got.some((m) => m.type === "end"), 15000);
  ws.terminate();
  await wait(() => managerCalls.length === 1);

  const [rec] = await store.list(1);
  assert.equal(rec.status, "calling_manager");
  // the goodbye was generated after the model saw submit_instruction's real reference
  const sawRef = client.calls.at(-1).messages.at(-1).content[0];
  assert.equal(JSON.parse(sawRef.content).reference, rec.ref);
  assert.equal(rec.manager_phone, "+447700900999");
  assert.equal(rec.transcript.filter((t) => t.who === "caller").length, 3);
  const events = (await store.events(rec.id)).map((e) => e.kind);
  for (const k of ["call_started", "details_saved", "submitted", "call_ended", "manager_call_started", "latency"]) assert.ok(events.includes(k), k);

  // confirmation page by id works, by guessable ref does not
  assert.equal((await app.inject(`/i/${rec.id}`)).statusCode, 200);
  assert.match((await app.inject(`/i/${rec.id}`)).body, /Box in the riser/);
  assert.equal((await app.inject(`/i/${rec.ref}`)).statusCode, 404);
});

test("voicemail on the manager call leaves a message and marks No answer", async () => {
  const rec = await store.create({ caller_name: "Dave", status: "calling_manager" });
  const params = { CallSid: "CA2", AnsweredBy: "machine_start" };
  const path = `/twiml/manager?id=${rec.id}`;
  const res = await app.inject({ method: "POST", url: path, payload: form(params), headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign(path, params) } });
  assert.match(res.body, /<Say language="en-GB">/);
  assert.match(res.body, /reference S I zero zero/);
  assert.equal((await store.get(rec.id)).status, "no_answer");
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(emails.some((e) => e.id === rec.id));
});

test("a human answer gets the manager relay with the instruction id", async () => {
  const rec = await store.create({ caller_name: "Dave", manager_name: "Sarah", status: "calling_manager" });
  const params = { CallSid: "CA3", AnsweredBy: "human" };
  const path = `/twiml/manager?id=${rec.id}`;
  const res = await app.inject({ method: "POST", url: path, payload: form(params), headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign(path, params) } });
  assert.match(res.body, /<Parameter name="role" value="manager"\/>/);
  assert.match(res.body, new RegExp(`value="${rec.id}"`));
  assert.match(res.body, /is that Sarah/);
});

test("manager says no answer via status callback", async () => {
  const rec = await store.create({ status: "calling_manager" });
  const params = { CallStatus: "no-answer" };
  const path = `/call-status?id=${rec.id}`;
  await app.inject({ method: "POST", url: path, payload: form(params), headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign(path, params) } });
  assert.equal((await store.get(rec.id)).status, "no_answer");
});

test("register page renders", async () => {
  const res = await app.inject("/register");
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /Variations register/);
});
