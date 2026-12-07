import { describe, expect, it } from "vitest";
import { toggleOffset } from "./RemindersForm";

describe("toggleOffset", () => {
  it("adds in order from the earliest reminder and removes", () => {
    expect(toggleOffset([120], 1440)).toEqual([1440, 120]);
    expect(toggleOffset([1440, 120], 60)).toEqual([1440, 120, 60]);
    expect(toggleOffset([1440, 120], 1440)).toEqual([120]);
  });
});
