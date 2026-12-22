// npm run live: starts the server, gives it a public address with ngrok, points your Twilio
// number at it, then rings your mobile when you press Enter. Ctrl+C stops everything.
import readline from "node:readline/promises";
import ngrok from "@ngrok/ngrok";
import twilio from "twilio";
import { config } from "../src/config.js";
import { buildApp } from "../src/server.js";
import { ringMe } from "../src/twilio.js";

const stop = (msg) => { console.error(`\n${msg}`); process.exit(1); };
const need = { ANTHROPIC_API_KEY: "Anthropic key", TWILIO_ACCOUNT_SID: "Twilio Account SID", TWILIO_AUTH_TOKEN: "Twilio Auth Token", TWILIO_NUMBER: "Twilio number", MY_MOBILE: "your mobile", NGROK_AUTHTOKEN: "ngrok authtoken" };
const missing = Object.keys(need).filter((k) => !process.env[k]);
if (missing.length) stop(`Still needed: ${missing.map((k) => need[k]).join(", ")}. Run the same line again to add them.`);
for (const k of ["TWILIO_NUMBER", "MY_MOBILE"]) if (!/^\+[1-9]\d{7,14}$/.test(process.env[k])) stop(`${k} should look like +447700900123, with no spaces. Correct it in .env.`);

// Check Twilio first, before anything is running
const tw = twilio(config.twilioSid, config.twilioToken);
let number;
try { [number] = await tw.incomingPhoneNumbers.list({ phoneNumber: config.twilioNumber, limit: 1 }); }
catch (e) { stop(e.status === 401 ? "Twilio did not accept the Account SID and Auth Token. Check both in .env." : `Twilio: ${e.message}`); }
if (!number) stop(`${config.twilioNumber} isn't one of the numbers in this Twilio account.`);

const app = buildApp();
await app.listen({ port: config.port, host: "127.0.0.1" }).catch((e) => stop(e.code === "EADDRINUSE" ? `Something is already using port ${config.port}. Close the other Terminal window running this.` : e.message));
const tunnel = await ngrok.forward({ addr: config.port, authtoken: process.env.NGROK_AUTHTOKEN }).catch((e) => stop(`ngrok: ${e.message}`));
config.publicUrl = tunnel.url().replace(/\/+$/, "");
if (!(await fetch(`${config.publicUrl}/health`).then((r) => r.ok).catch(() => false))) stop(`Can't reach ${config.publicUrl} from the internet.`);
await number.update({ voiceUrl: `${config.publicUrl}/twiml/inbound`, voiceMethod: "POST" }).catch((e) => stop(`Twilio webhook: ${e.message}`));

console.log(`\nReady. Register page: ${config.publicUrl}/register`);
console.log(`${config.twilioNumber} now answers with the agent while this window stays open.\n`);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.on("SIGINT", () => process.exit(0));
for (;;) {
  await rl.question("Press Enter and the agent rings your mobile (Ctrl+C to stop). ");
  await ringMe().then((sid) => console.log(`Ringing (call ${sid})...`), (e) => console.error(`Couldn't ring: ${e.message}`));
}
