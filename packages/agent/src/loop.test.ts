import { describe, expect, it, vi } from "vitest";
import { business, stubHandlers, turn } from "./test-fixtures.js";
import { runAgentTurn } from "./loop.js";
import { INSTRUCTIONS, renderBusinessContext, renderTurnContext } from "./prompt.js";
import { OfflineProvider, ScriptedProvider } from "./providers.js";
import { toolSpecs } from "./tools.js";

const history = [
  { role: "user" as const, content: [{ type: "text" as const, text: "Bonjour, un détartrage lundi ?" }] },
];
const base = { businessContext: renderBusinessContext(business), turnContext: renderTurnContext(turn), history };
const call = (name: string, input: unknown, id = `c_${name}`) => ({ type: "tool_call" as const, id, name, input });

describe("runAgentTurn", () => {
  it("returns a plain answer without tools", async () => {
    const provider = new ScriptedProvider([{ stop: "end", content: [{ type: "text", text: "Bonjour !" }] }]);
    const r = await runAgentTurn({ ...base, provider, handlers: stubHandlers() });
    expect(r).toMatchObject({ outcome: "replied", reply: "Bonjour !", handoff: null, steps: 1, model: "scripted" });
    const req = provider.requests[0];
    expect(req?.instructions).toBe(INSTRUCTIONS);
    expect(req?.tools).toEqual(toolSpecs);
    expect(req?.businessContext).toContain("svc_clean");
  });

  it("runs validated tool calls through the handlers and feeds results back", async () => {
    const check = vi.fn(() => Promise.resolve({ ok: true as const, data: { slots: ["2026-12-07T10:00:00+01:00"] } }));
    const provider = new ScriptedProvider([
      {
        stop: "tool_calls",
        content: [
          { type: "text", text: "Je regarde." },
          call("check_availability", { service_id: "svc_clean", date: "2026-12-07", staff_id: null }),
        ],
        providerContent: [{ opaque: "thinking-block" }],
      },
      { stop: "end", content: [{ type: "text", text: "10:00 est libre." }] },
    ]);
    const r = await runAgentTurn({ ...base, provider, handlers: stubHandlers({ check_availability: check }) });
    expect(check).toHaveBeenCalledWith({ service_id: "svc_clean", date: "2026-12-07", staff_id: null });
    expect(r).toMatchObject({ outcome: "replied", reply: "10:00 est libre.", steps: 2 });
    expect(r.toolCalls).toEqual([{ name: "check_availability", ok: true }]);
    const second = provider.requests[1]?.messages ?? [];
    expect(second[1]).toMatchObject({ role: "assistant", providerContent: [{ opaque: "thinking-block" }] });
    expect(second[2]).toEqual({
      role: "user",
      content: [
        {
          type: "tool_result",
          toolCallId: "c_check_availability",
          content: '{"slots":["2026-12-07T10:00:00+01:00"]}',
          isError: false,
        },
      ],
    });
  });

  it("rejects invalid input, unknown tools and handler crashes as tool errors without calling handlers", async () => {
    const create = vi.fn();
    const crash = vi.fn(() => Promise.reject(new Error("db down")));
    const provider = new ScriptedProvider([
      {
        stop: "tool_calls",
        content: [
          call("create_booking", { service_id: "svc_clean", start_at: "tomorrow" }),
          call("drop_tables", {}),
          call("cancel_booking", { appointment_id: "a1" }),
        ],
      },
      { stop: "end", content: [{ type: "text", text: "Désolé." }] },
    ]);
    const r = await runAgentTurn({
      ...base,
      provider,
      handlers: stubHandlers({ create_booking: create, cancel_booking: crash }),
    });
    expect(create).not.toHaveBeenCalled();
    expect(r.toolCalls).toEqual([
      { name: "create_booking", ok: false, error: "invalid_input" },
      { name: "drop_tables", ok: false, error: "unknown_tool" },
      { name: "cancel_booking", ok: false, error: "internal_error" },
    ]);
    const results = provider.requests[1]?.messages[2]?.content ?? [];
    expect(results).toHaveLength(3);
    expect(results.every((b) => b.type === "tool_result" && b.isError)).toBe(true);
    expect(JSON.stringify(results)).not.toContain("db down");
  });

  it("records a handoff and keeps the model's closing message", async () => {
    const provider = new ScriptedProvider([
      { stop: "tool_calls", content: [call("handoff_to_human", { reason: "complaint" })] },
      { stop: "end", content: [{ type: "text", text: "Quelqu'un de l'équipe va vous répondre." }] },
    ]);
    const r = await runAgentTurn({ ...base, provider, handlers: stubHandlers() });
    expect(r).toMatchObject({
      outcome: "handoff",
      handoff: "complaint",
      reply: "Quelqu'un de l'équipe va vous répondre.",
    });
  });

  it("hands off on refusal or truncation without running that turn's tools", async () => {
    const create = vi.fn();
    for (const stop of ["refusal", "max_tokens"] as const) {
      const provider = new ScriptedProvider([{ stop, content: [call("create_booking", {})] }]);
      const r = await runAgentTurn({ ...base, provider, handlers: stubHandlers({ create_booking: create }) });
      expect(r).toMatchObject({
        outcome: stop === "refusal" ? "refused" : "truncated",
        reply: null,
        handoff: "agent_unsure",
      });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("stops after maxSteps and on empty answers", async () => {
    const loopForever = new ScriptedProvider(
      Array.from({ length: 3 }, (_, i) => ({
        stop: "tool_calls" as const,
        content: [call("get_business_info", {}, `c${String(i)}`)],
      })),
    );
    const r = await runAgentTurn({ ...base, provider: loopForever, handlers: stubHandlers(), maxSteps: 3 });
    expect(r).toMatchObject({ outcome: "max_steps", reply: null, handoff: "agent_unsure", steps: 3 });

    const empty = new ScriptedProvider([{ stop: "end", content: [] }]);
    expect(await runAgentTurn({ ...base, provider: empty, handlers: stubHandlers() })).toMatchObject({
      outcome: "max_steps",
      reply: null,
    });
  });

  it("propagates provider failures so the task can retry", async () => {
    await expect(
      runAgentTurn({ ...base, provider: new ScriptedProvider([]), handlers: stubHandlers() }),
    ).rejects.toThrow("no response left");
  });

  it("adds up usage across steps", async () => {
    const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: 80 };
    const provider = new ScriptedProvider([
      { stop: "tool_calls", content: [call("get_business_info", {})], usage },
      { stop: "end", content: [{ type: "text", text: "ok" }], usage },
    ]);
    const r = await runAgentTurn({ ...base, provider, handlers: stubHandlers() });
    expect(r.usage).toEqual({ inputTokens: 200, outputTokens: 20, cacheReadTokens: 160 });
  });

  it("the offline provider always hands off", async () => {
    const r = await runAgentTurn({ ...base, provider: new OfflineProvider(), handlers: stubHandlers() });
    expect(r).toMatchObject({ outcome: "handoff", handoff: "agent_unsure", reply: null });
  });
});
