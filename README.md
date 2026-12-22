# Site Instruction Line

**Ring a number, say what you were told on site, and get it confirmed in writing before you hang up your tools.**

On UK construction sites, extra work is often instructed verbally: "while you're up there, box in that riser". Weeks later nobody agrees what was said, and the subcontractor doesn't get paid. Site Instruction Line is a phone agent that takes the instruction down while it is fresh, reads it back, rings the site manager to confirm, change or reject it, and emails a written confirmation. A live variations register fills in while the call happens.

Built for the Twilio Voice AI Hackathon (Track 1) with Twilio Conversation Relay and Claude Haiku 5.5.

## How a call works

1. **The subcontractor rings in.** The agent asks who gave the instruction, what, where (level, area, drawing), when, labour, materials, plant and any delay, one short question at a time. Each detail is saved the moment it is heard.
2. **Read back.** The agent reads the whole instruction back and fixes anything that's wrong.
3. **The site manager is rung.** The agent calls the manager, reads the instruction and asks them to confirm it, change it or reject it. Voicemail is detected and handled.
4. **Written confirmation.** An email goes out with a link to a printable Confirmation of Verbal Instruction, with a timeline and transcript.

## Built with

| Part | Used for |
|---|---|
| Twilio Programmable Voice | Inbound number, outbound call to the manager, answering machine detection |
| Twilio Conversation Relay | Speech to text (Deepgram), text to speech, interruptions, turn detection, speech hints for site words |
| Claude Haiku 5.5 | The conversation and tool calls, streamed token by token |
| Supabase (Postgres) | The register: instructions and a call event log |
| Resend | Confirmation emails |
| Fastify on Node.js | Webhooks, the WebSocket, the register and confirmation pages |

## Run it yourself

On a Mac, this gets the code, asks for an Anthropic API key and starts a practice call you type (needs Node.js 20 or newer):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/Bradley12334/site-instruction-line/main/scripts/mac.sh)"
```

Or step by step, from a copy of this repo:

```bash
bash scripts/setup.sh      # installs and fills in .env (secrets typed hidden)
npm test                   # all tests, no keys needed
npm run talk               # practise a call by typing (uses your Anthropic key only)
npm run check              # six whole calls against a pretend caller, checked (a few pence)
npm run speed              # time to first word, with thinking on and off (about a penny)
npm run live               # the whole thing: server, ngrok, Twilio webhook, then it rings you
npm run dev                # start the server, then: ngrok http 8080
npm run ring-me            # the agent rings your mobile
```

Point your Twilio number's "A call comes in" webhook at `https://YOUR-NGROK/twiml/inbound`.

- **Supabase:** run `supabase/schema.sql` in the SQL Editor, then put the project URL and the secret key (starts `sb_secret_`) in `.env`.
- **Email:** Resend's free plan is 3,000 emails a month and 100 a day. Without your own domain it only sends to the address you signed up with, so `EMAIL_TO` must be that address. SendGrid's 60 day trial (100 a day) is the backup.
- **Before sharing the register:** set `REGISTER_KEY`, then share `/register?key=...`. Without it the register lists every record.

## Layout

```
src/server.js    webhooks, WebSocket, pages
src/agent.js     streaming Claude loop, tools, interruptions
src/prompts.js   the two system prompts (caller and site manager)
src/tools.js     save_details, submit_instruction, record_decision, end_call
src/fields.js    the details collected; drives tools, pages and email
src/store.js     Supabase, or memory when no keys are set
src/twilio.js    TwiML, signature checks, outbound calls
src/email.js     confirmation email
src/pages.js     live register and confirmation page
scripts/         mac (one line install), setup, talk, ring-me
supabase/        schema.sql
docs/            call script
```

## Safety

Every webhook and the WebSocket check Twilio's signature. The agent only ever rings numbers on an allow list. Calls end before 4 minutes 40 so the host's 5 minute limit never cuts a caller off mid sentence. The register masks phone numbers, and confirmation links use unguessable ids.

## Licence

MIT. See [LICENSE](LICENSE).
