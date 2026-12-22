import { config } from "./config.js";
import { FIELDS, STATUS } from "./fields.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function confirmationEmail(rec) {
  const link = `${config.publicUrl}/i/${rec.id}`; // id, not ref, so links can't be guessed
  const status = STATUS[rec.status] || rec.status;
  const subject = `${rec.ref} ${status}: verbal instruction from ${rec.given_by_name || "site"}`;
  const rows = FIELDS.filter((f) => rec[f.key]).map((f) => `<tr><td style="padding:4px 12px 4px 0;color:#555">${f.label}</td><td style="padding:4px 0">${esc(rec[f.key])}</td></tr>`).join("");
  const outcome = rec.manager_changes ? `<p><b>Changes by the site manager:</b> ${esc(rec.manager_changes)}</p>`
    : rec.manager_reason ? `<p><b>Reason:</b> ${esc(rec.manager_reason)}</p>` : "";
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#111">
<p>Written confirmation of a verbal instruction.</p>
<p><b>Reference:</b> ${esc(rec.ref)}<br><b>Status:</b> ${esc(status)}</p>${outcome}
<table style="border-collapse:collapse">${rows}</table>
<p><a href="${link}">View or print the confirmation</a></p>
<p style="color:#777;font-size:12px">Recorded by the Site Instruction Line. This is a record of what was said on the call. It is not a valuation or an agreement on cost.</p></div>`;
  return { subject, html, link };
}

export async function sendConfirmation(rec, to = config.emailTo) {
  const { subject, html } = confirmationEmail(rec);
  if (!config.resendKey || !to.length) {
    console.log(`[email skipped: no RESEND_API_KEY or EMAIL_TO] ${subject}`);
    return { skipped: true };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: config.emailFrom, to, subject, html }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.message || JSON.stringify(body)}`);
  return { id: body.id };
}
