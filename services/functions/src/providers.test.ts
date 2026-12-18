import { describe, expect, it } from "vitest";
import { createLlm } from "./providers.js";

const base = { geminiApiKey: "gm-real", llmModel: "", llmEffort: "low" };

describe("createLlm", () => {
  it.each([
    ["gemini", base, "gemini"],
    ["offline", base, "offline"],
    ["gemini", { ...base, geminiApiKey: "dev-not-configured" }, "offline"],
    ["gemini", { ...base, geminiApiKey: "" }, "offline"],
  ])("LLM_PROVIDER=%s picks the right provider", (llmProvider, keys, name) => {
    expect(createLlm({ ...keys, llmProvider }).name).toBe(name);
  });

  it.each(["claude", "gpt", ""])("refuses LLM_PROVIDER=%j with a clear error", (llmProvider) => {
    expect(() => createLlm({ ...base, llmProvider })).toThrow(
      `Unknown LLM_PROVIDER "${llmProvider}": use gemini or offline`,
    );
  });
});
