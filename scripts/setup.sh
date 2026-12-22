#!/bin/bash
# One line setup for a Mac:  bash scripts/setup.sh
# Installs packages and fills in .env. Secrets are typed here (hidden), never in chat.
# bash scripts/setup.sh talk   asks only for the Anthropic key, enough for npm run talk.
# bash scripts/setup.sh live   asks for what a first phone call needs, for npm run live.
set -e
cd "$(dirname "$0")/.."

if ! command -v node >/dev/null; then echo "Install Node.js 22 LTS from https://nodejs.org first, then run this again."; exit 1; fi
echo "Node $(node -v) found."
npm install --no-fund --no-audit

[ -f .env ] || cp .env.example .env

setval() { # setval KEY VALUE  (replaces the line KEY=... in .env)
  K="$1" V="$2" node -e '
    const fs = require("fs"), { K, V } = process.env;
    const line = `${K}=${V.replace(/\s+/g, "")}`, re = new RegExp(`^${K}=.*$`, "m");
    const s = fs.readFileSync(".env", "utf8");
    fs.writeFileSync(".env", re.test(s) ? s.replace(re, () => line) : `${s}\n${line}\n`);
  '
}
ask() { # ask KEY "question" [secret]
  local cur; cur=$(grep -E "^$1=" .env | cut -d= -f2-)
  if [ -n "$cur" ]; then echo "$1 already set, skipping."; return; fi
  if [ "$3" = "secret" ]; then read -r -s -p "$2 (typing is hidden, Enter to skip): " v; echo; else read -r -p "$2 (Enter to skip): " v; fi
  [ -n "$v" ] && setval "$1" "$v"
  return 0
}

echo; echo "Fill in what you have now. Run this again later to add the rest."
ask ANTHROPIC_API_KEY "Anthropic API key" secret
if [ "$1" = "talk" ]; then chmod 600 .env; echo; echo "Done."; exit 0; fi
ask TWILIO_ACCOUNT_SID "Twilio Account SID (starts AC)"
ask TWILIO_AUTH_TOKEN "Twilio Auth Token" secret
ask TWILIO_NUMBER "Your Twilio number, like +1..."
ask MY_MOBILE "Your mobile, like +447..."
ask NGROK_AUTHTOKEN "ngrok authtoken (dashboard.ngrok.com, Your Authtoken)" secret
if [ "$1" != "live" ]; then
ask DEFAULT_MANAGER_PHONE "Phone that plays the site manager, like +447..."
ask SUPABASE_URL "Supabase project URL"
ask SUPABASE_SECRET_KEY "Supabase secret key (starts sb_secret_)" secret
ask RESEND_API_KEY "Resend API key" secret
ask EMAIL_TO "Email for confirmations (must be the one you signed up to Resend with)"

fi

# Only numbers you typed above may ever be rung by the agent.
nums=$(grep -E "^(MY_MOBILE|DEFAULT_MANAGER_PHONE)=" .env | cut -d= -f2- | grep . | paste -sd, -)
[ -n "$nums" ] && setval ALLOWED_CALL_NUMBERS "$nums"

chmod 600 .env
echo; echo "Done."
[ "$1" = "live" ] || echo "Next: npm test, then npm run talk to practise a call by typing."
