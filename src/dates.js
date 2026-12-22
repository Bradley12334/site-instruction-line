// The record needs a full calendar date, even if the model leaves the year off.
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAY_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTHS.join("|")})\\b(?:,? (\\d{4}))?`, "i");

export const hasDate = (text) => DAY_MONTH.test(text || "");

// An instruction was given in the past, so pick the latest year that isn't in the future.
export function withYear(text, now = new Date()) {
  return text.replace(DAY_MONTH, (all, d, m, y) => {
    if (y) return all;
    const [ty, tm, td] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now).split("-").map(Number);
    const month = MONTHS.indexOf(m.toLowerCase()) + 1;
    return `${d} ${m} ${month > tm || (month === tm && Number(d) > td) ? ty - 1 : ty}`;
  });
}
