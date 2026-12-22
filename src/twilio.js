import twilio from "twilio";
import { config, wsUrl } from "./config.js";

const HINTS = [
  "first fix", "second fix", "dry lining", "plasterboard", "studwork", "riser", "soffit", "M and E",
  "blockwork", "screed", "day works", "dayworks", "RFI", "variation", "setting out", "groundworks",
  "formwork", "rebar", "firestopping", "bulkhead", "ceiling grid", "partition", "core", "grid line",
].join(",");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// TwiML that hands the call to our WebSocket through Conversation Relay.
export function relayTwiml({ greeting, params = {}, action }) {
  const attrs = {
    url: wsUrl(),
    welcomeGreeting: greeting,
    language: config.language,
    interruptible: "any",
    hints: HINTS,
    ...(config.ttsProvider ? { ttsProvider: config.ttsProvider } : {}),
    ...(config.voice ? { voice: config.voice } : {}),
    ...(config.turnDetection ? { turnDetection: "true" } : {}),
  };
  const attrStr = Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(" ");
  const paramStr = Object.entries(params).map(([k, v]) => `<Parameter name="${esc(k)}" value="${esc(v)}"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect action="${esc(action)}"><ConversationRelay ${attrStr}>${paramStr}</ConversationRelay></Connect></Response>`;
}

export function sayTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="en-GB">${esc(text)}</Say><Hangup/></Response>`;
}
export const hangupTwiml = () => `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`;

// X-Twilio-Signature check. Behind ngrok or Vercel the server can't see its own
// public URL, so we rebuild it from PUBLIC_URL plus the path Twilio called.
export function signatureOk(req, params = {}) {
  if (!config.validateSignature) return true;
  const sig = req.headers["x-twilio-signature"];
  if (!sig || !config.twilioToken) return false;
  const https = config.publicUrl + req.url;
  const candidates = [https, https.replace(/^http/, "ws")];
  return candidates.some((url) => twilio.validateRequest(config.twilioToken, sig, url, params));
}

let _client;
function client() {
  if (!_client) _client = twilio(config.twilioSid, config.twilioToken);
  return _client;
}

export function canCall(number) {
  return Boolean(number) && (config.allowedCallNumbers.includes(number) || number === config.myMobile);
}

// The agent's outbound call to the site manager, with answering machine detection.
export async function callManager(instruction) {
  const to = instruction.manager_phone || config.defaultManagerPhone;
  if (!canCall(to)) throw new Error(`Refusing to call ${to || "(no number)"}: not in ALLOWED_CALL_NUMBERS`);
  const base = config.publicUrl;
  const call = await client().calls.create({
    to, from: config.twilioNumber,
    url: `${base}/twiml/manager?id=${instruction.id}`,
    // Wait for the end of the greeting (the beep) before playing a voicemail message.
    // Humans are usually detected in about 4 seconds (Twilio), heard as silence.
    machineDetection: "DetectMessageEnd",
    statusCallback: `${base}/call-status?id=${instruction.id}`,
    statusCallbackEvent: ["completed"],
    timeout: 25,
  });
  return { sid: call.sid, to };
}

// npm run ring-me: the agent rings your own mobile as if you'd rung it.
export async function ringMe(to = config.myMobile) {
  if (!to) throw new Error("Set MY_MOBILE in .env first");
  const call = await client().calls.create({ to, from: config.twilioNumber, url: `${config.publicUrl}/twiml/inbound` });
  return call.sid;
}
