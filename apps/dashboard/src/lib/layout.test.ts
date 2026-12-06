import { describe, expect, it } from "vitest";
import { layoutLanes } from "./layout";

const b = (id: string, start: number, end: number) => ({ id, start, end });

describe("layoutLanes", () => {
  it("gives separate blocks the full width", () => {
    const r = layoutLanes([b("a", 0, 30), b("b", 30, 60)]);
    expect(r.get("a")).toEqual({ lane: 0, lanes: 1 });
    expect(r.get("b")).toEqual({ lane: 0, lanes: 1 });
  });

  it("puts overlapping blocks side by side", () => {
    const r = layoutLanes([b("a", 0, 60), b("b", 30, 90)]);
    expect(r.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(r.get("b")).toEqual({ lane: 1, lanes: 2 });
  });

  it("reuses a lane once it is free and groups transitive overlaps", () => {
    // a overlaps b, b overlaps c, a and c do not: two lanes for the whole group.
    const r = layoutLanes([b("c", 60, 120), b("a", 0, 60), b("b", 30, 90)]);
    expect(r.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(r.get("b")).toEqual({ lane: 1, lanes: 2 });
    expect(r.get("c")).toEqual({ lane: 0, lanes: 2 });
  });

  it("starts a new group after a gap", () => {
    const r = layoutLanes([b("a", 0, 60), b("b", 0, 60), b("c", 120, 150)]);
    expect(r.get("c")).toEqual({ lane: 0, lanes: 1 });
    expect(r.get("b")?.lanes).toBe(2);
  });

  it("handles no blocks", () => {
    expect(layoutLanes([]).size).toBe(0);
  });
});
