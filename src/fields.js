// The details the agent collects. One list drives the tool schema, the database
// columns, the register page and the confirmation page, so they never drift apart.
export const FIELDS = [
  { key: "caller_name", label: "Caller", ask: "the caller's name" },
  { key: "caller_company", label: "Company", ask: "the caller's company" },
  { key: "caller_trade", label: "Trade", ask: "the caller's trade, e.g. dry liner, electrician" },
  { key: "site_name", label: "Site", ask: "the site or project name" },
  { key: "given_by_name", label: "Instruction given by", ask: "who gave the instruction" },
  { key: "given_by_role", label: "Their role", ask: "that person's role, e.g. site manager, M and E coordinator" },
  { key: "given_at", label: "When given", ask: "the calendar date and time it was given, worked out from today's date, then the caller's own words, in the form 'weekday day month year, about time (said: their words)'. In British English half nine means 9:30" },
  { key: "description", label: "Instruction", ask: "what they were told to do, in plain words" },
  { key: "location_level", label: "Level", ask: "floor or level" },
  { key: "location_area", label: "Area", ask: "area, room, grid line or zone" },
  { key: "drawing_ref", label: "Drawing", ask: "drawing or RFI reference, if any" },
  { key: "labour", label: "Labour", ask: "people and time, e.g. '2 operatives for 1 day'" },
  { key: "materials", label: "Materials", ask: "materials and quantities" },
  { key: "plant", label: "Plant", ask: "plant or equipment, if any" },
  { key: "delay", label: "Delay", ask: "any delay or knock on effect to their programme; 'none' only if they are sure, otherwise keep the doubt in their words, e.g. 'probably none'" },
  { key: "manager_name", label: "Site manager", ask: "the site manager who should confirm it" },
];

export const FIELD_KEYS = FIELDS.map((f) => f.key);

// What must be known before the read back.
export const REQUIRED = [
  "caller_name", "caller_company", "given_by_name", "given_at",
  "description", "location_level", "location_area", "labour", "materials", "delay", "manager_name",
];

// Not needed to submit, but the agent should ask about each once: they matter when the claim is valued.
export const ASK_ONCE = ["site_name", "drawing_ref", "plant"];

export const STATUS = {
  taking_details: "Taking details",
  awaiting_confirmation: "Awaiting confirmation",
  calling_manager: "Calling site manager",
  confirmed: "Confirmed",
  confirmed_with_changes: "Confirmed with changes",
  disputed: "Disputed",
  no_answer: "No answer",
  incomplete: "Incomplete",
};
