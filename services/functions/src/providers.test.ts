import { describe, expect, it } from "vitest";
import { createLlm } from "./providers.js";

const base = { anthropicApiKey: "sk-real", geminiApiKey: "gm-real", llmModel: "", llmEffort: "medium" };

describe("createLlm", () => {
  it.each([
    ["claude", base, "claude"],
    ["gemini", base, "gemini"],
    ["offline", base, "offline"],
    ["claude", { ...base, anthropicApiKey: "dev-not-configured" }, "offline"],
    ["gemini", { ...base, geminiApiKey: "dev-not-configured" }, "offline"],
  ])("LLM_PROVIDER=%s picks the right provider", (llmProvider, keys, name) => {
    expect(createLlm({ ...keys, llmProvider }).name).toBe(name);
  });

  it("refuses an unknown provider instead of running Claude", () => {
    expect(() => createLlm({ ...base, llmProvider: "gpt" })).toThrow(
      'Unknown LLM_PROVIDER "gpt": use claude, gemini or offline',
    );
  });
});
