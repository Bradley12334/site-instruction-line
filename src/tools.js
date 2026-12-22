import { FIELDS, FIELD_KEYS, REQUIRED, ASK_ONCE } from "./fields.js";

const detailProps = Object.fromEntries(FIELDS.map((f) => [f.key, { type: "string", description: f.ask }]));

const endCall = {
  name: "end_call",
  description: "Hang up. Call this only after you have said goodbye in the same turn.",
  input_schema: {
    type: "object",
    properties: { reason: { type: "string", description: "Why the call is ending, e.g. 'submitted', 'not a site instruction', 'time limit'" } },
    required: ["reason"],
    additionalProperties: false,
  },
};

export const CALLER_TOOLS = [
  {
    name: "save_details",
    description: "Save one or more details of the instruction as soon as the caller says them. Include only the fields you just heard or corrected.",
    input_schema: { type: "object", properties: detailProps, additionalProperties: false },
  },
  {
    name: "submit_instruction",
    description: "Call once the caller has confirmed the read back is correct. Returns the reference to give them.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  endCall,
];

export const MANAGER_TOOLS = [
  {
    name: "record_decision",
    description: "Record the site manager's answer.",
    input_schema: {
      type: "object",
      properties: {
        outcome: { type: "string", enum: ["confirmed", "confirmed_with_changes", "disputed", "no_answer"] },
        changes: { type: "string", description: "For confirmed_with_changes: what changed, in plain words" },
        reason: { type: "string", description: "For disputed or no_answer: why" },
        updated_fields: { type: "object", properties: detailProps, additionalProperties: false, description: "For confirmed_with_changes: the corrected fields" },
      },
      required: ["outcome"],
      additionalProperties: false,
    },
  },
  endCall,
];

function clean(input, keys) {
  const out = {};
  for (const k of keys) {
    const v = input?.[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, 500);
  }
  return out;
}

// Each handler returns the text for the tool_result. ctx: { session, store, onEnd }.
export const handlers = {
  async save_details(input, { session, store }) {
    const patch = clean(input, FIELD_KEYS);
    if (!Object.keys(patch).length) return { error: "No fields given." };
    const rec = await store.update(session.instructionId, patch);
    await store.event(session.instructionId, "details_saved", patch);
    const missing = REQUIRED.filter((k) => !rec[k]);
    return { saved: Object.keys(patch), still_needed: missing, optional_blank: ASK_ONCE.filter((k) => !rec[k]) };
  },

  async submit_instruction(_input, { session, store }) {
    const rec = await store.get(session.instructionId);
    const missing = REQUIRED.filter((k) => !rec[k]);
    if (missing.length) return { error: `Not submitted. Still needed: ${missing.join(", ")}` };
    await store.update(session.instructionId, { status: "awaiting_confirmation", readback_confirmed: true });
    await store.event(session.instructionId, "submitted", {});
    return { reference: rec.ref, spoken_reference: spellRef(rec.ref), next: "Tell the caller you'll ring the site manager and email a written confirmation." };
  },

  async record_decision(input, { session, store }) {
    const outcome = input?.outcome;
    if (!["confirmed", "confirmed_with_changes", "disputed", "no_answer"].includes(outcome)) return { error: "Unknown outcome." };
    const rec = await store.get(session.instructionId);
    const patch = { manager_outcome: outcome, status: outcome };
    if (input.changes) patch.manager_changes = String(input.changes).slice(0, 1000);
    if (input.reason) patch.manager_reason = String(input.reason).slice(0, 1000);
    const updates = clean(input.updated_fields, FIELD_KEYS);
    if (Object.keys(updates).length) {
      patch.original_details = Object.fromEntries(Object.keys(updates).map((k) => [k, rec[k] ?? null]));
      Object.assign(patch, updates);
    }
    await store.update(session.instructionId, patch);
    await store.event(session.instructionId, "manager_decision", { outcome, changes: patch.manager_changes, reason: patch.manager_reason, updates });
    return { recorded: outcome, reference: rec.ref, spoken_reference: spellRef(rec.ref) };
  },

  async end_call(input, { session, onEnd }) {
    session.ending = input?.reason || "ended";
    onEnd?.(session.ending);
    return { ok: true };
  },
};

const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
export function spellRef(ref) {
  return String(ref).replace(/-/g, "").split("").map((c) => (/\d/.test(c) ? DIGITS[c] : c.toUpperCase())).join(" ");
}
