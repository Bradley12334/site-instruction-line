// A stand in for the Anthropic client that plays back scripted replies, so tests
// cost nothing and need no key.
export function fakeClient(script) {
  const calls = [];
  return {
    calls,
    messages: {
      stream(params, opts = {}) {
        calls.push(JSON.parse(JSON.stringify(params)));
        const step = script.shift() || { text: "" };
        const listeners = [];
        let aborted = false;
        opts.signal?.addEventListener("abort", () => { aborted = true; });
        return {
          on(ev, fn) { if (ev === "text") listeners.push(fn); return this; },
          async finalMessage() {
            const chunks = step.text ? step.text.match(/.{1,12}/g) : [];
            for (const c of chunks) {
              await new Promise((r) => setTimeout(r, step.delay || 1));
              if (aborted) throw new Error("Request was aborted.");
              listeners.forEach((fn) => fn(c));
            }
            if (aborted) throw new Error("Request was aborted.");
            const content = [];
            if (step.text) content.push({ type: "text", text: step.text });
            (step.tools || []).forEach((t, i) => content.push({ type: "tool_use", id: `tu_${calls.length}_${i}`, name: t.name, input: t.input || {} }));
            return { content, stop_reason: step.tools?.length ? "tool_use" : "end_turn" };
          },
        };
      },
    },
  };
}

// The API's rule: every tool_use must be answered by a tool_result at the start
// of the very next message. Returns a list of problems (empty when valid).
export function historyProblems(conversation) {
  const problems = [];
  conversation.forEach((m, i) => {
    if (m.role !== "assistant" || typeof m.content === "string") return;
    const ids = m.content.filter((b) => b.type === "tool_use").map((b) => b.id);
    if (!ids.length) return;
    const next = conversation[i + 1];
    if (!next || next.role !== "user" || typeof next.content === "string") { problems.push(`message ${i}: no tool_result after tool_use`); return; }
    const lead = [];
    for (const b of next.content) { if (b.type === "tool_result") lead.push(b.tool_use_id); else break; }
    for (const id of ids) if (!lead.includes(id)) problems.push(`message ${i}: ${id} not answered first`);
  });
  if (conversation[0]?.role !== "user") problems.push("first message is not from the user");
  conversation.forEach((m, i) => { if (i && m.role === "assistant" && conversation[i - 1].role === "assistant") problems.push(`message ${i}: two assistant messages in a row`); });
  return problems;
}
