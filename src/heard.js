// Checks that a saved detail was actually said aloud, so nobody confirms something they
// never heard. "Fourteen", "14" and "one four" all count as the same number.
const UNITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const value = (w) => (w === "oh" ? 0 : UNITS.includes(w) ? UNITS.indexOf(w) : TENS[w] ?? null);

export function numbersIn(text) {
  const words = String(text || "").toLowerCase().replace(/\d+\.\d+/g, " ").match(/[a-z]+|\d+/g) || [];
  const whole = new Set(), all = new Set();
  let i = 0;
  while (i < words.length) {
    if (/^\d+$/.test(words[i])) { const n = String(Number(words[i])); whole.add(n); all.add(n).add(words[i]); i++; continue; }
    if (value(words[i]) === null || words[i] === "oh") { i++; continue; }
    let total = 0, last = null, digits = "";
    for (; i < words.length; i++) {
      const w = words[i], v = value(w);
      if (w === "hundred" && last !== null) { total = total * 100; last = 100; continue; }
      if (w === "and" && last === 100 && value(words[i + 1] || "") !== null) continue;
      if (v === null) break;
      const joins = last === null || last === 100 || (last >= 20 && last < 100 && v > 0 && v < 10);
      if (!joins) { all.add(String(total)); whole.add(String(total)); total = 0; }
      total += v; digits += v; last = v;
      all.add(String(v));
    }
    all.add(String(total)).add(digits);
    whole.add(String(total));
  }
  return { whole, all };
}

const NOTHING = /^\s*(none|no\b|nil|n\/a|not |unknown|don't know|probably no)/i;
export const MUST_HEAR = ["site_name", "location_level", "location_area", "labour", "materials", "plant", "delay", "drawing_ref"];

// Which of these fields have not been said in `speech`?
export function notHeard(rec, speech, keys = MUST_HEAR) {
  const spoken = numbersIn(speech).all, said = String(speech).toLowerCase();
  return keys.filter((k) => {
    const v = String(rec[k] ?? "").replace(/\([^)]*\)/g, " ");
    if (!v.trim() || NOTHING.test(v)) return false;
    // "a day" is a fair way to say 1 day, so ones are not checked
    const nums = [...numbersIn(v).whole].filter((n) => Number(n) > 1);
    if (nums.length) return nums.some((n) => !spoken.has(n));
    const words = v.toLowerCase().match(/[a-z]{4,}/g) || [];
    return words.length > 0 && !words.some((w) => said.includes(w));
  });
}

export const agentSpeech = (session) => [...session.transcript.filter((t) => t.who === "agent").map((t) => t.text), session.spokenNow || ""].join(" ");
