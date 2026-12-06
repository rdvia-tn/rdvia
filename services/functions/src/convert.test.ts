import { Timestamp } from "firebase-admin/firestore";
import { describe, expect, it } from "vitest";
import { toJson } from "./convert.js";

describe("toJson", () => {
  it("converts nested timestamps to ISO strings", () => {
    const ts = Timestamp.fromMillis(Date.UTC(2026, 11, 7, 8));
    expect(toJson({ a: ts, b: [ts], c: { d: ts, e: 1 }, f: null })).toEqual({
      a: "2026-12-07T08:00:00.000Z",
      b: ["2026-12-07T08:00:00.000Z"],
      c: { d: "2026-12-07T08:00:00.000Z", e: 1 },
      f: null,
    });
  });
});
