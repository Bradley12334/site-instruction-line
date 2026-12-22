// Records live in Supabase. With no Supabase keys set, they live in memory so the
// app still runs for local testing (they vanish when the server stops).
import { createClient } from "@supabase/supabase-js";
import { config } from "./config.js";

function memoryStore() {
  const rows = new Map();
  const events = [];
  let seq = 0;
  return {
    kind: "memory",
    async create(fields) {
      seq += 1;
      const now = new Date().toISOString();
      const row = {
        id: crypto.randomUUID(), ref: `SI-${String(seq).padStart(4, "0")}`,
        status: "taking_details", readback_confirmed: false, transcript: [],
        created_at: now, updated_at: now, ...fields,
      };
      rows.set(row.id, row);
      return { ...row };
    },
    async update(id, patch) {
      const row = rows.get(id);
      if (!row) throw new Error(`No instruction ${id}`);
      Object.assign(row, patch, { updated_at: new Date().toISOString() });
      return { ...row };
    },
    async get(id) { const r = rows.get(id); return r ? { ...r } : null; },
    async getByRef(ref) { for (const r of rows.values()) if (r.ref === ref) return { ...r }; return null; },
    async list(limit = 50) {
      return [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit).map((r) => ({ ...r }));
    },
    async event(instruction_id, kind, detail = {}) {
      events.push({ instruction_id, kind, detail, at: new Date().toISOString() });
    },
    async events(instruction_id) { return events.filter((e) => e.instruction_id === instruction_id); },
  };
}

function supabaseStore() {
  const db = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: false } });
  const one = async (q) => { const { data, error } = await q; if (error) throw error; return data; };
  return {
    kind: "supabase",
    create: (fields) => one(db.from("instructions").insert(fields).select().single()),
    update: (id, patch) => one(db.from("instructions").update(patch).eq("id", id).select().single()),
    get: (id) => one(db.from("instructions").select().eq("id", id).maybeSingle()),
    getByRef: (ref) => one(db.from("instructions").select().eq("ref", ref).maybeSingle()),
    list: (limit = 50) => one(db.from("instructions").select().order("created_at", { ascending: false }).limit(limit)),
    async event(instruction_id, kind, detail = {}) {
      // Events are a log: never let a failed write break a live call.
      const { error } = await db.from("call_events").insert({ instruction_id, kind, detail });
      if (error) console.error("call_events insert failed:", error.message);
    },
    events: (instruction_id) => one(db.from("call_events").select().eq("instruction_id", instruction_id).order("at")),
  };
}

export const store = config.supabaseUrl && config.supabaseKey ? supabaseStore() : memoryStore();
export const _memoryStore = memoryStore; // for tests
