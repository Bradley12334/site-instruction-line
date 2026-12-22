import dotenv from "dotenv";
dotenv.config();

const env = process.env;
const bool = (v, d) => (v === undefined || v === "" ? d : /^(1|true|yes|on)$/i.test(v));
const list = (v) => (v || "").split(",").map((s) => s.trim()).filter(Boolean);

export const config = {
  port: Number(env.PORT || 8080),
  publicUrl: (env.PUBLIC_URL || "").replace(/\/+$/, ""),

  anthropicKey: env.ANTHROPIC_API_KEY,
  model: env.AGENT_MODEL || "claude-haiku-5-5",
  effort: env.AGENT_EFFORT || "low",
  thinking: env.AGENT_THINKING || "", // "off" turns thinking off; compare with npm run speed

  twilioSid: env.TWILIO_ACCOUNT_SID,
  twilioToken: env.TWILIO_AUTH_TOKEN,
  twilioNumber: env.TWILIO_NUMBER,
  validateSignature: bool(env.VALIDATE_TWILIO_SIGNATURE, true),
  myMobile: env.MY_MOBILE,

  managerCallEnabled: bool(env.MANAGER_CALL_ENABLED, true),
  defaultManagerPhone: env.DEFAULT_MANAGER_PHONE,
  allowedCallNumbers: list(env.ALLOWED_CALL_NUMBERS),

  language: env.LANGUAGE || "en-GB",
  ttsProvider: env.TTS_PROVIDER || "",
  voice: env.VOICE || "",
  turnDetection: bool(env.TURN_DETECTION, true),
  maxCallSeconds: Number(env.MAX_CALL_SECONDS || 270),

  supabaseUrl: env.SUPABASE_URL,
  // New projects have a secret key (sb_secret_...). Older ones call it service_role.
  supabaseKey: env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY,

  registerKey: env.REGISTER_KEY || "",

  resendKey: env.RESEND_API_KEY,
  emailFrom: env.EMAIL_FROM || "Site Instruction Line <onboarding@resend.dev>",
  emailTo: list(env.EMAIL_TO),
};

export function wsUrl() {
  return config.publicUrl.replace(/^http/, "ws") + "/ws";
}
