// The talking part: streams Claude's reply to Conversation Relay token by token,
// runs tools, and handles interruptions. History is append only (never edited),
// which keeps prompt caching and Claude's thinking blocks valid.
import { config } from "./config.js";
import { handlers } from "./tools.js";
import { todayNote } from "./prompts.js";

const MAX_STEPS = 5; // model calls per caller turn (text, tool, text...)

export function newSession({ role, instructionId, system, tools, startedAt = Date.now() }) {
  return {
    role, instructionId, system, tools, startedAt,
    conversation: [], transcript: [],
    controller: null, pendingNotes: [todayNote(new Date(startedAt))], ending: null, timeWarned: false,
    queue: Promise.resolve(),
  };
}

function withCacheBreakpoint(messages) {
  if (!messages.length) return messages;
  const copy = messages.slice();
  const last = copy[copy.length - 1];
  const blocks = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content.slice();
  blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: { type: "ephemeral" } };
  copy[copy.length - 1] = { ...last, content: blocks };
  return copy;
}

function pushUserBlocks(conversation, blocks) {
  const last = conversation[conversation.length - 1];
  if (last && last.role === "user") {
    const prev = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
    conversation[conversation.length - 1] = { role: "user", content: [...prev, ...blocks] };
  } else {
    conversation.push({ role: "user", content: blocks });
  }
}

export function noteInterruption(session, heard) {
  session.controller?.abort();
  if (heard) session.pendingNotes.push(`[The caller interrupted you. They only heard up to: "${heard}"]`);
}

// Use this for every caller turn. A new prompt cuts off the reply still being
// spoken, but waits for any tool that is already running to finish and answer,
// because a tool_use must be followed straight away by its tool_result.
export function handlePrompt(session, text, deps) {
  session.controller?.abort();
  const run = session.queue.then(() => runTurn(session, text, deps));
  session.queue = run.catch(() => {});
  return run;
}

// Runs one caller turn. Call through handlePrompt, never two at once.
// deps: { client, send, store, onEnd, log }
export async function runTurn(session, text, deps) {
  const { client, send, store, onEnd, log = () => {} } = deps;
  const controller = new AbortController();
  session.controller = controller;

  const elapsed = (Date.now() - session.startedAt) / 1000;
  if (!session.timeWarned && elapsed > config.maxCallSeconds - 60) {
    session.timeWarned = true;
    session.pendingNotes.push("[Time is nearly up on this call. Go straight to the read back of what you have, submit it, and end politely.]");
  }

  const blocks = [];
  for (const n of session.pendingNotes.splice(0)) blocks.push({ type: "text", text: n });
  blocks.push({ type: "text", text: text || "(silence)" });
  pushUserBlocks(session.conversation, blocks);
  session.transcript.push({ who: session.role === "manager" ? "manager" : "caller", text, at: new Date().toISOString() });

  const turnStart = Date.now();
  let firstTokenMs = null;
  let spokenThisTurn = "";
  session.spokenNow = "";

  for (let step = 0; step < MAX_STEPS; step++) {
    let spokenThisStep = "";
    const stream = client.messages.stream(
      {
        model: config.model,
        max_tokens: 2048,
        system: [{ type: "text", text: session.system, cache_control: { type: "ephemeral" } }],
        tools: session.tools,
        // One tool per reply, so submit_instruction's real reference comes back
        // before the model says goodbye and calls end_call.
        tool_choice: { type: "auto", disable_parallel_tool_use: true },
        messages: withCacheBreakpoint(session.conversation),
        output_config: { effort: config.effort },
        ...((session.thinking ?? config.thinking) === "off" ? { thinking: { type: "disabled" } } : {}),
      },
      { signal: controller.signal },
    );
    stream.on("text", (t) => {
      if (controller.signal.aborted) return;
      if (firstTokenMs === null) firstTokenMs = Date.now() - turnStart;
      // Keep "one moment." and the sentence after a tool from running together.
      if (!spokenThisStep && /\S$/.test(spokenThisTurn) && /^\S/.test(t)) t = ` ${t}`;
      spokenThisStep += t;
      send({ type: "text", token: t, last: false });
    });

    let msg;
    try {
      msg = await stream.finalMessage();
    } catch (err) {
      if (controller.signal.aborted) {
        // Keep what was actually said so the model knows; append only.
        if (spokenThisStep.trim()) session.conversation.push({ role: "assistant", content: [{ type: "text", text: spokenThisStep }] });
        log("turn aborted", { step });
        return { aborted: true };
      }
      log("model error", { message: err.message });
      send({ type: "text", token: "Sorry, I didn't catch that. Could you say it again?", last: true });
      return { error: err };
    }

    spokenThisTurn += spokenThisStep;
    session.spokenNow = spokenThisTurn;
    if (msg.content.length) session.conversation.push({ role: "assistant", content: msg.content });

    if (msg.stop_reason === "refusal") break;
    const toolUses = msg.content.filter((b) => b.type === "tool_use");
    if (!toolUses.length || msg.stop_reason === "max_tokens") break;

    // Submitting and recording need a second model call. If nothing has been said yet, fill the gap.
    if (!spokenThisTurn.trim() && toolUses.some((t) => ["submit_instruction", "record_decision"].includes(t.name))) {
      firstTokenMs ??= Date.now() - turnStart;
      spokenThisTurn = session.spokenNow = "Thanks, one moment.";
      send({ type: "text", token: spokenThisTurn, last: false });
    }

    // Run every tool the model asked for and answer them all in one message.
    const results = await Promise.all(toolUses.map(async (tu) => {
      const fn = handlers[tu.name];
      let out;
      try { out = fn ? await fn(tu.input || {}, { session, store, onEnd }) : { error: `Unknown tool ${tu.name}` }; }
      catch (e) { out = { error: e.message }; }
      log("tool", { name: tu.name, input: tu.input, out });
      return { type: "tool_result", tool_use_id: tu.id, content: JSON.stringify(out), ...(out?.error ? { is_error: true } : {}) };
    }));
    session.conversation.push({ role: "user", content: results });
    if (controller.signal.aborted) return { aborted: true };
    if (session.ending) break; // goodbye already said; don't ask the model for more
    // The question is already asked and the save worked, so there is nothing left to say.
    // The model sees the result with the caller's next words.
    if (spokenThisStep.includes("?") && toolUses.every((t) => t.name === "save_details") && !results.some((r) => r.is_error)) break;
  }

  send({ type: "text", token: "", last: true });
  if (spokenThisTurn) session.transcript.push({ who: "agent", text: spokenThisTurn, at: new Date().toISOString() });
  session.spokenNow = "";
  if (session.controller === controller) session.controller = null;
  log("turn done", { firstTokenMs, totalMs: Date.now() - turnStart });
  return { firstTokenMs, spoken: spokenThisTurn };
}

// Rough time for the voice to finish speaking, so end_call doesn't cut off the goodbye.
export function speechMs(text) {
  return Math.min(12000, Math.max(1500, (text || "").length * 70));
}
