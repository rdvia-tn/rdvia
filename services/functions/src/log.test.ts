import { describe, expect, it, vi } from "vitest";
import { createLogger } from "./log.js";

describe("createLogger", () => {
  it("adds correlation fields to every entry and merges context", () => {
    const sink = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const log = createLogger({ correlationId: "c-1" }, sink as never).with({ businessId: "b1", command: "x" });
    log.info("hello", { durationMs: 5 });
    expect(sink.info).toHaveBeenCalledWith("hello", {
      correlationId: "c-1",
      businessId: "b1",
      command: "x",
      durationMs: 5,
    });
  });
});
