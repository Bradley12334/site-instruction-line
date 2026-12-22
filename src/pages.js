import { FIELDS, STATUS } from "./fields.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function maskPhone(p) {
  if (!p) return "";
  return p.length > 4 ? `${"•".repeat(Math.max(0, p.length - 3))}${p.slice(-3)}` : p;
}

// What the register page may see: no full phone numbers, no transcript.
export function publicRecord(r) {
  const out = { id: r.id, ref: r.ref, status: r.status, status_label: STATUS[r.status] || r.status, created_at: r.created_at, updated_at: r.updated_at,
    caller_phone: maskPhone(r.caller_phone), manager_outcome: r.manager_outcome, manager_changes: r.manager_changes, manager_reason: r.manager_reason };
  for (const f of FIELDS) out[f.key] = r[f.key] ?? null;
  return out;
}

const STYLE = `
:root{--ink:#14171a;--muted:#5d6670;--line:#e3e6ea;--bg:#f6f7f9;--accent:#f2b705}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:var(--ink);background:var(--bg)}
header{background:#14171a;color:#fff;padding:18px 28px;display:flex;align-items:center;gap:14px}
header .mark{width:14px;height:14px;background:var(--accent);border-radius:3px}
header h1{font-size:20px;margin:0;font-weight:650}header span{color:#aab2bb;font-size:14px;margin-left:auto}
main{padding:24px 28px;max-width:1200px;margin:0 auto}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:20px 22px;margin-bottom:18px}
.top{display:flex;align-items:baseline;gap:12px;margin-bottom:14px}.ref{font-size:26px;font-weight:700}
.pill{font-size:14px;font-weight:600;padding:4px 10px;border-radius:999px;background:#eef0f3}
.s-taking_details{background:#e6f0ff;color:#1a4fa3}.s-awaiting_confirmation,.s-calling_manager{background:#fff4d6;color:#7a5600}
.s-confirmed,.s-confirmed_with_changes{background:#e3f6e8;color:#17663a}.s-disputed{background:#fde7e7;color:#a12020}
.s-no_answer,.s-incomplete{background:#eceef1;color:#4a525b}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px 22px}
.f label{display:block;font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.f div{font-size:18px;min-height:26px;padding:2px 0;border-bottom:1px dashed var(--line)}
.f div:empty::after{content:"…";color:#c2c8ce}
.flash{animation:flash 1.6s ease-out}@keyframes flash{from{background:#fff1b8}to{background:transparent}}
table{width:100%;border-collapse:collapse;font-size:15px}td,th{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line)}th{color:var(--muted);font-weight:600;font-size:13px}
a{color:#1a4fa3}.note{color:var(--muted);font-size:13px}
@media print{header{background:#fff;color:#000;border-bottom:2px solid #000}.noprint{display:none}body{background:#fff}.card{border:none}}
`;

