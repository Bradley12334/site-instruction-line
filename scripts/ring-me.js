// npm run ring-me  -> the agent rings MY_MOBILE as if you had called it.
// Cheaper than calling the US number from a UK phone. The server and ngrok must be running.
import { ringMe } from "../src/twilio.js";
import { config } from "../src/config.js";

for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_NUMBER", "PUBLIC_URL", "MY_MOBILE"]) {
  if (!process.env[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }
}
const health = await fetch(`${config.publicUrl}/health`).then((r) => r.ok).catch(() => false);
if (!health) { console.error(`Can't reach ${config.publicUrl}/health. Is the server running and is PUBLIC_URL your current ngrok address?`); process.exit(1); }
const sid = await ringMe(process.argv[2] || config.myMobile);
console.log(`Ringing ${process.argv[2] || config.myMobile} now (call ${sid}). Watch ${config.publicUrl}/register`);
