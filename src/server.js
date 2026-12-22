import Fastify from "fastify";
import fastifyWs from "@fastify/websocket";
import fastifyFormBody from "@fastify/formbody";
import Anthropic from "@anthropic-ai/sdk";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { store as defaultStore } from "./store.js";
import { newSession, handlePrompt, noteInterruption, speechMs } from "./agent.js";
import { CALLER_SYSTEM, CALLER_GREETING, MANAGER_SYSTEM, managerGreeting, recordForPrompt } from "./prompts.js";
import { CALLER_TOOLS, MANAGER_TOOLS, spellRef } from "./tools.js";
import { relayTwiml, sayTwiml, hangupTwiml, signatureOk, callManager, canCall } from "./twilio.js";
import { sendConfirmation } from "./email.js";
import { registerPage, confirmationPage, publicRecord } from "./pages.js";

const MACHINE = /^(machine|fax)/;

export function buildApp({ client = new Anthropic({ apiKey: config.anthropicKey }), store = defaultStore, phone = { callManager }, email = { sendConfirmation } } = {}) {
  const app = Fastify({ logger: false });
  app.register(fastifyFormBody);
  app.register(fastifyWs);
  const log = (msg, extra = {}) => console.log(`[${new Date().toISOString()}] ${msg}`, Object.keys(extra).length ? JSON.stringify(extra) : "");
  const xml = (reply, body) => reply.type("text/xml").send(body);
  const twilioOnly = (req, reply) => {
    if (!signatureOk(req, req.body || {})) { log("bad twilio signature", { url: req.url }); reply.code(403).send("Forbidden"); return false; }
    return true;
  };
  const keyOk = (req) => !config.registerKey || req.query.key === config.registerKey;

  async function emailOnce(id) {
    const rec = await store.get(id);
    try {
      const r = await email.sendConfirmation(rec);
      if (!r.skipped) await store.update(id, { email_sent_at: new Date().toISOString() });
      await store.event(id, r.skipped ? "email_skipped" : "email_sent", r);
    } catch (e) {
      log("email failed", { message: e.message });
      await store.event(id, "email_failed", { message: e.message });
    }
  }

  // ---- Twilio webhooks ----
  app.all("/twiml/inbound", async (req, reply) => {
    if (!twilioOnly(req, reply)) return;
    xml(reply, relayTwiml({ greeting: CALLER_GREETING, params: { role: "caller" }, action: `${config.publicUrl}/connect-action` }));
  });

  app.all("/twiml/manager", async (req, reply) => {
    if (!twilioOnly(req, reply)) return;
    const rec = await store.get(req.query.id);
    if (!rec) return xml(reply, hangupTwiml());
    const answeredBy = req.body?.AnsweredBy || "";
    if (MACHINE.test(answeredBy)) {
      await store.update(rec.id, { status: "no_answer", manager_outcome: "no_answer", manager_reason: "Voicemail" });
      await store.event(rec.id, "manager_voicemail", { answeredBy });
      emailOnce(rec.id);
      return xml(reply, sayTwiml(`Hello, this is the Site Instruction Line. ${rec.caller_name || "A subcontractor"} has logged a verbal instruction, reference ${spellRef(rec.ref)}. A written confirmation is in your email. Please reply to confirm or dispute it. Thank you.`));
    }
    await store.event(rec.id, "manager_answered", { answeredBy });
    xml(reply, relayTwiml({ greeting: managerGreeting(rec), params: { role: "manager", id: rec.id }, action: `${config.publicUrl}/connect-action` }));
  });

  // Conversation Relay calls this when a session ends. The WebSocket close does the work.
  app.all("/connect-action", async (req, reply) => {
    if (!twilioOnly(req, reply)) return;
    log("session ended", { status: req.body?.SessionStatus, handoff: req.body?.HandoffData, error: req.body?.ErrorMessage });
    xml(reply, hangupTwiml());
  });

  app.all("/call-status", async (req, reply) => {
    if (!twilioOnly(req, reply)) return;
    const status = req.body?.CallStatus;
    const rec = await store.get(req.query.id);
    if (rec && rec.status === "calling_manager" && ["no-answer", "busy", "failed", "canceled"].includes(status)) {
      await store.update(rec.id, { status: "no_answer", manager_outcome: "no_answer", manager_reason: `Call ${status}` });
      await store.event(rec.id, "manager_no_answer", { status });
      emailOnce(rec.id);
    }
    reply.send("ok");
  });

  // ---- Pages ----
  app.get("/", (req, reply) => reply.redirect("/register"));
  app.get("/health", async () => ({ ok: true, store: store.kind, model: config.model }));
  app.get("/register", (req, reply) => keyOk(req) ? reply.type("text/html").send(registerPage()) : reply.code(403).send("Add ?key= to the address"));
  app.get("/api/instructions", async (req, reply) => {
    if (!keyOk(req)) return reply.code(403).send([]);
    reply.header("Cache-Control", "no-store").send((await store.list(30)).map(publicRecord));
  });
  app.get("/i/:id", async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.code(404).send("Not found");
    const rec = await store.get(req.params.id);
    if (!rec) return reply.code(404).send("Not found");
    reply.type("text/html").send(confirmationPage(rec, await store.events(rec.id)));
  });

  // ---- The call itself ----
  app.register(async (scope) => {
    scope.get("/ws", {
      websocket: true,
      preValidation: async (req, reply) => { if (!signatureOk(req, {})) { log("bad ws signature"); reply.code(403).send("Forbidden"); } },
    }, (socket) => {
      let session = null;
      let baseTranscript = [];
      let ready = Promise.resolve();
      const timers = [];
      const send = (m) => { if (socket.readyState === 1) socket.send(JSON.stringify(m)); };
      const end = (reason) => { send({ type: "end", handoffData: JSON.stringify({ reason }) }); };

      const persistTranscript = () => session && store.update(session.instructionId, { transcript: [...baseTranscript, ...session.transcript] }).catch((e) => log("transcript save failed", { message: e.message }));

      async function setup(msg) {
        const p = msg.customParameters || {};
        if (p.role === "manager") {
          const rec = await store.get(p.id);
          if (!rec) return end("unknown instruction");
          baseTranscript = rec.transcript || [];
          session = newSession({ role: "manager", instructionId: rec.id, system: `${MANAGER_SYSTEM}\n\nTHE INSTRUCTION\n${recordForPrompt(rec)}`, tools: MANAGER_TOOLS });
          session.conversation.push({ role: "user", content: [{ type: "text", text: `[The site manager has answered and heard: "${managerGreeting(rec)}"]` }] });
          await store.update(rec.id, { manager_call_sid: msg.callSid });
        } else {
          const callerPhone = msg.direction === "inbound" ? msg.from : msg.to;
          const rec = await store.create({ caller_phone: callerPhone, call_sid: msg.callSid });
          session = newSession({ role: "caller", instructionId: rec.id, system: CALLER_SYSTEM, tools: CALLER_TOOLS });
          await store.event(rec.id, "call_started", { direction: msg.direction });
        }
        session.callSid = msg.callSid;
        log("setup", { role: session.role, id: session.instructionId, callSid: msg.callSid });
        // Vercel Hobby stops functions at 5 minutes: say goodbye before that happens.
        timers.push(setTimeout(() => {
          session.controller?.abort();
          send({ type: "text", token: "Sorry, I have to end the call now. I've kept everything so far and you'll get it by email.", last: true });
          timers.push(setTimeout(() => end("time limit"), 7000));
        }, (config.maxCallSeconds + 10) * 1000));
      }

      async function onPrompt(text) {
        await ready;
        if (!session || session.ending) return;
        const result = await handlePrompt(session, text, { client, send, store, log, onEnd: () => {} });
        persistTranscript();
        if (result.firstTokenMs != null) store.event(session.instructionId, "latency", { firstTokenMs: result.firstTokenMs });
        if (session.ending && !result.aborted) timers.push(setTimeout(() => end(session.ending), speechMs(result.spoken)));
      }

      async function finish() {
        timers.forEach(clearTimeout);
        if (!session || session.finished) return;
        session.finished = true;
        session.controller?.abort();
        await persistTranscript();
        const id = session.instructionId;
        const rec = await store.get(id);
        await store.event(id, "call_ended", { role: session.role, reason: session.ending || "hung up" });
        if (session.role === "caller") {
          if (rec.status === "taking_details") {
            await store.update(id, { status: "incomplete" });
            return emailOnce(id);
          }
          if (rec.status !== "awaiting_confirmation") return;
          const number = rec.manager_phone || config.defaultManagerPhone;
          if (!config.managerCallEnabled || !canCall(number)) return emailOnce(id);
          try {
            await store.update(id, { status: "calling_manager", manager_phone: number });
            const call = await phone.callManager({ ...rec, manager_phone: number });
            await store.event(id, "manager_call_started", { sid: call.sid });
          } catch (e) {
            log("manager call failed", { message: e.message });
            await store.update(id, { status: "awaiting_confirmation" });
            await store.event(id, "manager_call_failed", { message: e.message });
            emailOnce(id);
          }
        } else {
          if (rec.status === "calling_manager") {
            await store.update(id, { status: "no_answer", manager_outcome: "no_answer", manager_reason: "Call ended before a decision" });
          }
          emailOnce(id);
        }
      }

      socket.on("message", (data) => {
        let msg;
        try { msg = JSON.parse(data); } catch { return; }
        switch (msg.type) {
          case "setup": ready = setup(msg).catch((e) => { log("setup failed", { message: e.message }); end("setup failed"); }); break;
          case "prompt": if (msg.last !== false) onPrompt(msg.voicePrompt).catch((e) => log("turn failed", { message: e.message })); break;
          case "interrupt": if (session) noteInterruption(session, msg.utteranceUntilInterrupt); break;
          case "dtmf": break;
          case "error": log("relay error", { description: msg.description }); break;
          default: log("unknown message", { type: msg.type });
        }
      });
      socket.on("close", () => { finish().catch((e) => log("finish failed", { message: e.message })); });
    });
  });

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const missing = ["PUBLIC_URL", "ANTHROPIC_API_KEY"].filter((k) => !process.env[k]);
  if (missing.length) console.warn(`Missing in .env: ${missing.join(", ")}`);
  const app = buildApp();
  app.listen({ port: config.port, host: "0.0.0.0" }).then(() => {
    console.log(`Site Instruction Line on http://localhost:${config.port}`);
    console.log(`Register page: ${config.publicUrl || "http://localhost:" + config.port}/register`);
    console.log(`Twilio webhook: ${config.publicUrl}/twiml/inbound   Records: ${defaultStore.kind}`);
  });
}