export function registerPage() {
  const fields = JSON.stringify(FIELDS.map((f) => [f.key, f.label]));
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Variations register · Site Instruction Line</title><style>${STYLE}</style></head><body>
<header><div class="mark"></div><h1>Site Instruction Line · Variations register</h1><span id="clock"></span></header>
<main><div id="live"></div><div class="card"><table><thead><tr><th>Ref</th><th>Status</th><th>Instruction</th><th>Given by</th><th>Caller</th><th>Logged</th></tr></thead><tbody id="rows"></tbody></table></div>
<p class="note">Updates every two seconds. Phone numbers are masked.</p></main>
<script>
const FIELDS=${fields};let last={};
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const time=t=>new Date(t).toLocaleString("en-GB",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
function live(r){
  const el=document.getElementById("live");
  if(!r){el.innerHTML="";return}
  let card=document.getElementById("card-"+r.ref);
  if(!card){el.innerHTML='<div class="card" id="card-'+r.ref+'"><div class="top"><span class="ref">'+r.ref+'</span><span class="pill" id="pill"></span></div><div class="grid">'+
    FIELDS.map(([k,l])=>'<div class="f"><label>'+l+'</label><div id="f-'+k+'"></div></div>').join("")+'</div><p id="outcome"></p></div>';last={};card=document.getElementById("card-"+r.ref)}
  const pill=document.getElementById("pill");pill.className="pill s-"+r.status;pill.textContent=r.status_label;
  for(const [k] of FIELDS){const d=document.getElementById("f-"+k);const v=r[k]??"";if(last[k]!==v){d.textContent=v;if(last[k]!==undefined){d.classList.remove("flash");void d.offsetWidth;d.classList.add("flash")}}}
  document.getElementById("outcome").innerHTML=r.manager_changes?"<b>Site manager's changes:</b> "+esc(r.manager_changes):r.manager_reason?"<b>Reason:</b> "+esc(r.manager_reason):"";
  last=Object.fromEntries(FIELDS.map(([k])=>[k,r[k]??""]));
}
async function tick(){
  try{const rows=await (await fetch("/api/instructions"+location.search,{cache:"no-store"})).json();
    live(rows[0]);
    document.getElementById("rows").innerHTML=rows.map(r=>'<tr><td><a href="/i/'+r.id+'">'+r.ref+'</a></td><td><span class="pill s-'+r.status+'">'+esc(r.status_label)+'</span></td><td>'+esc(r.description)+'</td><td>'+esc(r.given_by_name)+'</td><td>'+esc([r.caller_name,r.caller_company].filter(Boolean).join(", "))+'</td><td>'+time(r.created_at)+'</td></tr>').join("");
  }catch(e){}
  document.getElementById("clock").textContent=new Date().toLocaleTimeString("en-GB");
}
tick();setInterval(tick,2000);
</script></body></html>`;
}

export function confirmationPage(r, events = []) {
  const rows = FIELDS.filter((f) => r[f.key]).map((f) => `<tr><th>${esc(f.label)}</th><td>${esc(r[f.key])}</td></tr>`).join("");
  const orig = r.original_details ? `<p><b>Caller's original version of changed details:</b> ${esc(Object.entries(r.original_details).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v ?? "blank"}`).join("; "))}</p>` : "";
  const transcript = (r.transcript || []).map((t) => `<tr><th>${esc(t.who)}</th><td>${esc(t.text)}</td></tr>`).join("");
  const timeline = events.map((e) => `<tr><th>${esc(new Date(e.at).toLocaleTimeString("en-GB"))}</th><td>${esc(e.kind.replace(/_/g, " "))}</td></tr>`).join("");
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(r.ref)} · Confirmation of verbal instruction</title><style>${STYLE}</style></head><body>
<header><div class="mark"></div><h1>Written Confirmation of Verbal Instruction</h1><span>${esc(r.ref)}</span></header>
<main><div class="card"><div class="top"><span class="ref">${esc(r.ref)}</span><span class="pill s-${esc(r.status)}">${esc(STATUS[r.status] || r.status)}</span>
<button class="noprint" onclick="print()" style="margin-left:auto">Print or save as PDF</button></div>
<table>${rows}<tr><th>Logged</th><td>${esc(new Date(r.created_at).toLocaleString("en-GB"))}</td></tr>
<tr><th>Caller's phone</th><td>${esc(maskPhone(r.caller_phone))}</td></tr></table>
${r.manager_changes ? `<p><b>Site manager's changes:</b> ${esc(r.manager_changes)}</p>` : ""}${r.manager_reason ? `<p><b>Reason given:</b> ${esc(r.manager_reason)}</p>` : ""}${orig}
<p class="note">This records what was said on the calls. It is not a valuation or an agreement on cost.</p></div>
${timeline ? `<div class="card"><h3>Timeline</h3><table>${timeline}</table></div>` : ""}
${transcript ? `<div class="card"><h3>Transcript</h3><table>${transcript}</table></div>` : ""}
</main></body></html>`;
}
