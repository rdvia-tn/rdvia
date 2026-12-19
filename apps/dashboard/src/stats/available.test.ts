import { describe, expect, it } from "vitest";
import { statsAvailable } from "./available";

describe("statsAvailable", () => {
  it("is on in a dev build", () => {
    expect(statsAvailable({ DEV: true })).toBe(true);
  });

  it("is off in a production build, so no real owner sees sample figures", () => {
    expect(statsAvailable({ DEV: false })).toBe(false);
    expect(statsAvailable({ DEV: false, VITE_STATS_SAMPLE: undefined })).toBe(false);
    expect(statsAvailable({ DEV: false, VITE_STATS_SAMPLE: "false" })).toBe(false);
  });

  it("is on in a production build made on purpose with the flag", () => {
    expect(statsAvailable({ DEV: false, VITE_STATS_SAMPLE: "true" })).toBe(true);
  });
});
